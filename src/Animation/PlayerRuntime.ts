import type { PlayerDescriptor } from './AnimationPlayer';
import type { Machine } from './Machine';

type ReadOnlyGraph<T> = { readonly [K in keyof T]: ReadOnlyGraph<T[K]> };

type Session = {
  changeSpeed(value: number): void;
  control(command: 'play' | 'pause' | 'stop', clipId?: number): void;
  getParameter(id: string): number | undefined;
  setParameter(name: string, value: number): void;
};

// Structural values are detached snapshots. Only the authoring adapter replaces them.
export default class PlayerRuntime {
  private rate: number;
  private session?: Session;
  private assignments: PlayerDescriptor['clips'] = [];
  private alias: string | null = null;
  private selected?: PlayerDescriptor['clips'][number];
  private graph?: Machine;

  constructor(speed: number) {
    this.rate = speed;
  }

  get clips(): ReadOnlyGraph<PlayerDescriptor['clips']> { return this.assignments; }
  get machine(): ReadOnlyGraph<Machine> | undefined { return this.graph; }
  get autoplay() { return this.selected?.alias ?? null; }
  get speed() { return this.rate; }
  set speed(value: number) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError('Expected a positive finite player speed');
    if (value === this.rate) return;
    this.rate = value;
    this.session?.changeSpeed(value);
  }

  play(clipId?: number) {
    if (clipId !== undefined && !this.assignments.some(c => c.clipId === clipId)) {
      throw new RangeError('Clip is not assigned to this player');
    }
    this.session?.control('play', clipId);
  }

  pause() { this.session?.control('pause'); }
  stop() { this.session?.control('stop'); }

  getParameter(name: string) {
    const parameter = this.graph?.parameters.find(p => p.name === name);
    if (parameter) return this.session?.getParameter(parameter.id) ?? parameter.value;
  }

  setParameter(name: string, value: number) {
    if (!Number.isFinite(value)) throw new RangeError('Expected a finite parameter value');
    this.session?.setParameter(name, value);
  }

  bind(session?: Session) { this.session = session; }
  restoreSpeed(value: number) { this.rate = value; }
  replaceClips(value: PlayerDescriptor['clips']) {
    this.assignments = value;
    this.replaceAutoplay(this.alias);
  }

  replaceAutoplay(value: string | null) {
    this.alias = value;
    this.selected = this.assignments.find(c => c.alias === value);
  }

  replaceMachine(value?: Machine) { this.graph = value; }
  get bindingMachine() { return this.graph; }
}

export type PlayerHandle = Pick<PlayerRuntime,
  'speed' | 'clips' | 'autoplay' | 'machine' | 'play' | 'pause' | 'stop' | 'getParameter' | 'setParameter'>;
