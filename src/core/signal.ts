import { IuiError, iuiReportError } from "./errors.ts";

const FRESH = 0;
const SUSPECT = 1;
const STALE = 2;
type Freshness = typeof FRESH | typeof SUSPECT | typeof STALE;

interface Source {
  readers: Set<Reader>;
  /** Brings the value up to date and reports nothing; readers get marked if it moved. */
  settle(): void;
}

interface Reader {
  sources: Set<Source>;
  mark(level: Freshness): void;
}

let activeReader: Reader | null = null;
let batchDepth = 0;
const pendingEffects = new Set<Effect>();

function track(source: Source): void {
  if (!activeReader) return;
  source.readers.add(activeReader);
  activeReader.sources.add(source);
}

function release(reader: Reader): void {
  for (const source of reader.sources) source.readers.delete(reader);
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
  readers = new Set<Reader>();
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
    for (const reader of [...this.readers]) reader.mark(STALE);
    flushEffects();
  }

  update(change: (value: T) => T): void {
    this.set(change(this.#value));
  }
}

class Computed<T> implements IuiReadable<T>, Source, Reader {
  readers = new Set<Reader>();
  sources = new Set<Source>();
  #compute: () => T;
  #equals: (a: T, b: T) => boolean;
  #value: T | undefined;
  #hasValue = false;
  #level: Freshness = STALE;
  #busy = false;

  constructor(compute: () => T, equals: (a: T, b: T) => boolean) {
    this.#compute = compute;
    this.#equals = equals;
  }

  mark(level: Freshness): void {
    if (this.#level >= level) return;
    const wasFresh = this.#level === FRESH;
    this.#level = level;
    if (wasFresh) for (const reader of [...this.readers]) reader.mark(SUSPECT);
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
      this.#level = FRESH;
      if (this.#hasValue && this.#equals(this.#value as T, next)) return;
      this.#value = next;
      this.#hasValue = true;
      for (const reader of [...this.readers]) reader.mark(STALE);
    } finally {
      this.#busy = false;
    }
  }

  get(): T {
    this.settle();
    track(this);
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
    return this.#value as T;
  }
}

class Effect implements Reader {
  sources = new Set<Source>();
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
    try {
      this.#cleanup = runTracked(this, this.#body);
    } catch (error) {
      iuiReportError(error);
    }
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
    if (typeof cleanup === "function") iuiUntracked(cleanup);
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

/** Runs now and again after every effective change. May return a cleanup. */
export function iuiEffect(body: () => void | (() => void)): () => void {
  const effect = new Effect(body);
  effect.refresh();
  return () => effect.dispose();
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
