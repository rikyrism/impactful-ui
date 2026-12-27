import { IuiError, iuiReportError } from "./errors.ts";
import { iuiOwned } from "./scope.ts";

const FRESH = 0;
const SUSPECT = 1;
const STALE = 2;
type Freshness = typeof FRESH | typeof SUSPECT | typeof STALE;

interface Source {
  readers: Readers;
  /** What the source itself reads, if it is computed. */
  sources?: Set<Source>;
  /** Brings the value up to date and reports nothing; readers get marked if it moved. */
  settle(): void;
}

interface Reader {
  sources: Set<Source>;
  readonly self: WeakRef<Reader>;
  /** True when an effect depends on it, directly or through others. */
  readonly isWatched: boolean;
  mark(level: Freshness): void;
}

/**
 * Who reads a source. Effects, and computed values that an effect depends on, are held firmly.
 * Any other computed value is held weakly, so it does not live as long as its signals.
 */
class Readers {
  #firm = new Set<Reader>();
  #weak = new Set<WeakRef<Reader>>();
  #limit = 64;

  get hasFirm(): boolean {
    return this.#firm.size > 0;
  }

  add(reader: Reader): void {
    if (reader.isWatched) {
      this.#firm.add(reader);
      return;
    }
    this.#weak.add(reader.self);
    if (this.#weak.size <= this.#limit) return;
    this.list();
    this.#limit = Math.max(64, this.#weak.size * 2);
  }

  delete(reader: Reader): void {
    this.#firm.delete(reader);
    this.#weak.delete(reader.self);
  }

  list(): Reader[] {
    const readers = [...this.#firm];
    for (const self of this.#weak) {
      const reader = self.deref();
      if (reader) readers.push(reader);
      else this.#weak.delete(self);
    }
    return readers;
  }
}

let activeReader: Reader | null = null;
let batchDepth = 0;
const pendingEffects = new Set<Effect>();

function track(source: Source): void {
  if (!activeReader) return;
  relink(source, activeReader, true);
  activeReader.sources.add(source);
}

/** Adds or removes a reader. When that decides whether the source is watched, its own sources are told. */
function relink(source: Source, reader: Reader, reads: boolean): void {
  const before = source.readers.hasFirm;
  source.readers.delete(reader);
  if (reads) source.readers.add(reader);
  if (source.readers.hasFirm === before || !source.sources) return;
  for (const inner of source.sources) relink(inner, source as Source & Reader, true);
}

function release(reader: Reader): void {
  for (const source of reader.sources) relink(source, reader, false);
  reader.sources.clear();
}

function runTracked<T>(reader: Reader, body: () => T): T {
  const outer = activeReader;
  activeReader = reader;
  try {
    return body();
  } finally {
    activeReader = outer;
  }
}

function flushEffects(): void {
  if (batchDepth > 0) return;
  let rounds = 0;
  while (pendingEffects.size > 0) {
    if (++rounds > 100) {
      pendingEffects.clear();
      throw new IuiError("cycle", "effects keep triggering each other");
    }
    const run = [...pendingEffects];
    pendingEffects.clear();
    batchDepth++;
    try {
      for (const effect of run) effect.refresh();
    } finally {
      batchDepth--;
    }
  }
}

export interface IuiReadable<T> {
  /** Current value. Registers a dependency when called inside a computed value or effect. */
  get(): T;
  /** Current value without registering a dependency. */
  peek(): T;
}

export interface IuiSignal<T> extends IuiReadable<T> {
  set(value: T): void;
  update(change: (value: T) => T): void;
}

export interface IuiSignalOptions<T> {
  equals?: (a: T, b: T) => boolean;
}

class SignalNode<T> implements IuiSignal<T>, Source {
  readers = new Readers();
  #value: T;
  #equals: (a: T, b: T) => boolean;

  constructor(value: T, equals: (a: T, b: T) => boolean) {
    this.#value = value;
    this.#equals = equals;
  }

  settle(): void {}

  get(): T {
    track(this);
    return this.#value;
  }

  peek(): T {
    return this.#value;
  }

  set(value: T): void {
    if (this.#equals(this.#value, value)) return;
    this.#value = value;
    for (const reader of this.readers.list()) reader.mark(STALE);
    flushEffects();
  }

  update(change: (value: T) => T): void {
    this.set(change(this.#value));
  }
}

class Computed<T> implements IuiReadable<T>, Source, Reader {
  readers = new Readers();
  sources = new Set<Source>();
  readonly self: WeakRef<Reader> = new WeakRef<Reader>(this);
  #compute: () => T;
  #equals: (a: T, b: T) => boolean;
  #value: T | undefined;
  #hasValue = false;
  /** Kept like a value and thrown at whoever reads, until a source changes. */
  #failure: { error: unknown } | null = null;
  #level: Freshness = STALE;
  #busy = false;

  constructor(compute: () => T, equals: (a: T, b: T) => boolean) {
    this.#compute = compute;
    this.#equals = equals;
  }

  get isWatched(): boolean {
    return this.readers.hasFirm;
  }

  mark(level: Freshness): void {
    if (this.#level >= level) return;
    const wasFresh = this.#level === FRESH;
    this.#level = level;
    if (wasFresh) for (const reader of this.readers.list()) reader.mark(SUSPECT);
  }

  settle(): void {
    if (this.#busy) throw new IuiError("cycle", "a computed value depends on itself");
    if (this.#level === SUSPECT) {
      for (const source of [...this.sources]) {
        source.settle();
        if ((this.#level as Freshness) === STALE) break;
      }
      if ((this.#level as Freshness) === SUSPECT) this.#level = FRESH;
    }
    if (this.#level === FRESH) return;
    this.#busy = true;
    release(this);
    try {
      const next = runTracked(this, this.#compute);
      if (!this.#failure && this.#hasValue && this.#equals(this.#value as T, next)) return;
      this.#failure = null;
      this.#value = next;
      this.#hasValue = true;
    } catch (error) {
      this.#failure = { error };
    } finally {
      this.#level = FRESH;
      this.#busy = false;
    }
    for (const reader of this.readers.list()) reader.mark(STALE);
  }

  get(): T {
    try {
      this.settle();
    } finally {
      // Even after a failure, so that the reader hears about the next change.
      track(this);
    }
    if (this.#failure) throw this.#failure.error;
    return this.#value as T;
  }

  peek(): T {
    const outer = activeReader;
    activeReader = null;
    try {
      this.settle();
    } finally {
      activeReader = outer;
    }
    if (this.#failure) throw this.#failure.error;
    return this.#value as T;
  }
}

class Effect implements Reader {
  sources = new Set<Source>();
  readonly self: WeakRef<Reader> = new WeakRef<Reader>(this);
  readonly isWatched = true;
  #body: () => void | (() => void);
  #cleanup: void | (() => void) = undefined;
  #level: Freshness = STALE;
  #disposed = false;

  constructor(body: () => void | (() => void)) {
    this.#body = body;
  }

  mark(level: Freshness): void {
    if (this.#disposed) return;
    if (level > this.#level) this.#level = level;
    pendingEffects.add(this);
  }

  refresh(): void {
    try {
      this.#run();
    } catch (error) {
      iuiReportError(error);
    }
  }

  #run(): void {
    if (this.#disposed) return;
    if (this.#level === SUSPECT) {
      for (const source of [...this.sources]) {
        source.settle();
        if ((this.#level as Freshness) === STALE) break;
      }
      if ((this.#level as Freshness) === SUSPECT) this.#level = FRESH;
    }
    if (this.#level === FRESH) return;
    this.#level = FRESH;
    this.#runCleanup();
    release(this);
    const cleanup = runTracked(this, this.#body);
    this.#cleanup = cleanup;
    if (!this.#disposed) return;
    // It was disposed by its own body, so what that body left behind goes at once.
    release(this);
    this.#runCleanup();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    pendingEffects.delete(this);
    release(this);
    this.#runCleanup();
  }

  #runCleanup(): void {
    const cleanup = this.#cleanup;
    this.#cleanup = undefined;
    if (typeof cleanup !== "function") return;
    try {
      iuiUntracked(cleanup);
    } catch (error) {
      iuiReportError(error);
    }
  }
}

/** Writable reactive value. Writing an equal value changes nothing. */
export function iuiSignal<T>(value: T, options: IuiSignalOptions<T> = {}): IuiSignal<T> {
  return new SignalNode(value, options.equals ?? Object.is);
}

/** Lazy derived value. Runs only when read, and only after a dependency really changed. */
export function iuiComputed<T>(compute: () => T, options: IuiSignalOptions<T> = {}): IuiReadable<T> {
  return new Computed(compute, options.equals ?? Object.is);
}

/** Runs now and again after every effective change. May return a cleanup. Ends with the active scope. */
export function iuiEffect(body: () => void | (() => void)): () => void {
  const effect = new Effect(body);
  // Writes made by the first run wait until it is over, as they do in later runs.
  iuiBatch(() => effect.refresh());
  return iuiOwned(() => effect.dispose());
}

/** Groups writes so effects run once, after the last one. */
export function iuiBatch<T>(body: () => T): T {
  batchDepth++;
  try {
    return body();
  } finally {
    batchDepth--;
    flushEffects();
  }
}

/** Reads signals without subscribing to them. */
export function iuiUntracked<T>(body: () => T): T {
  const outer = activeReader;
  activeReader = null;
  try {
    return body();
  } finally {
    activeReader = outer;
  }
}
