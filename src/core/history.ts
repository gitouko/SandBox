/**
 * Undo/redo by snapshots. Projects are immutable and share unchanged parts,
 * so a snapshot costs one reference.
 *
 * A transaction (`begin` … `update` … `end`) lets an interactive drag show
 * intermediate states without filling the undo stack: only the state at
 * `begin` is recorded, once, when the drag ends with a change.
 */

export class History<T> {
  private past: { state: T; label: string }[] = [];
  private future: { state: T; label: string }[] = [];
  private base: T | null = null;
  /** Bumped on every change of `present`; lets observers detect edits cheaply. */
  revision = 0;

  present: T;
  private readonly limit: number;

  constructor(present: T, limit = 500) {
    this.present = present;
    this.limit = limit;
  }

  get canUndo(): boolean { return this.past.length > 0 && this.base === null; }
  get canRedo(): boolean { return this.future.length > 0 && this.base === null; }
  get inTransaction(): boolean { return this.base !== null; }
  /** The state a transaction began from; the present one outside of one. */
  get start(): T { return this.base ?? this.present; }
  get undoLabel(): string | null { return this.past.at(-1)?.label ?? null; }
  get redoLabel(): string | null { return this.future.at(-1)?.label ?? null; }

  /** Applies a complete edit as one undo step. No-op edits are not recorded. */
  commit(next: T, label: string): boolean {
    if (this.base !== null) throw new Error('commit during a transaction');
    if (next === this.present) return false;
    this.push(this.present, label);
    this.set(next);
    return true;
  }

  begin(): void {
    if (this.base !== null) throw new Error('nested transaction');
    this.base = this.present;
  }

  /** Shows an intermediate state of the open transaction. */
  update(next: T): void {
    if (this.base === null) throw new Error('update outside a transaction');
    if (next !== this.present) this.set(next);
  }

  end(label: string): boolean {
    if (this.base === null) throw new Error('end outside a transaction');
    const base = this.base;
    this.base = null;
    if (this.present === base) return false;
    this.push(base, label);
    return true;
  }

  cancel(): void {
    if (this.base === null) return;
    const base = this.base;
    this.base = null;
    this.set(base);
  }

  undo(): boolean {
    const entry = this.canUndo ? this.past.pop() : undefined;
    if (!entry) return false;
    this.future.push({ state: this.present, label: entry.label });
    this.set(entry.state);
    return true;
  }

  redo(): boolean {
    const entry = this.canRedo ? this.future.pop() : undefined;
    if (!entry) return false;
    this.past.push({ state: this.present, label: entry.label });
    this.set(entry.state);
    return true;
  }

  /** Replaces the whole history, e.g. after opening a project. */
  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.base = null;
    this.set(state);
  }

  private push(state: T, label: string): void {
    this.past.push({ state, label });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  private set(state: T): void {
    this.present = state;
    this.revision++;
  }
}
