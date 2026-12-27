import { IuiError } from "../core/errors.ts";

export interface IuiNumberFormat {
  decimals?: number;
  /** Shows a plus in front of positive numbers. */
  sign?: boolean;
  /** Separator between groups of three digits. */
  group?: string;
  prefix?: string;
  unit?: string;
}

/** Writes a number with fixed decimals. Never gives a negative zero. */
export function iuiFormatNumber(value: number, format: IuiNumberFormat = {}): string {
  const { decimals = 0, sign = false, group = "", prefix = "", unit = "" } = format;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 20) throw new IuiError("invalid-argument", "decimals must be a whole number from 0 to 20");
  if (Number.isNaN(value)) return "–";
  if (!Number.isFinite(value)) return `${value < 0 ? "−" : sign ? "+" : ""}${prefix}∞${unit}`;
  // The nudge rounds 1.005 up, although it is stored as slightly less.
  const size = Math.abs(value);
  const digits = (size + size * Number.EPSILON).toFixed(decimals);
  const isZero = !/[1-9]/.test(digits);
  const [whole = "0", rest] = digits.split(".");
  const grouped = group && !whole.includes("e") ? whole.replace(/\B(?=(\d{3})+$)/g, group) : whole;
  const lead = value < 0 && !isZero ? "−" : sign ? "+" : "";
  return `${lead}${prefix}${grouped}${rest === undefined ? "" : `.${rest}`}${unit}`;
}

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/** Writes 1000 as 10³. */
export function iuiFormatPower(value: number, base = 10): string {
  const power = Math.round(Math.log(value) / Math.log(base));
  const digits = Array.from(String(Math.abs(power)), (digit) => SUPERSCRIPT[Number(digit)]).join("");
  return `${base}${power < 0 ? "⁻" : ""}${digits}`;
}

/** Writes an angle in radians as a fraction of π, such as 3π/4. */
export function iuiFormatPi(value: number): string {
  if (!Number.isFinite(value)) return iuiFormatNumber(value);
  const share = value / Math.PI;
  for (let below = 1; below <= 24; below++) {
    const above = Math.round(share * below);
    if (Math.abs(share * below - above) > 1e-6) continue;
    if (above === 0) return "0";
    const size = Math.abs(above);
    return `${above < 0 ? "−" : ""}${size === 1 ? "" : size}π${below === 1 ? "" : `/${below}`}`;
  }
  return iuiFormatNumber(value, { decimals: 2 });
}
