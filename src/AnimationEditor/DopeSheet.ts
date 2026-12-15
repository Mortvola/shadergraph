import { addressKey, axes, propertySpec, targetKey, type Clip, type Key, type Target } from '../Animation/Clip';

export type SheetRow = {
  id: string, target: Target, kind: 'node' | 'property' | 'channel', axis: number,
  marks: Map<number, Key[]>,
};

export function sheetRows(clip: Clip, active: Target, collapsed: Set<string>) {
  const groups = new Map<string, Target[]>();
  const tracks = new Map(clip.tracks.map(track => [targetKey(track.target), track]));
  const targets = clip.tracks.map(track => track.target);
  if (!tracks.has(targetKey(active))) targets.push(active);
  for (const target of targets) {
    const id = addressKey(target);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(target);
  }
  const rows: SheetRow[] = [];
  function row(kind: SheetRow['kind'], id: string, target: Target, axis = -1): SheetRow {
    const item = { kind, id, target, axis, marks: new Map<number, Key[]>() };
    rows.push(item);
    return item;
  }
  for (const [address, properties] of groups) {
    const node = row('node', address, properties[0]);
    for (const target of properties) {
      const id = targetKey(target);
      const track = tracks.get(id);
      const property = !collapsed.has(address) && row('property', id, target);
      propertySpec(target.property).labels.forEach((_, i) => {
        const channel = property && !collapsed.has(id) && row('channel', id + '/' + i, target, i);
        for (const key of track?.channels[axes[i]] ?? []) {
          for (const item of [node, property, channel]) {
            if (!item) continue;
            const keys = item.marks.get(key.time) ?? [];
            keys.push(key);
            item.marks.set(key.time, keys);
          }
        }
      });
    }
  }
  return rows;
}
