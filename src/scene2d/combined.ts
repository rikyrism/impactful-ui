import { iuiDefineProps } from "../core/props.ts";
import { type IuiCombination, iuiCombinePaths } from "../vector/combine.ts";
import type { IuiPath } from "../vector/path.ts";
import { IuiGroup } from "./node.ts";
import { IuiShape, type IuiShapeOptions } from "./shapes.ts";

class Parts extends IuiGroup {
  readonly #notify: () => void;

  constructor(notify: () => void) {
    super();
    this.#notify = notify;
  }

  protected override onDescendantChange(): void {
    // The base class reports changes while it is still being constructed.
    if (#notify in this) this.#notify();
  }
}

/**
 * One shape made of several. The parts only lend their outlines, so fill and stroke are set
 * here. Moving or changing a part shapes the whole anew, also in the middle of an animation.
 */
export class IuiCombinedShape extends IuiShape {
  declare kind: IuiCombination;
  readonly #parts = new Parts(() => this.changed());

  constructor(options: IuiShapeOptions & { kind?: IuiCombination; parts?: readonly IuiShape[] } = {}) {
    super();
    const { parts = [], ...rest } = options;
    this.assign(rest);
    this.#parts.add(...parts);
  }

  get parts(): readonly IuiShape[] {
    return this.#parts.children as readonly IuiShape[];
  }

  /** Adds shapes at the end. For `subtract`, all but the first are taken away. */
  add(...parts: readonly IuiShape[]): this {
    this.#parts.add(...parts);
    return this;
  }

  protected build(): IuiPath {
    const shown = this.parts.filter((part) => part.visible);
    return iuiCombinePaths(this.kind, shown.map((part) => part.outline.transform(part.matrix)));
  }
}
iuiDefineProps(IuiCombinedShape, "shape", { kind: "union" });
