import React from 'react';
import Modal from 'react-bootstrap/Modal';
import Http from '../Http/src';
import styles from './AssetDependencies.module.scss';

type Asset = {
  key: string;
  paths: { id: number, path: string, type: string }[];
  reachable: boolean;
  external: boolean;
  missing: boolean;
  shared: boolean;
};
type Link = { owner: string, target: string, field: string };
type Report = {
  projectId: number, scannedAt: string, assets: Asset[], links: Link[], broken: string[],
  complete: boolean, folderIssues: boolean, issues: { owner: string, field: string }[], externalIssues: boolean,
};

function indexReport(report: Report) {
  const assets = new Map(report.assets.map(asset => [asset.key, asset]));
  const missing = new Set(report.broken);
  const uses = new Map<string, Link[]>();
  const incoming = new Map<string, Link[]>();
  function add(index: Map<string, Link[]>, key: string, edge: Link) {
    const list = index.get(key) ?? [];
    list.push(edge);
    index.set(key, list);
  }
  for (const edge of report.links) {
    add(uses, edge.owner, edge);
    add(incoming, edge.target, edge);
  }
  return { assets, uses, incoming, missing };
}

function name(asset: Asset) {
  return asset.paths[0]?.path.split('/').pop() || asset.key;
}

type BranchProps = {
  graph: ReturnType<typeof indexReport>, path: string[], direction: 'uses' | 'incoming',
  select: (key: string) => void,
};

function Branch({ graph, path, direction, select }: BranchProps) {
  const key = path[path.length - 1];
  const incoming = direction === 'incoming';
  const edges = graph[direction].get(key) ?? [];
  const external = incoming && graph.assets.get(key)?.external;
  if (!edges.length && !external) return <small>No recorded links</small>;
  return <ul>
    {external && <li>Protected use outside this project</li>}
    {edges.map((edge, i) => {
      const next = incoming ? edge.owner : edge.target;
      const asset = graph.assets.get(next);
      const cycle = path.includes(next);
      const children = graph[direction].has(next) || (incoming && asset?.external);
      return <li key={i}>
        {asset ? <button className={styles.link} onClick={() => select(next)}>{name(asset)} · {next}</button>
          : graph.missing.has(next) ? next : 'External ' + next.split(':')[0]}
        {(asset?.missing || graph.missing.has(next)) && <strong> · Missing</strong>}
        <div>{edge.field}</div>
        {cycle ? <small>Cycle · already shown</small> : asset && children &&
          <Chain graph={graph} direction={direction} select={select} path={[...path, next]} />}
      </li>;
    })}
  </ul>;
}

// Mount only expanded paths. The same target may legitimately occur on several branches.
function Chain(props: BranchProps) {
  const [open, setOpen] = React.useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{props.direction === 'incoming' ? 'Trace owners' : 'Trace dependencies'}</summary>
    {open && <Branch {...props} />}
  </details>;
}

function Inventory({ report, initial }: { report: Report, initial?: number }) {
  const graph = React.useMemo(() => indexReport(report), [report]);
  const [filter, setFilter] = React.useState('');
  const [key, setKey] = React.useState(() => report.assets.find(a => a.paths.some(p => p.id === initial))?.key);
  const options = report.assets.filter(asset => [asset.key, ...asset.paths.map(p => p.path)]
    .some(label => label.toLowerCase().includes(filter.trim().toLowerCase())))
    .sort((a, b) => name(a).localeCompare(name(b)));
  const asset = options.find(a => a.key === key) ?? options[0];
  const select = (id: string) => { setFilter(''); setKey(id); };
  return <>
    {!report.complete && <details className={styles.warning}>
      <summary>Incomplete scan · missing references may be unreported</summary>
      {report.folderIssues && <div>Some folder entries could not be resolved.</div>}
      {report.externalIssues && <div>Some external records could not be read.</div>}
      {report.issues.map((issue, i) => <div key={i}>Unreadable reference or descriptor ·
        <button className={styles.link} onClick={() => select(issue.owner)}>{issue.owner}</button> {issue.field}</div>)}
      {report.links.filter(edge => graph.missing.has(edge.target)).map((edge, i) => <div key={i}>
        <button className={styles.link} onClick={() => select(edge.owner)}>{edge.owner}</button>
        {edge.field} · Missing {edge.target}
      </div>)}
      {report.assets.filter(a => a.missing).map(a => <div key={a.key}>Missing {a.key} · {name(a)}</div>)}
    </details>}
    <div className={styles.layout}>
      <aside>
        <input type="search" aria-label="Filter assets" placeholder="Filter by name, path or type"
          value={filter} onChange={event => setFilter(event.target.value)} />
        <div className={styles.list}>
          {options.map(a => <button key={a.key} aria-pressed={asset === a} onClick={() => setKey(a.key)}>
            {name(a)}<small>{a.key}{a.missing && ' · Missing'}{a.external && ' · External use'}</small>
          </button>)}
        </div>
      </aside>
      {!asset ? <p>No matching assets</p> : <section key={asset.key}>
        <h5>{name(asset)} · {asset.key}</h5>
        {asset.paths.map(p => <div key={p.id}>{p.path} · {p.type} entry #{p.id}</div>)}
        {!asset.paths.length && <div>No folder entry</div>}
        {asset.shared && <div>Shared outside this project</div>}
        <p>{asset.reachable ? 'Reachable from a saved project scene' : 'No known path from a saved project scene'}.
          {' '}Incoming references still protect assets, including assignments on unplaced materials.</p>
        <h6>Uses</h6>
        <Branch graph={graph} path={[asset.key]} direction="uses" select={select} />
        <h6>Used By</h6>
        <Branch graph={graph} path={[asset.key]} direction="incoming" select={select} />
      </section>}
    </div>
  </>;
}

type Props = { projectId: number, show: boolean, selectedEntry?: number, dirty?: boolean, onClose: () => void };

export default function AssetDependencies({ projectId, show, selectedEntry, dirty, onClose }: Props) {
  const [report, setReport] = React.useState<Report>();
  const [stale, setStale] = React.useState(false);
  const [error, setError] = React.useState('');
  const [pending, setPending] = React.useState(false);
  const job = React.useRef<AbortController>();
  React.useEffect(() => Http.onWrite(() => {
    if (report || job.current) setStale(true);
  }), [report]);

  const refresh = React.useCallback(async () => {
    job.current?.abort();
    const request = job.current = new AbortController();
    setPending(true);
    setError('');
    setStale(false);
    try {
      const response = await Http.get<Report>(`/api/projects/${projectId}/dependencies`, request.signal);
      if (!response.ok) throw new Error(await response.errorMessage('Could not scan saved dependencies.'));
      const data = await response.body();
      if (data.projectId !== projectId) throw new Error('Unexpected project in dependency report.');
      if (!request.signal.aborted) setReport(data);
    } catch (e) {
      if (!request.signal.aborted) {
        setError(e instanceof Error ? e.message : 'Scan failed.');
        setStale(true);
      }
    } finally {
      if (job.current === request) {
        setPending(false);
        job.current = undefined;
      }
    }
  }, [projectId]);

  React.useEffect(() => {
    if (show && !report) void refresh();
    return () => {
      if (job.current) {
        job.current.abort();
        job.current = undefined;
        setPending(false);
        setStale(true);
      }
    };
  }, [show, report, refresh]);

  return <Modal show={show} size="xl" onHide={onClose} aria-label="Asset dependencies">
    <Modal.Header closeButton><Modal.Title>Asset Dependencies</Modal.Title></Modal.Header>
    <Modal.Body>
      <div className={styles.scan}>
        <button disabled={pending} onClick={refresh}>Refresh</button>
        {pending ? 'Scanning saved data…' : report && <>
          {report.assets.length} items · Scanned {new Date(report.scannedAt).toLocaleString()}
          {(stale || dirty) && <strong className={styles.warning}>Stale · refresh after saving</strong>}
        </>}
      </div>
      <small>Saved data only. Unsaved edits are excluded. Refresh to include changes from other sessions.</small>
      {error && <p role="alert">{error}</p>}
      {report && <Inventory report={report} initial={selectedEntry} />}
    </Modal.Body>
  </Modal>;
}
