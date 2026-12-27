import { iuiReportError } from "./errors.ts";

export type IuiUnsubscribe = () => void;

/** Small typed event hub. Listeners may add or remove listeners while an event is running. */
export class IuiEmitter<Events extends object> {
  #listeners = new Map<keyof Events, Set<{ run: (payload: never) => void }>>();

  on<K extends keyof Events>(type: K, listener: (payload: Events[K]) => void): IuiUnsubscribe {
    let set = this.#listeners.get(type);
    if (!set) this.#listeners.set(type, (set = new Set()));
    // Wrapped, so that a function added twice also has to be removed twice.
    const entry = { run: listener as (payload: never) => void };
    set.add(entry);
    return () => void set.delete(entry);
  }

  once<K extends keyof Events>(type: K, listener: (payload: Events[K]) => void): IuiUnsubscribe {
    const stop = this.on(type, (payload) => {
      stop();
      listener(payload);
    });
    return stop;
  }

  /** Every listener runs even if an earlier one throws; failures are reported afterwards. */
  emit<K extends keyof Events>(type: K, payload: Events[K]): void {
    const set = this.#listeners.get(type);
    if (!set || set.size === 0) return;
    for (const entry of [...set]) {
      if (!set.has(entry)) continue;
      try {
        (entry.run as (payload: Events[K]) => void)(payload);
      } catch (error) {
        iuiReportError(error);
      }
    }
  }

  count(type: keyof Events): number {
    return this.#listeners.get(type)?.size ?? 0;
  }

  clear(): void {
    for (const set of this.#listeners.values()) set.clear();
    this.#listeners.clear();
  }
}
