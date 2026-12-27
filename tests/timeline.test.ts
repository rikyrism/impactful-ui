import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError, IuiRandom, IuiScheduler, IuiScope, iuiManualSource } from "../src/core/index.ts";
import {
  type IuiTimelineOptions,
  IuiTimeline,
  iuiAnimate,
  iuiRegisterAdapter,
  iuiStagger,
} from "../src/timeline/index.ts";

const near = (actual: unknown, expected: number, tolerance = 1e-4) =>
  assert.ok(Math.abs(Number(actual) - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

const flat = { duration: 1000, ease: "linear" };
const setup = (options: IuiTimelineOptions = {}) => {
  const loop = new IuiScheduler({ source: iuiManualSource(), maxDelta: Infinity });
  return { loop, tl: new IuiTimeline({ scheduler: loop, defaults: flat, ...options }) };
};
const box = (x = 0) => ({ x, y: 0 });

test("positions follow anchors, offsets and labels", () => {
  const { tl } = setup({ defaults: { duration: 10, ease: "linear" } });
  const o = box();
  tl.to(o, { x: 1 }, { at: 20 });
  assert.equal(tl.duration, 30);
  tl.to(o, { x: 1 }, { at: "with+5" });
  assert.equal(tl.duration, 35);
  tl.to(o, { x: 1 }, { at: "after+5" });
  assert.equal(tl.duration, 50);
  tl.label("mid", 7).to(o, { x: 1 }, { at: "mid + 1" }).to(o, { x: 1 }, { at: "after" });
  assert.equal(tl.duration, 50);
  tl.to(o, { x: 1 }, { at: "end-10" });
  assert.equal(tl.duration, 50);
  assert.throws(() => tl.to(o, { x: 1 }, { at: "nowhere" }), IuiError);
  assert.throws(() => tl.label("end"), IuiError);
  assert.throws(() => tl.to(o, { x: NaN }), IuiError);
  assert.throws(() => tl.to(o, { x: 1 }, { duration: -5 }), IuiError);
});

test("a later tween takes over when it starts, not when it was added", () => {
  const { tl } = setup();
  const o = box();
  tl.to(o, { x: 100, y: 100 }, { at: 0 });
  tl.to(o, { x: 200 }, { at: 500, delay: 300, duration: 500 });
  tl.to(o, { y: 200 }, { at: 500, duration: 500 });
  for (const [time, x, y] of [
    [400, 40, 40],
    [600, 60, 80],
    [650, 65, 95],
    [800, 80, 140],
    [1050, 140, 200],
    [1300, 200, 200],
    [0, 0, 0],
  ] as const) {
    tl.seek(time);
    near(o.x, x);
    near(o.y, y);
  }
});

test("open values are sampled through loops, keyframes and instant changes", () => {
  const { tl } = setup();
  const o = box();
  const looped = new IuiTimeline({ repeat: 2, defaults: { duration: 100, ease: "linear" } });
  looped.to(o, { x: 100 }).to(o, { x: 0 });
  tl.add(looped, 0).to(o, { x: 200 }, { at: 450, duration: 100 });
  for (const [time, x] of [
    [449, 49],
    [450, 50],
    [500, 125],
    [150, 50],
    [250, 50],
  ] as const) {
    tl.seek(time);
    near(o.x, x);
  }
  const cut = setup().tl;
  const p = box();
  cut.set(p, { x: 55 }, 110).to(p, { x: 17 }, { at: 110, duration: 34 });
  cut.seek(109);
  assert.equal(p.x, 0);
  cut.seek(110);
  assert.equal(p.x, 55);
  cut.seek(127);
  near(p.x, 36);
});

test("any order of seeks gives the same picture as playing through", () => {
  const build = () => {
    const { tl, loop } = setup({ repeat: 2, alternate: true, gap: 70 });
    const items = [box(), box(3), box(-9)];
    const inner = new IuiTimeline({ repeat: 1, rate: 2, defaults: { duration: 130, ease: "back-out" } });
    inner.to(items, { x: [5, 40, "+=10"], y: 8 }, { delay: iuiStagger(17) }).set(items[1], { y: "*=2" });
    tl.to(items, { x: 100 }, { delay: iuiStagger(30), duration: 300, ease: "elastic-out" });
    tl.add(inner, 140).from(items[0], { y: 60 }, { at: 200, duration: 90 });
    tl.to(items[2], { x: [{ to: 1, duration: 40 }, { to: 9, delay: 20 }] }, { at: 350, duration: 200 });
    return { tl, loop, items };
  };
  const reference = build();
  const picture = new Map<number, string>();
  const total = reference.tl.totalDuration;
  for (let t = 0; t <= total; t += 7) {
    reference.tl.seek(t);
    picture.set(t, JSON.stringify(reference.items));
  }
  const jumping = build();
  const random = new IuiRandom(5);
  for (const t of random.shuffle([...picture.keys()])) {
    jumping.tl.seek(t);
    assert.equal(JSON.stringify(jumping.items), picture.get(t), `at ${t}`);
  }
  const played = build();
  played.tl.play();
  for (let t = 7; t <= total; t += 7) {
    played.loop.step(7);
    assert.equal(JSON.stringify(played.items), picture.get(t), `played to ${t}`);
  }
});

const recorder = (options: IuiTimelineOptions) => {
  const { tl, loop } = setup(options);
  const log: string[] = [];
  const take = () => log.splice(0).join(" ");
  tl.wait(1000, 0);
  for (const at of [0, 500, 1000]) tl.call(() => log.push(`c${at}`), at);
  return { tl, loop, log, take };
};

test("calls run once per crossing, both ways", () => {
  const { tl, take } = recorder({});
  tl.seek(0);
  assert.equal(take(), "");
  tl.seek(1);
  assert.equal(take(), "c0");
  tl.seek(1000);
  assert.equal(take(), "c500 c1000");
  tl.seek(1000);
  tl.seek(4000);
  assert.equal(take(), "");
  tl.seek(200);
  assert.equal(take(), "c1000 c500");
  tl.seek(0);
  assert.equal(take(), "c0");
  tl.seek(700);
  assert.equal(take(), "c0 c500");
  tl.seek(0, { silent: true });
  assert.equal(take(), "");
  tl.seek(600);
  assert.equal(take(), "c0 c500");
});

test("calls across loops and turns match for any step size", () => {
  const loops = recorder({ repeat: 2 });
  loops.tl.seek(2600);
  assert.equal(loops.take(), "c0 c500 c1000 c0 c500");
  const twice = recorder({ repeat: 1 });
  twice.tl.seek(2000);
  twice.take();
  twice.tl.seek(0);
  assert.equal(twice.take(), "c1000 c500 c0 c1000 c500 c0");
  const turning = recorder({ repeat: 2, alternate: true });
  turning.tl.seek(1200);
  assert.equal(turning.take(), "c0 c500 c1000");
  turning.tl.seek(2300);
  assert.equal(turning.take(), "c500 c0");
  turning.tl.seek(1700);
  assert.equal(turning.take(), "c0");
  turning.tl.seek(700);
  assert.equal(turning.take(), "c500 c1000");
  const expected: Record<string, string> = {
    "false,false": "c0 c500 c1000 c0 c500 c1000",
    "false,true": "c1000 c500 c0 c1000 c500 c0",
    "true,false": "c0 c500 c1000 c500 c0",
    "true,true": "c1000 c500 c0 c500 c1000",
  };
  for (const alternate of [false, true]) {
    for (const reversed of [false, true]) {
      for (const step of [16, 250, 333, 1000]) {
        const run = recorder({ repeat: 1, alternate, reversed });
        for (let t = 0; t < 2000 + step; t += step) run.tl.seek(t);
        assert.equal(run.take(), expected[`${alternate},${reversed}`], `${alternate} ${reversed} step ${step}`);
      }
    }
  }
});

test("nested calls fire once at shared edges and in time order", () => {
  for (const step of [10, 50, 75, 400]) {
    const { tl } = setup({ repeat: 1, alternate: true });
    const log: string[] = [];
    const inner = new IuiTimeline();
    inner.call(() => log.push("in0"), 0).wait(100, 0).call(() => log.push("in100"), 100);
    inner.on("start", () => log.push("start")).valueOf();
    inner.on("complete", () => log.push("done"));
    tl.call(() => log.push("a"), 100).add(inner, 100).call(() => log.push("b"), 150);
    for (let t = 0; t <= 400 + step; t += step) tl.seek(t);
    assert.equal(log.join(" "), "a start in0 b in100 done b in0 a", `step ${step}`);
  }
});

test("events arrive in order and callbacks see the finished frame", () => {
  const { tl, loop } = setup({ repeat: 1 });
  const o = box();
  const log: string[] = [];
  tl.to(o, { x: 100 }).call(() => log.push(`call ${o.x}`), 500);
  for (const type of ["start", "update", "repeat", "complete"] as const) tl.on(type, () => log.push(type));
  tl.play();
  for (let i = 0; i < 6; i++) loop.step(500);
  assert.deepEqual(log, ["start", "update", "call 50", "update", "repeat", "update", "call 50", "update", "complete"]);
  assert.ok(loop.isIdle);
});

test("a callback can seek, stop or throw without corrupting playback", () => {
  const { tl, loop } = setup();
  const o = box();
  const log: number[] = [];
  let bounced = false;
  tl.to(o, { x: 100 });
  tl.call(() => {
    if (bounced) return;
    bounced = true;
    tl.seek(100);
  }, 500);
  tl.call(() => log.push(o.x), 600);
  tl.play();
  loop.step(700);
  near(o.x, 10);
  assert.deepEqual(log, []);
  loop.step(700);
  near(o.x, 80);
  assert.equal(log.length, 1);
});

test("playback controls keep the position", async () => {
  const { tl, loop } = setup();
  const o = box();
  tl.to(o, { x: 100 }).play();
  loop.step(300);
  tl.pause();
  loop.step(500);
  near(o.x, 30);
  tl.play();
  loop.step(100);
  near(o.x, 40);
  tl.rate = 2;
  loop.step(100);
  near(o.x, 60);
  tl.toggle();
  loop.step(100);
  near(o.x, 40);
  let rewound = 0;
  tl.on("rewind", () => rewound++);
  const ended = tl.finished;
  loop.step(1000);
  assert.equal(o.x, 0);
  assert.equal(rewound, 1);
  assert.equal(await ended, false);
  tl.play();
  const done = tl.finished;
  loop.step(5000);
  assert.equal(await done, true);
  assert.equal(await tl.finished, true);
  tl.play();
  assert.equal(tl.isPlaying, false);
  tl.restart();
  assert.equal(o.x, 0);
  assert.ok(tl.isPlaying);
  tl.stop();
  assert.ok(loop.isIdle);
});

test("pause points hold the exact position in both directions", () => {
  const { tl, loop } = setup();
  const o = box();
  tl.to(o, { x: 100 }).pauseAt(400);
  tl.play();
  loop.step(650);
  assert.equal(tl.time, 400);
  assert.equal(tl.isPlaying, false);
  tl.play();
  loop.step(300);
  near(o.x, 70);
  tl.reverse();
  loop.step(500);
  assert.equal(tl.time, 400);
  tl.reverse();
  loop.step(500);
  assert.equal(o.x, 0);
});

test("delay, endless loops and empty timelines behave", async () => {
  const { tl, loop } = setup({ delay: 200, repeat: Infinity });
  const o = box();
  tl.to(o, { x: 100 }).play();
  loop.step(150);
  assert.equal(o.x, 0);
  loop.step(100);
  near(o.x, 5);
  loop.step(1_000_000);
  near(o.x, 5);
  assert.equal(tl.playhead.iteration, 1000);
  assert.equal(tl.totalDuration, Infinity);
  tl.finish();
  const empty = setup({ repeat: Infinity });
  let calls = 0;
  empty.tl.call(() => calls++).play();
  empty.loop.step(16);
  assert.equal(calls, 1);
  assert.ok(empty.loop.isIdle);
  const outer = setup().tl.add(new IuiTimeline({ repeat: Infinity }).wait(10));
  assert.throws(() => outer.wait(5), IuiError);
});

test("newer timelines win a property and older ones keep the rest", () => {
  const loop = new IuiScheduler({ source: iuiManualSource(), maxDelta: Infinity });
  const o = box();
  const older = iuiAnimate(o, { x: 100, y: 100 }, { ...flat, scheduler: loop });
  loop.step(100);
  const newer = iuiAnimate(o, { x: 0 }, { ...flat, delay: 200, scheduler: loop });
  loop.step(100);
  near(o.x, 20);
  loop.step(100);
  loop.step(500);
  near(o.x, 15);
  near(o.y, 80);
  older.revert();
  assert.equal(o.y, 0);
  newer.revert();
  assert.equal(o.x, 0);
});

test("from values show before playing and revert restores missing properties", () => {
  const { tl, loop } = setup();
  const o: Record<string, unknown> = { x: 7 };
  tl.from(o, { x: 50 }).to(o, { fresh: "20px" }, { at: 0 });
  loop.step(16);
  assert.equal(o.x, 50);
  tl.seek(500);
  near(o.x, 28.5);
  assert.equal(o.fresh, "10px");
  tl.revert();
  tl.revert();
  assert.deepEqual(o, { x: 7 });
  assert.ok(!("fresh" in o));
});

test("values keep units, accept relative input and pass through lists", () => {
  const { tl } = setup();
  const o = { w: "10px", n: 10, c: "#000000", list: 0 };
  tl.to(o, { w: 30, n: "+=5", c: "#ffffff", list: [0, 10, 0] });
  tl.to(o, { n: "*=2" });
  tl.seek(500);
  assert.equal(o.w, "20px");
  assert.equal(o.n, 12.5);
  assert.equal(o.list, 10);
  tl.seek(1000);
  assert.equal(o.w, "30px");
  assert.equal(o.c, "#ffffff");
  tl.seek(2000);
  assert.equal(o.n, 30);
});

test("editing rebuilds without losing the original state", () => {
  const { tl } = setup();
  const [a, b] = [box(), box()];
  tl.to([a, b, a, null], { x: 100, y: 10 });
  tl.seek(500);
  tl.remove(a, "x").to(b, { x: 0 }, { at: 0, duration: 100 });
  tl.seek(1000);
  assert.deepEqual([a.x, a.y, b.x], [50, 10, 0]);
  tl.revert();
  assert.deepEqual([a, b], [box(), box()]);
});

test("nesting rejects cycles and direct control of children", () => {
  const parent = new IuiTimeline();
  const child = new IuiTimeline();
  parent.add(child);
  assert.throws(() => child.add(parent), IuiError);
  assert.throws(() => parent.add(child), IuiError);
  assert.throws(() => child.play(), IuiError);
  child.wait(40);
  assert.equal(parent.duration, 40);
});

test("custom adapters and scopes plug in", () => {
  class Knob {
    level = 1;
  }
  const off = iuiRegisterAdapter<Knob>({
    accepts: (t): t is Knob => t instanceof Knob,
    capture: (knob) => ({ value: knob.level, restore: () => (knob.level = 1) }),
    write: (knob, _key, value) => (knob.level = Number(value) * 10),
  });
  const { tl, loop } = setup();
  const knob = new Knob();
  tl.to(knob, { level: 3 }).seek(500);
  assert.equal(knob.level, 20);
  off();
  const scope = new IuiScope();
  scope.run(() => iuiAnimate(box(), { x: 1 }, { scheduler: loop }));
  scope.dispose();
  assert.ok(loop.isIdle);
});

test("many targets build quickly", () => {
  const { tl } = setup();
  const crowd = Array.from({ length: 5000 }, () => box());
  const begun = performance.now();
  tl.to(crowd, { x: 100, y: 50 }, { delay: iuiStagger(1) }).to(crowd, { x: 0 });
  tl.seek(3000);
  assert.ok(performance.now() - begun < 1000);
});
