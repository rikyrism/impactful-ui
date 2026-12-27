import { IuiError, iuiReportError } from "./errors.ts";

let current: IuiScope | null = null;

/**
 * Owns everything started while it is active: animations, listeners, observers.
 * Disposing it tears all of that down in reverse order.
 */
export class IuiScope {
  #cleanups = new Set<{ run: () => void }>();
  #disposed = false;

  /** A scope created inside another one is disposed with it. */
  constructor(options: { detached?: boolean } = {}) {
    if (!options.detached) current?.own(() => this.dispose());
  }

  get isDisposed(): boolean {
    return this.#disposed;
  }

  /** Runs `body` with this scope collecting whatever it starts. */
  run<T>(body: () => T): T {
    if (this.#disposed) throw new IuiError("invalid-state", "the scope is already disposed");
    const outer = current;
    current = this;
    try {
      return body();
    } finally {
      current = outer;
    }
  }

  /** Wraps a callback so work started by it later still belongs to this scope. */
  bind<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R | undefined {
    return (...args) => (this.#disposed ? undefined : this.run(() => callback(...args)));
  }

  /** Registers a cleanup and returns a function that forgets it again. */
  own(cleanup: () => void): () => void {
    if (this.#disposed) {
      cleanup();
      return () => {};
    }
    const entry = { run: cleanup };
    this.#cleanups.add(entry);
    return () => void this.#cleanups.delete(entry);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const cleanups = [...this.#cleanups].reverse();
    this.#cleanups.clear();
    for (const { run } of cleanups) {
      try {
        run();
      } catch (error) {
        iuiReportError(error);
      }
    }
  }
}

export function iuiCurrentScope(): IuiScope | null {
  return current;
}

/** Ties a cleanup to the active scope, if there is one. */
export function iuiOwn(cleanup: () => void): () => void {
  return current ? current.own(cleanup) : () => {};
}

/**
 * Ties the end of something to the active scope and returns the function that ends it.
 * It runs once at most, and the scope lets go of it afterwards.
 */
export function iuiOwned(end: () => void): () => void {
  let ended = false;
  let forget = () => {};
  const run = () => {
    if (ended) return;
    ended = true;
    forget();
    end();
  };
  forget = iuiOwn(run);
  return run;
}
