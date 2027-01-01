import { defaultState, type ShowState } from './state';

type Listener = (state: ShowState, path: string) => void;

/** One mutable state object. Engines read `store.state` directly each frame;
    the UI calls `set` and listens with `subscribe`. */
export class Store {
  state: ShowState = defaultState();
  private listeners = new Set<Listener>();
  private paths = new Map<string, string[]>();

  /** Read a value by dotted path, e.g. get('groups.spots.intensity') or get('pinspots.0.color'). */
  get<T = unknown>(path: string): T {
    // Lit keys and readouts call this every frame, so the split path is cached.
    let keys = this.paths.get(path);
    if (!keys) this.paths.set(path, (keys = path.split('.')));
    let node: any = this.state;
    for (const key of keys) node = node?.[key];
    return node as T;
  }

  /** Write a value by dotted path. Unknown paths are ignored so a bad import cannot add keys. */
  set(path: string, value: unknown): void {
    const keys = path.split('.');
    const last = keys.pop()!;
    let node: any = this.state;
    for (const key of keys) {
      if (node == null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, key)) return;
      node = node[key];
    }
    if (node == null || typeof node !== 'object') return;
    // `fixtures` is an open map; everywhere else the key must already exist.
    if (!Object.prototype.hasOwnProperty.call(node, last) && keys[0] !== 'fixtures') return;
    if (node[last] === value) return;
    node[last] = value;
    this.emit(path);
  }

  /** Replace whole top-level sections at once (used by presets, cues and imports). */
  patch(sections: Partial<ShowState>): void {
    for (const key of Object.keys(sections) as (keyof ShowState)[]) {
      if (key in this.state && sections[key] !== undefined) (this.state as any)[key] = structuredClone(sections[key]);
    }
    this.emit('*');
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(path: string): void {
    for (const fn of this.listeners) fn(this.state, path);
  }
}
