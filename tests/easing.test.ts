import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError } from "../src/core/index.ts";
import { iuiSpringEase } from "../src/physics/index.ts";
import {
  iuiBezierEase,
  iuiEaseNames,
  iuiEaseToCss,
  iuiIrregularEase,
  iuiRegisterEase,
  iuiResolveEase,
  iuiStepsEase,
} from "../src/timeline/easing.ts";
import { type IuiPlaybackShape, iuiLocate, iuiTotalDuration } from "../src/timeline/playhead.ts";
import { iuiStagger } from "../src/timeline/stagger.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test("every built-in easing starts at 0, ends at 1 and stays finite outside", () => {
  assert.ok(iuiEaseNames().length > 40);
  for (const name of iuiEaseNames()) {
    const ease = iuiResolveEase(name);
    near(ease(0), 0, 1e-9);
    near(ease(1), 1, 1e-9);
    for (let i = -5; i <= 15; i++) assert.ok(Number.isFinite(ease(i / 10)), `${name} at ${i / 10}`);
  }
});

test("easing directions mirror each other", () => {
  for (const family of ["quad", "sine", "circ", "expo", "back", "bounce", "elastic"]) {
    const into = iuiResolveEase(`${family}-in`);
    const out = iuiResolveEase(`${family}-out`);
    const both = iuiResolveEase(`${family}-in-out`);
    for (const t of [0.1, 0.35, 0.8]) near(out(t), 1 - into(1 - t));
    near(both(0.5), 0.5, 1e-9);
  }
  near(iuiResolveEase("bounce-in")(-0.5), -2.234375);
  near(iuiResolveEase("power-in(3)")(0.5), 0.125);
});

test("bezier easing matches a dense numeric solution, including vertical tangents", () => {
  for (const [a, b, c, d] of [
    [0.25, 0.1, 0.25, 1],
    [0, 1, 1, 0],
    [1, 0, 0, 1],
    [0.5, -0.8, 0.5, 1.8],
  ] as const) {
    const ease = iuiBezierEase(a, b, c, d);
    const at = (p: number, q: number, u: number) => 3 * (1 - u) ** 2 * u * p + 3 * (1 - u) * u * u * q + u ** 3;
    for (let u = 0.02; u < 1; u += 0.02) near(ease(at(a, c, u)), at(b, d, u), 2e-3);
  }
  assert.throws(() => iuiBezierEase(NaN, 0, 0, 0), IuiError);
});

test("steps and css syntax parse, unknown names fail loudly", () => {
  const end = iuiStepsEase(4);
  assert.deepEqual([end(0.25), end(0.99), end(1)], [0.25, 0.75, 1]);
  const start = iuiResolveEase("steps(4, jump-start)");
  assert.deepEqual([start(0.01), start(0.25)], [0.25, 0.25]);
  const stops = iuiResolveEase("linear(0, 0.5 20%, 0.5 60%, 1)");
  near(stops(0.1), 0.25);
  near(stops(0.4), 0.5);
  near(stops(0.8), 0.75);
  near(iuiResolveEase("linear(0, 1, 0)")(0.25), 0.5);
  near(iuiResolveEase("cubic-bezier(.25, .1, .25, 1)")(0.3), iuiResolveEase("ease")(0.3));
  for (const bad of ["constructor", "tostring", "quad", "back-out(x)", "linear()", "steps(0)", "", "cubic-bezier(1,2)"]) {
    assert.throws(() => iuiResolveEase(bad), IuiError, bad);
  }
});

test("css output follows the curve closely with few points", () => {
  for (const input of ["cubic-out", "elastic-out", "bounce-out", iuiSpringEase({ duration: 400, bounce: 0.4 })]) {
    const css = iuiEaseToCss(input);
    const back = iuiResolveEase(css);
    const source = iuiResolveEase(input);
    for (let i = 0; i <= 200; i++) near(back(i / 200), source(i / 200), 0.004);
    assert.ok(css.split(",").length < 90, css);
  }
  assert.equal(iuiEaseToCss("linear"), "linear(0, 1)");
});

test("custom easings register once and irregular ones repeat", () => {
  iuiRegisterEase("test-curve", (t) => t * t);
  assert.equal(iuiResolveEase("test-curve")(0.5), 0.25);
  assert.throws(() => iuiRegisterEase("test-curve", (t) => t), IuiError);
  assert.throws(() => iuiRegisterEase("quad-in", (t) => t), IuiError);
  const a = iuiIrregularEase(8, 2, "x");
  const b = iuiIrregularEase(8, 2, "x");
  let last = 0;
  for (let i = 0; i <= 40; i++) {
    assert.equal(a(i / 40), b(i / 40));
    assert.ok(a(i / 40) >= last);
    last = a(i / 40);
  }
  assert.equal(last, 1);
});

test("stagger covers lists, grids, easing and limits", () => {
  const list = (stagger: ReturnType<typeof iuiStagger>, n: number) =>
    Array.from({ length: n }, (_, i) => Math.round(stagger(null, i, n) * 10) / 10);
  assert.deepEqual(list(iuiStagger(10), 5), [0, 10, 20, 30, 40]);
  assert.deepEqual(list(iuiStagger(10, { from: "center" }), 5), [20, 10, 0, 10, 20]);
  assert.deepEqual(list(iuiStagger(10, { from: "edges" }), 5), [0, 10, 20, 10, 0]);
  assert.deepEqual(list(iuiStagger(10, { from: "last", start: 5 }), 5), [45, 35, 25, 15, 5]);
  assert.deepEqual(list(iuiStagger(10, { ease: "quad-in" }), 5), [0, 2.5, 10, 22.5, 40]);
  assert.deepEqual(list(iuiStagger(10, { grid: [3, 2] }), 6), [0, 10, 20, 10, 14.1, 22.4]);
  assert.deepEqual(list(iuiStagger(10, { grid: 3, axis: "x", from: "center" }), 6), [10, 0, 10, 10, 0, 10]);
  assert.deepEqual(list(iuiStagger(10, { limit: 20 }), 5), [0, 5, 10, 15, 20]);
  assert.deepEqual(list(iuiStagger(10, { ease: "quad-in" }), 1), [0]);
  const random = list(iuiStagger(10, { from: "random", seed: 3 }), 6);
  assert.deepEqual(random, list(iuiStagger(10, { from: "random", seed: 3 }), 6));
  assert.deepEqual([...random].sort((a, b) => a - b), [0, 10, 20, 30, 40, 50]);
});

const shape = (part: Partial<IuiPlaybackShape>): IuiPlaybackShape => ({
  duration: 1000,
  repeat: 0,
  gap: 0,
  alternate: false,
  reversed: false,
  ...part,
});

test("playhead agrees with itself at pass boundaries", () => {
  assert.deepEqual(iuiLocate(shape({ duration: 609.4044366, repeat: 4000 }), 609.4044366 * 3670), {
    iteration: 3670,
    elapsed: 0,
    local: 0,
    backward: false,
  });
  assert.equal(iuiLocate(shape({ duration: 0.1, repeat: 3 }), 0.1 + 0.2).iteration, 3);
  assert.equal(iuiTotalDuration(shape({ duration: 271.1, repeat: 3, gap: 300.3 })), 1985.3);
  const end = iuiLocate(shape({ repeat: 1, alternate: true }), 99999);
  assert.deepEqual([end.iteration, end.local], [1, 0]);
  const gap = iuiLocate(shape({ repeat: 1, gap: 200 }), 1100);
  assert.deepEqual([gap.iteration, gap.local], [0, 1000]);
  assert.equal(iuiLocate(shape({ reversed: true }), 200).local, 800);
  assert.equal(iuiTotalDuration(shape({ duration: 0, repeat: Infinity })), 0);
  const zero = iuiLocate(shape({ duration: 0, repeat: Infinity }), 5);
  assert.ok(Object.values(zero).every((v) => v === false || v === 0));
  assert.equal(iuiLocate(shape({ repeat: Infinity }), 5_000_250).local, 250);
});
