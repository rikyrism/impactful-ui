import { type IuiColor, iuiFormatColor, iuiFromOklch, iuiOverlayColor, iuiParseColor, iuiToLinear, iuiToOklch } from "../core/color.ts";

const read = (color: IuiColor | string): IuiColor => (typeof color === "string" ? iuiParseColor(color) : color);

/** Perceived brightness from 0 to 1, as defined for accessibility checks. */
export function iuiLuminance(color: IuiColor | string): number {
  const [r, g, b] = iuiToLinear(read(color));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Contrast ratio from 1 to 21. See-through ink is laid over the surface first, and a
 * see-through surface over `below`.
 */
export function iuiContrast(ink: IuiColor | string, surface: IuiColor | string, below: IuiColor | string = "#fff"): number {
  const ground = iuiOverlayColor(read(surface), read(below));
  const [a, b] = [iuiLuminance(iuiOverlayColor(read(ink), ground)), iuiLuminance(ground)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Ratio as text. Cut off instead of rounded, so that a failing value never reads as a pass. */
export function iuiFormatContrast(ratio: number): string {
  return `${(Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2)}:1`;
}

/** Least ratio that text of this size needs. Large text may be fainter. */
export function iuiNeededContrast(size: number, weight = 400): number {
  return size >= 24 || (size >= 56 / 3 && weight >= 700) ? 3 : 4.5;
}

/**
 * Nearest colour that is readable on a surface. Hue stays, only lightness moves. When not
 * even black or white is enough, the better of the two is given.
 */
export function iuiReadableColor(ink: IuiColor | string, surface: IuiColor | string, ratio = 4.5): IuiColor {
  const [color, ground] = [{ ...read(ink), a: 1 }, read(surface)];
  if (iuiContrast(color, ground) >= ratio) return color;
  const [lightness, chroma, hue] = iuiToOklch(color);
  // Colours are written as bytes, so the check has to hold after rounding too.
  const at = (l: number) => iuiParseColor(iuiFormatColor(iuiFromOklch([l, chroma, hue])));
  const search = (end: 0 | 1): IuiColor | null => {
    if (iuiContrast(at(end), ground) < ratio) return null;
    let [near, far] = [lightness, end as number];
    for (let i = 0; i < 24; i++) {
      const middle = (near + far) / 2;
      if (iuiContrast(at(middle), ground) >= ratio) far = middle;
      else near = middle;
    }
    return at(far);
  };
  const [darker, lighter] = [search(0), search(1)];
  if (darker && lighter) {
    const gap = (candidate: IuiColor) => Math.abs(iuiToOklch(candidate)[0] - lightness);
    return gap(darker) <= gap(lighter) ? darker : lighter;
  }
  if (darker || lighter) return (darker ?? lighter)!;
  const [black, white] = [iuiParseColor("#000"), iuiParseColor("#fff")];
  return iuiContrast(black, ground) >= iuiContrast(white, ground) ? black : white;
}
