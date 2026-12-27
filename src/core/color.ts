import { IuiError } from "./errors.ts";
import { iuiClamp, iuiLerp, iuiRound, iuiShortestTurn } from "./math.ts";

/** Gamma-encoded sRGB with every channel in `[0, 1]`. */
export interface IuiColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type IuiColorSpace = "oklab" | "oklch" | "linear" | "srgb";
type Triple = [number, number, number];

const NAMED = new Map<string, string>(
  (
    "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 " +
    "black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 " +
    "chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff " +
    "darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b " +
    "darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a " +
    "darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 " +
    "deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 " +
    "forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 " +
    "greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c " +
    "lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff " +
    "lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a " +
    "lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 " +
    "lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd " +
    "mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a " +
    "mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 " +
    "navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 " +
    "palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f " +
    "pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 " +
    "saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb " +
    "slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 " +
    "thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 " +
    "yellowgreen 9acd32"
  )
    .split(" ")
    .reduce<[string, string][]>((pairs, word, i, all) => {
      if (i % 2 === 0) pairs.push([word, all[i + 1]!]);
      return pairs;
    }, []),
);

export function iuiIsNamedColor(name: string): boolean {
  const key = name.toLowerCase();
  return key === "transparent" || NAMED.has(key);
}

function decodeGamma(c: number): number {
  const m = Math.abs(c);
  return m <= 0.04045 ? c / 12.92 : Math.sign(c) * ((m + 0.055) / 1.055) ** 2.4;
}

function encodeGamma(c: number): number {
  const m = Math.abs(c);
  return m <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * m ** (1 / 2.4) - 0.055);
}

export function iuiToLinear(color: IuiColor): Triple {
  return [decodeGamma(color.r), decodeGamma(color.g), decodeGamma(color.b)];
}

export function iuiFromLinear([r, g, b]: Triple, a = 1): IuiColor {
  return {
    r: iuiClamp(encodeGamma(r), 0, 1),
    g: iuiClamp(encodeGamma(g), 0, 1),
    b: iuiClamp(encodeGamma(b), 0, 1),
    a: iuiClamp(a, 0, 1),
  };
}

/** Lightness in `[0, 1]` followed by the two opponent axes. */
export function iuiToOklab(color: IuiColor): Triple {
  const [r, g, b] = iuiToLinear(color);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([L, A, B]: Triple): Triple {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function iuiFromOklab(lab: Triple, a = 1): IuiColor {
  return iuiFromLinear(oklabToLinear(lab), a);
}

/** Lightness, chroma and hue in degrees. */
export function iuiToOklch(color: IuiColor): Triple {
  const [L, A, B] = iuiToOklab(color);
  const hue = (Math.atan2(B, A) * 180) / Math.PI;
  return [L, Math.hypot(A, B), hue < 0 ? hue + 360 : hue];
}

/** Colours outside sRGB lose chroma, never lightness or hue. */
export function iuiFromOklch([L, C, H]: Triple, a = 1): IuiColor {
  const angle = (H * Math.PI) / 180;
  const at = (chroma: number): Triple => oklabToLinear([L, chroma * Math.cos(angle), chroma * Math.sin(angle)]);
  const fits = (rgb: Triple) => rgb.every((c) => c >= -1e-4 && c <= 1 + 1e-4);
  let rgb = at(C);
  if (!fits(rgb)) {
    let low = 0;
    let high = C;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (fits(at(mid))) low = mid;
      else high = mid;
    }
    rgb = at(low);
  }
  return iuiFromLinear(rgb, a);
}

function labToLinear([L, a, b]: Triple): Triple {
  const fy = (L + 16) / 116;
  const unfold = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
  const x = unfold(fy + a / 500) * 0.9642956764;
  const y = L > 8 ? fy ** 3 : L / (24389 / 27);
  const z = unfold(fy - b / 200) * 0.8251046025;
  return [
    3.1341358529 * x - 1.6173863321 * y - 0.4906619461 * z,
    -0.9787954765 * x + 1.9162543774 * y + 0.0334427312 * z,
    0.0719553798 * x - 0.2289768264 * y + 1.4053860351 * z,
  ];
}

function hslToRgb(h: number, s: number, l: number): Triple {
  const k = (n: number) => (((n + h / 30) % 12) + 12) % 12;
  const reach = s * Math.min(l, 1 - l);
  const channel = (n: number) => l - reach * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [channel(0), channel(8), channel(4)];
}

const ANGLE_UNITS: Record<string, number> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

function readNumber(token: string, percentOf: number): number {
  if (token === "none") return 0;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/i.exec(token);
  if (!match) return NaN;
  const value = Number(match[1]);
  return match[2] ? (value / 100) * percentOf : value;
}

function readAngle(token: string): number {
  if (token === "none") return 0;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)?$/i.exec(token);
  return match ? Number(match[1]) * ANGLE_UNITS[(match[2] ?? "deg").toLowerCase()]! : NaN;
}

function readFunction(name: string, body: string): IuiColor | null {
  const [main = "", slashAlpha, extra] = body.split("/").map((part) => part.trim());
  if (extra !== undefined) return null;
  const parts = main.split(/\s*,\s*|\s+/).filter(Boolean);
  let space = "";
  if (name === "color") space = parts.shift() ?? "";
  let alphaToken = slashAlpha;
  if (alphaToken === undefined && parts.length === 4 && main.includes(",")) alphaToken = parts.pop();
  if (parts.length !== 3) return null;
  const alpha = alphaToken === undefined ? 1 : readNumber(alphaToken, 1);
  const [p0, p1, p2] = parts as [string, string, string];
  let color: IuiColor;
  switch (name) {
    case "rgb":
    case "rgba":
      color = { r: readNumber(p0, 255) / 255, g: readNumber(p1, 255) / 255, b: readNumber(p2, 255) / 255, a: alpha };
      break;
    case "hsl":
    case "hsla": {
      const saturation = iuiClamp(readNumber(p1.replace(/%?$/, "%"), 1), 0, 1);
      const [r, g, b] = hslToRgb(readAngle(p0), saturation, readNumber(p2.replace(/%?$/, "%"), 1));
      color = { r, g, b, a: alpha };
      break;
    }
    case "hwb": {
      let white = readNumber(p1.replace(/%?$/, "%"), 1);
      let black = readNumber(p2.replace(/%?$/, "%"), 1);
      const sum = white + black;
      if (sum > 1) {
        white /= sum;
        black /= sum;
      }
      const tint = hslToRgb(readAngle(p0), 1, 0.5).map((c) => c * (1 - white - black) + white) as Triple;
      color = { r: tint[0], g: tint[1], b: tint[2], a: alpha };
      break;
    }
    case "oklab":
      color = iuiFromOklab([readNumber(p0, 1), readNumber(p1, 0.4), readNumber(p2, 0.4)], alpha);
      break;
    case "oklch":
      color = iuiFromOklch([readNumber(p0, 1), readNumber(p1, 0.4), readAngle(p2)], alpha);
      break;
    case "lab":
      color = iuiFromLinear(labToLinear([readNumber(p0, 100), readNumber(p1, 125), readNumber(p2, 125)]), alpha);
      break;
    case "lch": {
      const chroma = readNumber(p1, 150);
      const angle = (readAngle(p2) * Math.PI) / 180;
      const lab: Triple = [readNumber(p0, 100), chroma * Math.cos(angle), chroma * Math.sin(angle)];
      color = iuiFromLinear(labToLinear(lab), alpha);
      break;
    }
    case "color": {
      const v: Triple = [readNumber(p0, 1), readNumber(p1, 1), readNumber(p2, 1)];
      if (space === "srgb") color = { r: v[0], g: v[1], b: v[2], a: alpha };
      else if (space === "srgb-linear") color = iuiFromLinear(v, alpha);
      else if (space === "display-p3") {
        const [r, g, b] = v.map(decodeGamma) as Triple;
        color = iuiFromLinear(
          [
            1.2249401763 * r - 0.2249401763 * g,
            -0.0420569547 * r + 1.0420569547 * g,
            -0.0196375546 * r - 0.0786360456 * g + 1.0982736001 * b,
          ],
          alpha,
        );
      } else return null;
      break;
    }
    default:
      return null;
  }
  if (![color.r, color.g, color.b, color.a].every((c) => Number.isFinite(c))) return null;
  return {
    r: iuiClamp(color.r, 0, 1),
    g: iuiClamp(color.g, 0, 1),
    b: iuiClamp(color.b, 0, 1),
    a: iuiClamp(color.a, 0, 1),
  };
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

function readColorMix(body: string): IuiColor | null {
  const [method, first, second, extra] = splitTopLevel(body);
  if (!method || !first || !second || extra !== undefined) return null;
  const spaces: Record<string, IuiColorSpace> = {
    "in oklab": "oklab",
    "in oklch": "oklch",
    "in srgb": "srgb",
    "in srgb-linear": "linear",
  };
  const space = spaces[method.replace(/\s+/g, " ")];
  if (!space) return null;
  const read = (part: string) => {
    const share = /(?:^|\s)([\d.]+)%(?=\s|$)/.exec(part);
    const color = iuiTryParseColor(share ? part.replace(share[0], " ") : part);
    return color ? { color, share: share ? Number(share[1]) : undefined } : null;
  };
  const a = read(first);
  const b = read(second);
  if (!a || !b) return null;
  const shareA = a.share ?? (b.share === undefined ? 50 : 100 - b.share);
  const shareB = b.share ?? 100 - shareA;
  const total = shareA + shareB;
  if (!(total > 0) || shareA < 0 || shareB < 0) return null;
  const mixed = iuiMixColor(a.color, b.color, shareB / total, space);
  return total < 100 ? { ...mixed, a: (mixed.a * total) / 100 } : mixed;
}

/** Reads any CSS colour that does not depend on context. Returns `null` for everything else. */
export function iuiTryParseColor(input: string): IuiColor | null {
  const text = input.trim().toLowerCase();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = text.startsWith("#") ? text.slice(1) : NAMED.get(text);
  if (hex !== undefined) {
    if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) return null;
    const wide = hex.length > 4 ? hex : hex.replace(/./g, "$&$&");
    const channel = (at: number) => parseInt(wide.slice(at, at + 2), 16) / 255;
    return { r: channel(0), g: channel(2), b: channel(4), a: wide.length === 8 ? channel(6) : 1 };
  }
  const call = /^([a-z-]+)\((.*)\)$/s.exec(text);
  if (!call) return null;
  return call[1] === "color-mix" ? readColorMix(call[2]!) : readFunction(call[1]!, call[2]!.trim());
}

export function iuiParseColor(input: string): IuiColor {
  const color = iuiTryParseColor(input);
  if (!color) throw new IuiError("parse-failed", `"${input}" is not a colour this library can read`);
  return color;
}

/**
 * Blends two colours. OKLab keeps the midpoint clean and evenly bright. Channels are
 * weighted by alpha, so fading to `transparent` does not pass through black.
 */
export function iuiMixColor(from: IuiColor, to: IuiColor, t: number, space: IuiColorSpace = "oklab"): IuiColor {
  if (t === 0) return { ...from };
  if (t === 1) return { ...to };
  const alpha = iuiClamp(iuiLerp(from.a, to.a, t), 0, 1);
  const weigh = (a: number, b: number): number =>
    alpha === 0 ? iuiLerp(a, b, t) : iuiLerp(a * from.a, b * to.a, t) / iuiLerp(from.a, to.a, t);
  const blend = (a: Triple, b: Triple): Triple => [weigh(a[0], b[0]), weigh(a[1], b[1]), weigh(a[2], b[2])];
  switch (space) {
    case "srgb": {
      const [r, g, b] = blend([from.r, from.g, from.b], [to.r, to.g, to.b]);
      return { r: iuiClamp(r, 0, 1), g: iuiClamp(g, 0, 1), b: iuiClamp(b, 0, 1), a: alpha };
    }
    case "linear":
      return iuiFromLinear(blend(iuiToLinear(from), iuiToLinear(to)), alpha);
    case "oklab":
      return iuiFromOklab(blend(iuiToOklab(from), iuiToOklab(to)), alpha);
    case "oklch": {
      const a = iuiToOklch(from);
      const b = iuiToOklch(to);
      // A colourless end has no meaningful hue, so it borrows the other one.
      if (a[1] < 1e-4 || from.a === 0) a[2] = b[2];
      if (b[1] < 1e-4 || to.a === 0) b[2] = a[2];
      const hue = a[2] + iuiShortestTurn(a[2], b[2]) * t;
      return iuiFromOklch([weigh(a[0], b[0]), Math.max(0, weigh(a[1], b[1])), hue], alpha);
    }
  }
}

/** Shortest CSS text: hex when opaque, `rgb()` with alpha otherwise. */
export function iuiFormatColor(color: IuiColor): string {
  const byte = (c: number) => Math.round(iuiClamp(c, 0, 1) * 255);
  if (color.a >= 1) {
    return `#${[color.r, color.g, color.b].map((c) => byte(c).toString(16).padStart(2, "0")).join("")}`;
  }
  return `rgb(${byte(color.r)} ${byte(color.g)} ${byte(color.b)} / ${iuiRound(iuiClamp(color.a, 0, 1), 4)})`;
}

/** Paints `top` over `bottom`. */
export function iuiOverlayColor(top: IuiColor, bottom: IuiColor): IuiColor {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const channel = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: channel(top.r, bottom.r), g: channel(top.g, bottom.g), b: channel(top.b, bottom.b), a };
}
