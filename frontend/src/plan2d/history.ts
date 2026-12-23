/** Undo/redo stack. Every step talks to the server, so steps run one at a time. */
export interface Step {
  label: string;
  undo(): Promise<void>;
  redo(): Promise<void>;
}

const LIMIT = 50;

export class History {
  private done: Step[] = [];
  private undone: Step[] = [];
  private running = false;
  onChange: () => void = () => {};

  private queue: Promise<unknown> = Promise.resolve();

  /**
   * Run `fn` after every action queued before it has finished. Keys and drops in the arrange mode go through here,
   * so Ctrl+Z right after Delete undoes the delete, whichever panel (plan, decor, devices) the actions came from.
   * Never call it from inside a queued action: that would wait for itself.
   */
  serial(fn: () => Promise<unknown>): Promise<void> {
    const p = this.queue.then(fn).then(() => undefined, () => undefined);
    this.queue = p;
    return p;
  }

  get canUndo(): boolean { return this.done.length > 0 && !this.running; }
  get canRedo(): boolean { return this.undone.length > 0 && !this.running; }
  get size(): number { return this.done.length; }
  get nextUndo(): string | null { return this.done.at(-1)?.label ?? null; }
  get nextRedo(): string | null { return this.undone.at(-1)?.label ?? null; }

  push(step: Step): void {
    this.done.push(step);
    if (this.done.length > LIMIT) this.done.shift();
    this.undone = [];
    this.onChange();
  }

  clear(): void {
    this.done = [];
    this.undone = [];
    this.onChange();
  }

  /** Returns the label of the step undone, or null if there was nothing to do. */
  undo(): Promise<string | null> { return this.run(this.done, this.undone, "undo"); }
  redo(): Promise<string | null> { return this.run(this.undone, this.done, "redo"); }

  private async run(from: Step[], to: Step[], dir: "undo" | "redo"): Promise<string | null> {
    if (this.running) return null;
    const step = from.pop();
    if (!step) return null;
    this.running = true;
    this.onChange();
    try {
      await step[dir]();
      to.push(step);
      return step.label;
    } catch (e) {
      // The object changed under us (or is gone): drop this step, and the redo steps that build on it.
      this.undone = [];
      throw e;
    } finally {
      this.running = false;
      this.onChange();
    }
  }
}
