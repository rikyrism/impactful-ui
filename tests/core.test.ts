import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IuiEmitter,
  IuiError,
  IuiRandom,
  IuiScheduler,
  IuiScope,
  iuiApproach,
  iuiBatch,
  iuiCanMix,
  iuiClamp,
  iuiComputed,
  iuiEffect,
  iuiFormatColor,
  iuiFromOklch,
  iuiManualSource,
  iuiMix,
  iuiMixColor,
  iuiOverlayColor,
  iuiOwn,
  iuiParseColor,
  iuiRemap,
  iuiRound,
  iuiShortestTurn,
  iuiSignal,
  iuiSnap,
  iuiToOklch,
  iuiTryParseColor,
  iuiWrap,
} from "../src/core/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

const bytes = (css: string) => {
  const c = iuiParseColor(css);
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), iuiRound(c.a, 3)];
};

test("wrap, clamp, snap and turns handle negatives and odd ranges", () => {
  assert.equal(iuiWrap(-1, 0, 360), 359);
  assert.equal(iuiWrap(360, 0, 360), 0);
  assert.equal(iuiWrap(5, 3, 3), 3);
  assert.equal(iuiClamp(5, 10, 0), 5);
  assert.equal(iuiSnap(0.29, 0.1), 0.3);
  assert.equal(iuiSnap(7, [0, 5, 10]), 5);
  assert.equal(iuiShortestTurn(350, 10), 20);
  assert.equal(iuiShortestTurn(10, 350), -20);
  assert.ok(Object.is(iuiRound(-0.0001, 2), 0));
  assert.equal(iuiRound(1.005, 2), 1.01);
});

test("approach covers the same distance at any frame rate", () => {
  const once = iuiApproach(0, 100, 50, 32);
  const twice = iuiApproach(iuiApproach(0, 100, 50, 16), 100, 50, 16);
  near(once, twice, 1e-9);
  near(iuiApproach(0, 100, 50, 50), 50);
  assert.equal(iuiApproach(3, 9, 0, 16), 9);
});

test("remap supports descending input, jumps and extrapolation", () => {
  const down = iuiRemap([100, 0], [0, 1]);
  assert.equal(down(25), 0.75);
  assert.equal(down(200), 0);
  const jump = iuiRemap([0, 0, 10], [5, 1, 2]);
  assert.equal(jump(-1), 5);
  assert.equal(jump(0), 1);
  assert.equal(iuiRemap([0, 1], [0, 10], { clamp: false })(2), 20);
  assert.equal(iuiRemap([4], [7])(99), 7);
  assert.throws(() => iuiRemap([0, 2, 1], [0, 1, 2]), IuiError);
});

test("random streams repeat, reset and stay uniform", () => {
  const a = new IuiRandom("scene");
  const first = [a.next(), a.next(), a.next()];
  a.reset();
  assert.deepEqual([a.next(), a.next(), a.next()], first);
  const b = new IuiRandom(7);
  let sum = 0;
  for (let i = 0; i < 20000; i++) {
    const v = b.next();
    assert.ok(v >= 0 && v < 1);
    sum += v;
  }
  near(sum / 20000, 0.5, 0.01);
  const seen = new Set(Array.from({ length: 200 }, () => b.int(1, 3)));
  assert.deepEqual([...seen].sort(), [1, 2, 3]);
  const source = [1, 2, 3, 4, 5];
  assert.deepEqual([...b.shuffle(source)].sort(), source);
  assert.notEqual(b.fork("x").next(), b.fork("y").next());
});

test("emitter tolerates listeners that remove each other", () => {
  const bus = new IuiEmitter<{ ping: number }>();
  const log: string[] = [];
  const stopB = () => offB();
  bus.on("ping", (n) => {
    log.push(`a${n}`);
    stopB();
  });
  const offB = bus.on("ping", (n) => log.push(`b${n}`));
  bus.once("ping", (n) => log.push(`c${n}`));
  bus.emit("ping", 1);
  bus.emit("ping", 2);
  assert.deepEqual(log, ["a1", "c1", "a2"]);
  assert.equal(bus.count("ping"), 1);
});

test("scheduler runs phases in order and defers work queued in the same phase", () => {
  const loop = new IuiScheduler({ source: iuiManualSource() });
  const log: string[] = [];
  loop.once("render", () => log.push("render"));
  loop.once("update", () => {
    log.push("update");
    loop.once("update", () => log.push("next update"));
    loop.once("derive", () => log.push("derive"));
  });
  loop.once("measure", () => log.push("measure"));
  loop.step(16);
  assert.deepEqual(log, ["measure", "update", "derive", "render"]);
  loop.step(16);
  assert.equal(log.at(-1), "next update");
  assert.ok(loop.isIdle);
});

test("scheduler survives errors, cancels mid-frame and clears while running", () => {
  const errors: unknown[] = [];
  const loop = new IuiScheduler({ source: iuiManualSource(), onError: (e) => errors.push(e) });
  const log: string[] = [];
  loop.every("update", () => {
    throw new Error("boom");
  });
  const stopSelf = loop.every("update", () => {
    log.push("self");
    stopSelf();
    stopNext();
  });
  const stopNext = loop.every("update", () => log.push("never"));
  loop.step(10);
  loop.step(10);
  assert.deepEqual(log, ["self"]);
  assert.equal(errors.length, 2);
  loop.once("update", () => loop.clear());
  loop.once("update", () => log.push("cleared"));
  loop.step(10);
  assert.ok(!log.includes("cleared"));
  assert.ok(loop.isIdle);
  assert.throws(() => loop.step(-1), IuiError);
});

test("scheduler sleeps when idle and limits the step after a stall", () => {
  const source = iuiManualSource();
  const loop = new IuiScheduler({ source, maxDelta: 50 });
  assert.equal(source.pending, false);
  const deltas: number[] = [];
  const stop = loop.every("update", (f) => deltas.push(iuiRound(f.delta, 2)));
  source.advance(500);
  source.advance(10);
  source.advance(5000);
  assert.deepEqual(deltas, [16.67, 10, 50]);
  stop();
  assert.equal(source.pending, false);
  source.advance(9000);
  loop.every("update", (f) => deltas.push(iuiRound(f.delta, 2)));
  source.advance(9000);
  assert.equal(deltas.at(-1), 16.67);
});

test("computed values are lazy, cached and recompute once for a diamond", () => {
  const base = iuiSignal(1);
  let runs = 0;
  const left = iuiComputed(() => base.get() + 1);
  const right = iuiComputed(() => base.get() * 10);
  const joined = iuiComputed(() => {
    runs++;
    return left.get() + right.get();
  });
  assert.equal(runs, 0);
  assert.equal(joined.get(), 12);
  assert.equal(joined.get(), 12);
  assert.equal(runs, 1);
  const seen: number[] = [];
  const stop = iuiEffect(() => {
    seen.push(joined.get());
  });
  base.set(2);
  assert.deepEqual(seen, [12, 23]);
  assert.equal(runs, 2);
  iuiBatch(() => {
    base.set(3);
    base.set(4);
  });
  assert.deepEqual(seen, [12, 23, 45]);
  stop();
  base.set(5);
  assert.equal(seen.length, 3);
});

test("signals stop at unchanged results, follow branches and detect cycles", () => {
  const n = iuiSignal(1);
  const parity = iuiComputed(() => n.get() % 2);
  let runs = 0;
  const stop = iuiEffect(() => {
    parity.get();
    runs++;
  });
  n.set(3);
  assert.equal(runs, 1);
  n.set(4);
  assert.equal(runs, 2);
  stop();
  const pick = iuiSignal(true);
  const a = iuiSignal("a");
  const b = iuiSignal("b");
  let computes = 0;
  const chosen = iuiComputed(() => (computes++, pick.get() ? a.get() : b.get()));
  chosen.get();
  b.set("B");
  chosen.get();
  assert.equal(computes, 1);
  pick.set(false);
  assert.equal(chosen.get(), "B");
  const loop: { get(): number } = iuiComputed((): number => loop.get() + 1);
  assert.throws(() => loop.get(), (e: IuiError) => e.code === "cycle");
});

test("a throwing computed value recovers on the next read", () => {
  const n = iuiSignal(0);
  const risky = iuiComputed(() => {
    if (n.get() === 0) throw new Error("no");
    return 1 / n.get();
  });
  assert.throws(() => risky.get());
  n.set(4);
  assert.equal(risky.get(), 0.25);
});

test("scopes clean up in reverse, include children and accept late work", () => {
  const log: string[] = [];
  const scope = new IuiScope();
  scope.run(() => {
    iuiOwn(() => log.push("first"));
    new IuiScope().own(() => log.push("child"));
    iuiOwn(() => log.push("last"));
  });
  const late = scope.bind(() => iuiOwn(() => log.push("late")));
  late();
  scope.dispose();
  scope.dispose();
  assert.deepEqual(log, ["late", "last", "child", "first"]);
  assert.equal(late(), undefined);
  scope.own(() => log.push("immediate"));
  assert.equal(log.at(-1), "immediate");
});

test("colours parse across CSS syntaxes", () => {
  assert.deepEqual(bytes("#FF4B4B33"), [255, 75, 75, 0.2]);
  assert.deepEqual(bytes("#abc"), [170, 187, 204, 1]);
  assert.deepEqual(bytes("rgb(255 168 40 / 20%)"), [255, 168, 40, 0.2]);
  assert.deepEqual(bytes("rgba(100%,0%,0%,.5)"), [255, 0, 0, 0.5]);
  assert.deepEqual(bytes("hsl(44,100%,59%)"), [255, 199, 46, 1]);
  assert.deepEqual(bytes("hsl(0.5turn 100% 50%)"), [0, 255, 255, 1]);
  assert.deepEqual(bytes("hwb(0 50% 50%)"), [128, 128, 128, 1]);
  assert.deepEqual(bytes("oklch(.628 .2577 29.23 / 50%)"), [255, 0, 0, 0.5]);
  assert.deepEqual(bytes("oklch(.5 none none)"), [99, 99, 99, 1]);
  assert.deepEqual(bytes("color(srgb-linear .3 .3 .3)"), [149, 149, 149, 1]);
  assert.deepEqual(bytes("lab(100% 0 0)"), [255, 255, 255, 1]);
  assert.deepEqual(bytes("rebeccapurple"), [102, 51, 153, 1]);
  assert.deepEqual(bytes("color-mix(in srgb, red, blue)"), [128, 0, 128, 1]);
  assert.deepEqual(bytes("color-mix(in srgb, white 25%, black)"), [64, 64, 64, 1]);
  for (const bad of ["", "#12345", "rgb(1,2)", "var(--x)", "constructor", "currentColor", "rgb(a b c)"]) {
    assert.equal(iuiTryParseColor(bad), null, bad);
  }
});

test("oklch round-trips and keeps hue when out of gamut", () => {
  for (const css of ["#ff0000", "#00ff00", "#0000ff", "#7a5cff", "#808080", "#ffffff", "#000000"]) {
    assert.equal(iuiFormatColor(iuiFromOklch(iuiToOklch(iuiParseColor(css)))), css);
  }
  const vivid = iuiToOklch(iuiFromOklch([0.7, 0.4, 150]));
  near(vivid[0], 0.7, 0.01);
  near(vivid[2], 150, 2);
});

test("colour blends fade to transparent without darkening", () => {
  const half = iuiMixColor(iuiParseColor("red"), iuiParseColor("transparent"), 0.5);
  assert.deepEqual([Math.round(half.r * 255), Math.round(half.g * 255), half.a], [255, 0, 0.5]);
  assert.equal(iuiFormatColor(iuiMixColor(iuiParseColor("#000"), iuiParseColor("#fff"), 0.5, "srgb")), "#808080");
  const hue = iuiToOklch(iuiMixColor(iuiParseColor("hsl(350 90% 50%)"), iuiParseColor("hsl(20 90% 50%)"), 0.5, "oklch"))[2];
  assert.ok(hue < 60 || hue > 330, `hue ${hue} took the long way`);
  assert.equal(iuiFormatColor(iuiOverlayColor(iuiParseColor("rgb(0 0 0 / .5)"), iuiParseColor("white"))), "#808080");
});

test("mix handles units, functions, colours and lists", () => {
  assert.equal(iuiMix("0px", "10px")(0.5), "5px");
  assert.equal(iuiMix("0", "50%")(0.5), "25%");
  assert.equal(iuiMix("10px", "0")(0.5), "5px");
  assert.equal(iuiMix("10px", "0%")(0.5), "5px");
  assert.equal(iuiMix("100px", "50%")(0.5), "calc(50px + 25%)");
  assert.equal(iuiMix("translate3d(0px, 0px, 0) scale(1)", "translate3d(10px, -4px, 0) scale(2)")(0.5), "translate3d(5px, -2px, 0) scale(1.5)");
  assert.equal(iuiMix("0 2px 4px #000", "0 4px 8px #fff", { colorSpace: "srgb" })(0.5), "0 3px 6px #808080");
  assert.deepEqual(iuiMix([0, "1px"], [10, "3px"])(0.5), [5, "2px"]);
  assert.deepEqual(iuiMix({ x: 0, y: 5 }, { x: 0, y: 10 })(0.5), { x: 0, y: 7.5 });
  assert.equal(iuiMix(0, 100)(1.2), 120);
  assert.equal(iuiMix("M10-5L.5.5", "M20-15L1.5 1.5")(0), "M10-5L.5.5");
});

test("mix returns authored ends and switches when shapes differ", () => {
  const blend = iuiMix("1.123456789px", "RED");
  assert.equal(blend(0), "1.123456789px");
  assert.equal(blend(0.49), "1.123456789px");
  assert.equal(blend(1), "RED");
  assert.equal(iuiMix("none", "block")(0.6), "block");
  assert.ok(!iuiCanMix("scale(1)", "rotate(1deg)"));
  assert.ok(iuiCanMix("1px", "2em"));
  assert.ok(!/e-/.test(iuiMix("0px", "0.000001px")(0.5)));
});
