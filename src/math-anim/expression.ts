import { IuiError } from "../core/errors.ts";

const FUNCTIONS: Record<string, (...values: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  log2: Math.log2,
  abs: Math.abs,
  sign: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  min: Math.min,
  max: Math.max,
  mod: (a, b) => a - b * Math.floor(a / b),
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, tau: Math.PI * 2, e: Math.E };
const LEVELS: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2 };
const MAX_DEPTH = 200;
const MAX_TOKENS = 2000;

type Part = (values: Readonly<Record<string, number>>) => number;

/**
 * Turns written math such as `2x^2 + sin(pi x)` into a function. Only arithmetic is
 * understood and nothing is ever run as code, so text from users is safe to pass in.
 */
export function iuiParseExpression(text: string, variables: readonly string[] = ["x"]): (...values: number[]) => number {
  const tokens = [...text.matchAll(/\s*(?:(\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?)|([a-z][a-z\d]*)|(\*\*|[-+*/^(),])|(\S))/giy)].map((match) => {
    if (match[4]) throw new IuiError("parse-failed", `"${match[4]}" cannot be used in an expression`);
    return { number: match[1], word: match[2], sign: match[3] === "**" ? "^" : match[3] };
  });
  // Every sign adds a call when the function runs, so length has to be limited as well as depth.
  if (tokens.length > MAX_TOKENS) throw new IuiError("parse-failed", `the expression has more than ${MAX_TOKENS} parts`);
  let at = 0;
  let depth = 0;
  const peek = () => tokens[at];
  const take = (sign: string): boolean => {
    if (peek()?.sign !== sign) return false;
    at++;
    return true;
  };
  const fail = (): never => {
    const token = peek();
    throw new IuiError("parse-failed", token ? `"${token.number ?? token.word ?? token.sign}" does not fit here in "${text}"` : `"${text}" ends too early`);
  };
  const expect = (sign: string) => void (take(sign) || fail());

  const sum = (level = 1): Part => {
    if (++depth > MAX_DEPTH) throw new IuiError("parse-failed", "the expression is nested too deeply");
    let left = signed();
    for (;;) {
      const token = peek();
      // Two things side by side are multiplied: 2x, 3(x + 1), x sin(x).
      const sign = token && !token.sign ? "*" : token?.sign === "(" ? "*" : (token?.sign ?? "");
      const own = LEVELS[sign];
      if (own === undefined || own < level) break;
      if (token?.sign === sign) at++;
      const [a, b] = [left, own === 1 ? sum(2) : signed()];
      left = sign === "+" ? (v) => a(v) + b(v) : sign === "-" ? (v) => a(v) - b(v) : sign === "*" ? (v) => a(v) * b(v) : (v) => a(v) / b(v);
    }
    depth--;
    return left;
  };
  const signed = (): Part => {
    let negative = false;
    while (peek()?.sign === "-" || peek()?.sign === "+") negative = tokens[at++]!.sign === "-" ? !negative : negative;
    const value = power();
    return negative ? (v) => -value(v) : value;
  };
  const power = (): Part => {
    const base = atom();
    if (!take("^")) return base;
    if (++depth > MAX_DEPTH) throw new IuiError("parse-failed", "the expression is nested too deeply");
    // Read from the right, so 2^3^2 is 2^9.
    const exponent = signed();
    depth--;
    return (v) => base(v) ** exponent(v);
  };
  const atom = (): Part => {
    const token = peek();
    if (!token) return fail();
    if (take("(")) {
      const inner = sum();
      expect(")");
      return inner;
    }
    if (token.number !== undefined) {
      at++;
      const value = Number(token.number);
      return () => value;
    }
    const name = token.word;
    if (name === undefined) return fail();
    at++;
    if (variables.includes(name)) return (v) => v[name]!;
    const constant = Object.hasOwn(CONSTANTS, name.toLowerCase()) ? CONSTANTS[name.toLowerCase()] : undefined;
    if (constant !== undefined) return () => constant;
    const run = Object.hasOwn(FUNCTIONS, name.toLowerCase()) ? FUNCTIONS[name.toLowerCase()] : undefined;
    if (!run) throw new IuiError("parse-failed", `"${name}" is not known; use ${[...variables, ...Object.keys(CONSTANTS), ...Object.keys(FUNCTIONS)].join(", ")}`);
    expect("(");
    const inputs = [sum()];
    while (take(",")) inputs.push(sum());
    expect(")");
    const takes = run === Math.min || run === Math.max ? inputs.length : run.length;
    if (inputs.length !== takes) throw new IuiError("parse-failed", `${name}() takes ${takes} ${takes === 1 ? "value" : "values"}, not ${inputs.length}`);
    return (v) => run(...inputs.map((input) => input(v)));
  };
  const result = sum();
  if (at < tokens.length) fail();
  return (...values) => result(Object.fromEntries(variables.map((name, i) => [name, values[i] ?? Number.NaN])));
}
