import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiEmitter, IuiScheduler, IuiScope, iuiBatch, iuiComputed, iuiEffect, iuiManualSource, iuiRemap, iuiSignal } from "../src/core/index.ts";
import { IuiMover } from "../src/physics/index.ts";
import { IuiScrubber, IuiTimeline, type IuiTimelineOptions, iuiInspectTimeline } from "../src/timeline/index.ts";

/** Cases that once went wrong. Each one stays here so that it cannot come back unnoticed. */

const clock = () => {
  const loop = new IuiScheduler({ source: iuiManualSource(), maxDelta: Infinity });
  const go = (ms: number, step = 10) => {
    for (let t = 0; t < ms; t += step) loop.step(step);
  };
  const make = (options: IuiTimelineOptions = {}) => new IuiTimeline({ scheduler: loop, defaults: { duration: 100, ease: "linear" }, ...options });
  return { loop, go, make };
};
/** What a promise holds by now, or "waiting". */
const now = async (promise: Promise<unknown>) => {
  await Promise.resolve();
  return Promise.race([promise, Promise.resolve("waiting")]);
};
/** Collects reported errors while `body` runs. */
const quietly = (body: () => void): unknown[] => {
  const errors: unknown[] = [];
  const host = globalThis as { reportError?: (error: unknown) => void };
  const before = host.reportError;
  host.reportError = (error) => errors.push(error);
  try {
    body();
  } finally {
    host.reportError = before!;
  }
  return errors;
};

test("finished settles whatever happens on the way", async () => {
  const cases: Record<string, (t: IuiTimeline, go: (ms: number) => void) => void> = {
    paused: (t, go) => (t.play(), go(50), t.pause(), t.play()),
    restarted: (t, go) => (t.play(), go(50), t.restart()),
    "asked before playing": (t) => t.play(),
  };
  for (const [name, act] of Object.entries(cases)) {
    const { go, make } = clock();
    const t = make().to({ x: 0 }, { x: 1 });
    const done = t.finished;
    act(t, go);
    assert.equal(await now(done), "waiting", name);
    go(200);
    assert.equal(await now(done), true, name);
  }
  const { go, make } = clock();
  const t = make().to({ x: 0 }, { x: 1 }).play();
  const turned = t.finished;
  t.reverse();
  assert.equal(await now(turned), false);
  t.play();
  go(200);
  assert.equal(await now(t.finished), true);
  t.seek(20);
  assert.equal(await now(t.finished), "waiting");
});

test("listeners may turn a timeline around", async () => {
  const { go, make } = clock();
  const t = make().to({ x: 0 }, { x: 1 });
  const log: string[] = [];
  t.on("complete", () => (log.push("complete"), t.reverse()));
  t.on("rewind", () => (log.push("rewind"), t.play()));
  const first = t.play().finished;
  go(100);
  assert.deepEqual(log, ["complete"]);
  assert.equal(await now(first), true);
  go(300);
  assert.deepEqual(log, ["complete", "rewind", "complete", "rewind"]);
});

test("a nested timeline shows nothing of itself before it starts", () => {
  const { make } = clock();
  const a = { x: 1 };
  const t = make().wait(50).add(make().set(a, { x: 8 }).wait(20));
  for (const [time, x] of [[5, 1], [60, 8], [5, 1], [0, 1]] as const) {
    t.seek(time);
    assert.equal(a.x, x, `at ${time}`);
  }
  const b = { x: 1 };
  const r = make().wait(50).add(make({ reversed: true }).to(b, { x: 100 }));
  r.seek(140).seek(10);
  assert.equal(b.x, 1);
});

test("endless loops can be finished", () => {
  const { make } = clock();
  const a = { x: 0 };
  const own = make({ repeat: Infinity }).to(a, { x: 100 });
  own.finish();
  assert.equal(a.x, 100);
  own.progress = 0.5;
  assert.equal(a.x, 50);
  own.progress = 1;
  assert.equal(a.x, 100);
  const b = { x: 0, y: 0 };
  const outer = make().to(b, { y: 5 }).add(make({ repeat: Infinity }).to(b, { x: 10 }), 0);
  outer.finish();
  assert.ok(Math.abs(b.x - 10) < 1e-3 && Math.abs(b.y - 5) < 1e-3, JSON.stringify(b));
});

test("nesting takes back what a timeline has shown before", () => {
  const { loop, make } = clock();
  const a = { x: 0 };
  const inner = make().from(a, { x: 9 });
  loop.step(10);
  assert.equal(a.x, 9);
  const outer = make().add(inner);
  outer.seek(100);
  assert.equal(a.x, 0);
  outer.revert();
  assert.equal(a.x, 0);
});

test("starting values show before the first play, nested or added late", () => {
  const { loop, make } = clock();
  const [a, b] = [{ x: 0 }, { x: 0 }];
  make().add(make().from(a, { x: 9 }));
  const t = make().from({ x: 0 }, { x: 1 });
  t.seek(0);
  t.from(b, { x: 7 }, { at: 0 });
  loop.step(10);
  assert.deepEqual([a.x, b.x], [9, 7]);
});

test("a pause inside a nested timeline stops the outer one", () => {
  const { go, make } = clock();
  const inner = make({ rate: 2 }).to({ x: 0 }, { x: 1 }).pauseAt(60);
  const t = make().wait(20).add(inner).play();
  go(200);
  assert.deepEqual([t.time, t.isPlaying], [50, false]);
  t.play();
  go(200);
  assert.equal(t.time, 70);
});

test("labels, late growth, rates and progress agree with the clock", () => {
  const { go, make } = clock();
  const a = { x: 0 };
  make({ reversed: true }).to(a, { x: 300 }, { duration: 300 }).label("here", 100).seekLabel("here");
  assert.equal(Math.round(a.x), 100);
  const inner = make();
  const t = make().add(inner);
  inner.to({ x: 0 }, { x: 1 }, { duration: 1000 });
  t.to({ x: 0 }, { x: 1 }, { at: "after" });
  assert.equal(t.duration, 1100);
  t.seek(900);
  inner.rate = 2;
  assert.ok(t.progress <= 1);
  const delayed = make({ delay: 100, rate: 2 }).to({ x: 0 }, { x: 1 });
  const alone = make({ delay: 100, rate: 2 }).to({ x: 0 }, { x: 1 }).play();
  assert.equal(make().add(delayed).duration, 100);
  go(100);
  assert.equal(alone.isPlaying, false);
});

test("inspecting disturbs nothing", () => {
  const { go, make } = clock();
  const a = { x: 0 };
  const t = make().to(a, { x: 1000 }, { duration: 1000 });
  let pauses = 0;
  t.on("pause", () => pauses++);
  t.seek(500).reverse();
  go(100);
  iuiInspectTimeline(t);
  assert.deepEqual([a.x, t.isPlaying, pauses], [400, true, 0]);
  go(100);
  assert.equal(a.x, 300);
  const b = { x: 0 };
  const fresh = make().to(b, { x: 100 });
  iuiInspectTimeline(fresh);
  assert.equal(b.x, 0);
  b.x = 50;
  fresh.seek(50);
  assert.equal(b.x, 75);
});

test("a scrubber goes on from where its subject was put", () => {
  const { loop, make } = clock();
  const t = make().to({ x: 0 }, { x: 1 });
  const scrubber = new IuiScrubber(t, { scheduler: loop, halfLife: 0 });
  scrubber.to(0.5, { jump: true });
  t.seek(0);
  scrubber.to(0.5, { jump: true });
  assert.equal(t.progress, 0.5);
});

test("a failing computed value recovers and harms nobody else", () => {
  const n = iuiSignal(1);
  const inverse = iuiComputed(() => {
    if (n.get() === 0) throw new Error("zero");
    return 1 / n.get();
  });
  const [seen, other]: number[][] = [[], []];
  iuiEffect(() => void seen!.push(inverse.get()));
  iuiEffect(() => void other!.push(n.get()));
  assert.equal(quietly(() => n.set(0)).length, 1);
  assert.throws(() => inverse.get(), /zero/);
  n.set(2);
  n.set(4);
  assert.deepEqual([seen, other], [[1, 0.5, 0.25], [1, 0, 2, 4]]);
  const late: number[] = [];
  quietly(() => {
    n.set(0);
    iuiEffect(() => void late.push(inverse.get()));
  });
  n.set(5);
  assert.deepEqual(late, [0.2]);
});

test("effects clean up exactly once, however they end", () => {
  const s = iuiSignal(0);
  let open = 0;
  const self = iuiEffect(() => {
    if (s.get() === 0) s.set(1);
    open++;
    return () => void open--;
  });
  assert.equal(open, 1);
  self();
  assert.equal(open, 0);
  let stop = () => {};
  const go = iuiSignal(false);
  stop = iuiEffect(() => {
    if (!go.get()) return;
    open++;
    stop();
    return () => void open--;
  });
  go.set(true);
  assert.equal(open, 0);
  const runs: number[] = [];
  const errors = quietly(() => {
    const t = iuiSignal(0);
    iuiEffect(() => {
      t.get();
      return () => {
        throw new Error("cleanup");
      };
    });
    iuiEffect(() => void runs.push(t.get()));
    t.set(1);
  });
  assert.deepEqual([runs, errors.length], [[0, 1], 1]);
});

test("effects end with their scope", () => {
  const s = iuiSignal(0);
  let runs = 0;
  const scope = new IuiScope();
  scope.run(() => iuiEffect(() => void (s.get(), runs++)));
  scope.dispose();
  s.set(1);
  assert.equal(runs, 1);
});

test("effects behind several computed values keep working through batches", () => {
  const [a, b] = [iuiSignal(1), iuiSignal(2)];
  const seen: number[] = [];
  const stop = (() => {
    const sum = iuiComputed(() => a.get() + b.get());
    const twice = iuiComputed(() => sum.get() * 2);
    return iuiEffect(() => void seen.push(twice.get()));
  })();
  iuiBatch(() => (a.set(2), b.set(3)));
  b.set(4);
  stop();
  b.set(5);
  assert.deepEqual(seen, [6, 10, 12]);
});

test("events can be cleared midway and heard twice by one function", () => {
  const hub = new IuiEmitter<{ go: number }>();
  const heard: string[] = [];
  hub.on("go", () => (heard.push("first"), hub.clear()));
  hub.on("go", () => heard.push("second"));
  hub.emit("go", 1);
  assert.deepEqual(heard, ["first"]);
  let count = 0;
  const listen = () => count++;
  const stop = hub.on("go", listen);
  hub.on("go", listen);
  stop();
  stop();
  hub.emit("go", 1);
  assert.equal(count, 1);
});

test("a mover whose scope is gone stays still", () => {
  const { loop } = clock();
  const scope = new IuiScope();
  const mover = scope.run(() => new IuiMover(0, { scheduler: loop }));
  scope.dispose();
  mover.to(10);
  assert.deepEqual([mover.isMoving, loop.isIdle], [false, true]);
});

test("the loop knows when it is idle", () => {
  const { loop } = clock();
  const stops = Array.from({ length: 3 }, () => loop.every("update", () => {}));
  loop.once("update", () => {});
  for (const stop of stops) (stop(), stop());
  assert.equal(loop.isIdle, false);
  loop.step(1);
  assert.equal(loop.isIdle, true);
  const late = loop.every("update", () => {});
  loop.clear();
  late();
  assert.equal(loop.isIdle, true);
});

test("a remap that begins with a jump has its first value before it", () => {
  const map = iuiRemap([0, 0, 10], [5, 10, 20], { clamp: false });
  assert.deepEqual([map(-5), map(0), map(10)], [5, 10, 20]);
});
