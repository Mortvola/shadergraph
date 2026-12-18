import { action, observable } from 'mobx';
import { meshEditError } from '../Properties/Editing';
import type { LathePoint, LatheProfile } from '../Renderer/Drawables/Shapes/LatheDefinition';
import type MeshProps from '../Renderer/Properties/MeshProps';
import type { useInspectorField } from './Fields/Binding';

type Field = ReturnType<typeof useInspectorField<MeshProps, LatheProfile>>;
type Coordinate = 'radius' | 'height';
type Point = { radius: number | string; height: number | string; sharp: boolean };
type Issue = { reason: string; first: number; last: number; coordinate?: Coordinate };
type Draft = { points: readonly Point[]; originalIndex: number; issue?: Issue };

function complete(point: Point): point is LathePoint {
  return typeof point.radius === 'number' && typeof point.height === 'number';
}

function issueFor(points: LatheProfile, reason: string): Issue {
  const last = points.length - 1;
  const firstHeight = points[0].height;
  const lastHeight = points[last].height;
  if (lastHeight <= firstHeight) {
    return { first: 0, last, coordinate: 'height', reason: 'Point ' + (last + 1) + ' must be above point 1.' };
  }
  for (let i = 1; i <= last; i++) {
    if (points[i].height < points[i - 1].height) {
      return { first: i - 1, last: i, coordinate: 'height',
        reason: 'Point ' + (i + 1) + ' must be level with or above point ' + i + '. Adjust either height.' };
    }
  }
  const match = /^Point (\d+)/.exec(reason);
  const row = match ? Number(match[1]) - 1 : -1;
  if (row >= 0 && (points[row].radius < 0 || (points[row].radius === 0 && row > 0 && row < last))) {
    return { reason, first: row, last: row, coordinate: 'radius' };
  }
  return { reason, first: row, last: row };
}

function pointAfter(profile: LatheProfile, index: number) {
  const { radius, height } = profile[index];
  const next = profile[index + 1];
  if (next) {
    return {
      radius: radius + (next.radius - radius) / 2,
      height: height + (next.height - height) / 2,
      sharp: false,
    };
  }
  // A horizontal ledge can end the profile. Find the last nonzero rise.
  let previous = index - 1;
  while (previous > 0 && profile[previous].height === height) previous--;
  return { radius, height: height + (height - profile[previous].height), sharp: false };
}

// One editor per binding. A rejected gesture keeps its own rows across focus
// changes. Only a complete, validated snapshot can replace the live preview.
export function createProfileEditor(owner: MeshProps, field: Field) {
  const state = observable({ draft: undefined as Draft | undefined, index: 0 }, { draft: observable.ref });
  const points = () => state.draft?.points ?? field.value;
  const selected = () => Math.min(state.index, points().length - 1);
  const finish = action((committed: boolean) => {
    if (!committed && state.draft) state.index = state.draft.originalIndex;
    state.draft = undefined;
  });
  const begin = () => field.previewing || field.begin(finish);

  function update(next: Point[], discrete: boolean) {
    if (field.readOnly) return false;
    let issue: Issue | undefined;
    if (next.every(complete)) {
      if (discrete && !state.draft && !meshEditError(owner, 'profile', next)) {
        field.set(next);
        return true;
      }
      if (!begin()) return false;
      if (!field.preview(next)) {
        issue = issueFor(next, meshEditError(owner, 'profile', next) ?? 'Cannot edit this profile.');
      }
    } else {
      if (!begin()) return false;
      const index = next.findIndex(point => !complete(point));
      const coordinate = typeof next[index].radius === 'string' ? 'radius' : 'height';
      issue = { first: index, last: index, coordinate,
        reason: 'Point ' + (index + 1) + ' needs a finite ' + coordinate + '.' };
    }
    if (issue) field.invalidate();
    if (issue || state.draft) {
      state.draft = { points: next, originalIndex: state.draft?.originalIndex ?? selected(), issue };
    }
    return true;
  }

  return {
    get draft() { return state.draft; },
    get points() { return points(); },
    get selected() { return selected(); },
    get canInsert() { return !state.draft || state.draft.points.every(complete); },
    select: action((index: number) => { state.index = index; }),
    begin,
    end() { if (!state.draft) field.commit(); },
    cancel: field.cancel,
    done() { if (state.draft && !state.draft.issue) field.commit(); },
    change: action((index: number, name: Coordinate, value: number | string) => {
      const current = points();
      if (current[index][name] === value) return;
      update(current.map((point, i) => i === index ? { ...point, [name]: value } : point), false);
    }),
    sharp: action((index: number, sharp: boolean) => {
      update(points().map((point, i) => i === index ? { ...point, sharp } : point), true);
    }),
    editPoints: action((operation: 'insert' | 'remove' | 'up' | 'down') => {
      const next = [...points()];
      let index = selected();
      if (operation === 'insert') {
        if (!next.every(complete)) return;
        const point = pointAfter(next, index);
        index++;
        next.splice(index, 0, point);
      } else if (operation === 'remove') {
        next.splice(index, 1);
        index = Math.min(index, next.length - 1);
      } else {
        const destination = index + (operation === 'up' ? -1 : 1);
        [next[index], next[destination]] = [next[destination], next[index]];
        index = destination;
      }
      if (update(next, true)) state.index = index;
    }),
  };
}
