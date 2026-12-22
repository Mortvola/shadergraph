import React from 'react';
import Modal from 'react-bootstrap/Modal';
import Http from '../Http/src';
import styles from './UnusedAssets.module.scss';

type Candidate = {
  key: string, name: string, path: string, entry: number, revision: string,
  rowBytes: number, sharedFile?: boolean, fileBytes?: number | null,
};
type Scan = { complete: boolean, scannedAt: string, items: Candidate[] };
type Props = {
  projectId: number, prepare: () => Promise<void>, onDeleted: (keys: string[]) => void, onClose: () => void,
};

function storage(item: Candidate) {
  const bytes = item.rowBytes + (item.sharedFile ? 0 : item.fileBytes ?? 0);
  const label = item.sharedFile ? ' · shared file excluded from estimate'
    : item.fileBytes === null ? ' + unknown file size' : '';
  return bytes.toLocaleString() + ' B' + label;
}

export default function UnusedAssets({ projectId, prepare, onDeleted, onClose }: Props) {
  const path = '/api/projects/' + projectId + '/unused-assets';
  const [scan, setScan] = React.useState<Scan>();
  const [selection, setSelection] = React.useState(new Set<string>());
  const [review, setReview] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [stale, setStale] = React.useState(false);
  const request = React.useRef<AbortController>();
  const revision = React.useRef(0);
  const saving = React.useRef(false);
  const chosen = scan?.items.filter(item => selection.has(item.key)) ?? [];

  const refresh = React.useCallback(async () => {
    request.current?.abort();
    const task = request.current = new AbortController();
    const start = revision.current;
    setScan(undefined);
    setReview(false);
    setSelection(new Set());
    setStale(false);
    try {
      const response = await Http.get<Scan>(path, task.signal);
      if (!response.ok) throw new Error(await response.errorMessage('Unable to check saved assets.'));
      const result = await response.body();
      if (task.signal.aborted) return;
      setScan(result);
      setStale(revision.current !== start);
    } catch (e) {
      if (!task.signal.aborted) setError(e instanceof Error ? e.message : 'Scan failed.');
    }
  }, [path]);

  React.useEffect(() => {
    const off = Http.onWrite(() => {
      revision.current++;
      setStale(true);
    });
    void refresh();
    return () => { off(); request.current?.abort(); };
  }, [refresh]);

  async function submit() {
    if (!chosen.length || stale || saving.current) return;
    const start = revision.current;
    saving.current = true;
    setBusy(true);
    setMessage('');
    setError('');
    let sent = false;
    try {
      await prepare();
      if (request.current?.signal.aborted) return;
      if (revision.current !== start) throw new Error('Saved data changed. Refresh and review the selection again.');
      if (!review) {
        setReview(true);
        return;
      }
      sent = true;
      const response = await Http.post<unknown, { deleted: string[] }>(path + '/delete', {
        confirm: true, items: chosen.map(({ key, entry, revision }) => ({ key, entry, revision })),
      });
      if (!response.ok) {
        throw new Error(await response.errorMessage('Cleanup was rejected. Review the refreshed list.'));
      }
      const { deleted } = await response.body();
      onDeleted(deleted);
      setMessage('Permanently deleted ' + deleted.length + (deleted.length === 1 ? ' asset.' : ' assets.'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cleanup failed.');
    } finally {
      if (sent && !request.current?.signal.aborted) await refresh();
      saving.current = false;
      setBusy(false);
    }
  }

  return <Modal show size="lg" onHide={() => { if (!busy) onClose(); }} backdrop={busy ? 'static' : true}>
    <Modal.Header closeButton={!busy}>
      <Modal.Title>{review ? 'Confirm permanent deletion' : 'Find Unused Assets'}</Modal.Title>
    </Modal.Header>
    <Modal.Body>
      {review ? <strong>Permanently delete these assets and folder entries? This cannot be undone.</strong>
        : <p>Only assets with one project entry and no saved references are listed. Removing an alias only removes
          a folder entry. Aliases, shared assets and dependencies of other unused assets are excluded.</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {stale && !busy && <p role="alert">Saved data changed. Refresh before continuing.</p>}
      {!scan ? !error && <p>Checking saved references…</p>
        : !scan.complete ? <p role="alert">Incomplete scan. Resolve issues in Asset Dependencies before cleanup.</p>
          : !scan.items.length ? <p>No eligible assets.</p> : <>
            <small>Scanned {new Date(scan.scannedAt).toLocaleString()} · Estimated row and file sizes</small>
            <div className={styles.list}>
              {(review ? chosen : scan.items).map(item => <label key={item.key}>
                {!review && <input type="checkbox" checked={selection.has(item.key)} disabled={busy || stale}
                  onChange={() => {
                    const next = new Set(selection);
                    if (next.has(item.key)) next.delete(item.key);
                    else next.add(item.key);
                    setSelection(next);
                  }} />}
                <span><strong>{item.name}</strong> · {item.path}
                  <small>{item.key} · Entry #{item.entry} · No incoming references</small>
                </span>
                <small>{storage(item)}</small>
              </label>)}
            </div>
          </>}
    </Modal.Body>
    <Modal.Footer>
      {(!review || stale) && <button disabled={busy} onClick={() => { setError(''); setMessage(''); void refresh(); }}>
        Refresh</button>}
      <button disabled={busy} onClick={onClose}>Cancel</button>
      <button className={review ? 'btn btn-danger' : 'btn btn-primary'}
        disabled={!chosen.length || busy || stale} onClick={() => void submit()}>
        {review ? 'Permanently delete' : 'Review'} ({chosen.length})
      </button>
    </Modal.Footer>
  </Modal>;
}
