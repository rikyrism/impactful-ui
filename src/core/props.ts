import { IuiError } from "./errors.ts";

export const IUI_VALUES = Symbol("iui.values");

/** What a property influences, so that only the needed work is redone. */
export type IuiImpact = "place" | "shape" | "paint";

export interface IuiReactive {
  [IUI_VALUES]: Record<string, unknown>;
  changed(impact: IuiImpact): void;
}

/**
 * Gives a class properties that report when they change. Numbers must stay finite,
 * because one broken value would silently spoil everything that depends on it.
 */
export function iuiDefineProps<T extends IuiReactive>(
  type: abstract new (...args: never[]) => T,
  impact: IuiImpact,
  defaults: { [K in keyof T]?: T[K] },
): void {
  for (const [key, fallback] of Object.entries(defaults)) {
    Object.defineProperty(type.prototype, key, {
      configurable: true,
      enumerable: true,
      get(this: IuiReactive) {
        const values = this[IUI_VALUES];
        return key in values ? values[key] : fallback;
      },
      set(this: IuiReactive, value: unknown) {
        if (typeof fallback === "number" && !(typeof value === "number" && Number.isFinite(value))) {
          throw new IuiError("invalid-argument", `"${key}" must be a finite number, received ${String(value)}`);
        }
        const values = this[IUI_VALUES];
        if (Object.is(key in values ? values[key] : fallback, value)) return;
        values[key] = value;
        this.changed(impact);
      },
    });
  }
}

/** Sets several properties at once and refuses names the object does not know. */
export function iuiAssignProps(target: object, options: object): void {
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    if (!(key in target)) throw new IuiError("invalid-argument", `"${key}" is not a property of this node`);
    (target as Record<string, unknown>)[key] = value;
  }
}
