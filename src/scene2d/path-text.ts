import { type IuiBox, type IuiMatrix, type IuiPoint, iuiBoxUnion, iuiMatrixApplyBox } from "../core/matrix.ts";
import { iuiWrap } from "../core/math.ts";
import { type IuiImpact, iuiDefineProps } from "../core/props.ts";
import { IuiPath } from "../vector/path.ts";
import { type IuiSurface, iuiWithGroup } from "./surface.ts";
import { IUI_JOINED_LETTERS, IuiText, type IuiTextOptions, iuiGraphemes } from "./text.ts";

export interface IuiPathTextOptions extends IuiTextOptions {
  path?: IuiPath | string;
  /** Where the text is tied to the line, as a share of its length. `align` tells which end of the text. */
  start?: number;
  /** Distance from the line, to the left of the direction of travel. */
  lift?: number;
}

interface Letter {
  text: string;
  width: number;
  matrix: IuiMatrix;
}

/**
 * Text that runs along a line. Animate `start` to let it glide. Letters beyond the ends of an
 * open line are left out, and go round on a closed one.
 */
export class IuiPathText extends IuiText {
  declare path: IuiPath | string;
  declare start: number;
  declare lift: number;
  #letters: Letter[] | null = null;
  #outline: IuiPath | null = null;

  constructor(options: IuiPathTextOptions = {}) {
    super();
    this.assign(options);
  }

  get outline(): IuiPath {
    return (this.#outline ??= typeof this.path === "string" ? IuiPath.parse(this.path) : this.path);
  }

  override changed(impact: IuiImpact = "shape"): void {
    // The base class reports changes while it is still being constructed.
    if (impact === "shape" && #letters in this) {
      this.#letters = null;
      this.#outline = null;
    }
    super.changed(impact);
  }

  override localBounds(): IuiBox | null {
    let box: IuiBox | null = null;
    for (const { width, matrix } of this.#place()) box = iuiBoxUnion(box, iuiMatrixApplyBox(matrix, { x: 0, y: -0.8 * this.size, width, height: this.size }));
    return box;
  }

  override hits(point: IuiPoint): boolean {
    const spot = this.outline.isEmpty ? null : this.outline.nearest(point);
    return spot !== null && spot.distance <= Math.abs(this.lift) + this.size && this.#place().length > 0;
  }

  protected override paint(surface: IuiSurface): void {
    for (const { text, width, matrix } of this.#place()) {
      iuiWithGroup(surface, { matrix }, () => surface.text({ text, x: 0, y: 0, width, font: this.textFont, paint: this.fill }));
    }
  }

  #place(): Letter[] {
    if (this.#letters) return this.#letters;
    const { outline, letterSpacing, measure, textFont, align, start, lift } = this;
    const text = String(this.text).replace(/\s+/g, " ");
    const { length } = outline;
    if (text.trim() === "" || !(length > 0)) return (this.#letters = []);
    // Joined letters lose their shape when they are cut, so they turn word by word.
    const parts = IUI_JOINED_LETTERS.test(text) ? (text.match(/\s+|\S+/g) ?? []) : iuiGraphemes(text);
    // Measured from the beginning each time, so that pairs of letters keep their kerning.
    let before = "";
    let [seen, spaces] = [0, 0];
    const places = parts.map((part) => {
      const from = seen + spaces;
      before += part;
      seen = measure(before, textFont);
      spaces += letterSpacing;
      return { text: part, from, width: seen + spaces - letterSpacing - from };
    });
    const total = seen + spaces - letterSpacing;
    const lead = start * length - (align === "center" ? total / 2 : align === "right" ? total : 0);
    const wraps = outline.subpaths.length === 1 && outline.subpaths[0]!.closed;
    return (this.#letters = places.flatMap(({ text: letter, from, width }) => {
      const middle = (lead + from + width / 2) / length;
      if (letter === " " || (!wraps && (middle < 0 || middle > 1))) return [];
      const spot = outline.at(wraps ? iuiWrap(middle, 0, 1) : middle);
      const angle = (spot.angle * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const [x, y] = [spot.x - (cos * width) / 2 + sin * lift, spot.y - (sin * width) / 2 - cos * lift];
      return [{ text: letter, width, matrix: [cos, sin, -sin, cos, x, y] as IuiMatrix }];
    }));
  }
}
iuiDefineProps(IuiPathText, "shape", { path: "", start: 0, lift: 0 });
