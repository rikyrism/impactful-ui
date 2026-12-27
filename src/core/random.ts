import { IuiError } from "./errors.ts";

/** Folds any text into a 32-bit seed. */
export function iuiHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

/** Repeatable random source. The same seed always yields the same sequence. */
export class IuiRandom {
  readonly seed: number;
  #state: number;

  constructor(seed: number | string = 1) {
    this.seed = typeof seed === "string" ? iuiHash(seed) : seed >>> 0;
    this.#state = this.seed;
  }

  /** Uniform number in `[0, 1)`. */
  next(): number {
    this.#state = (this.#state + 0x9e3779b9) >>> 0;
    let z = this.#state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return ((z ^ (z >>> 15)) >>> 0) / 0x1_0000_0000;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Integer in `[min, max]`, both ends included. */
  int(min: number, max: number): number {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  gaussian(mean = 0, deviation = 1): number {
    const radius = Math.sqrt(-2 * Math.log(1 - this.next()));
    return mean + deviation * radius * Math.cos(2 * Math.PI * this.next());
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new IuiError("invalid-argument", "cannot pick from an empty list");
    return items[this.int(0, items.length - 1)]!;
  }

  /** Returns a shuffled copy and leaves the input alone. */
  shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const held = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = held;
    }
    return copy;
  }

  /** Independent stream, so adding draws in one place does not disturb another. */
  fork(label: string | number): IuiRandom {
    return new IuiRandom(iuiHash(`${this.seed}/${label}`));
  }

  /** Rewinds to the first draw. Call before every replay. */
  reset(): void {
    this.#state = this.seed;
  }
}
