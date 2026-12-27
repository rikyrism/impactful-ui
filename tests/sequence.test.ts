import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError, IuiScheduler, iuiManualSource } from "../src/core/index.ts";
import { IuiScrubber, IuiTimeline, iuiInspectTimeline, iuiPhases, iuiSequence } from "../src/timeline/index.ts";

const defaults = { duration: 100, ease: "linear" };

test("a sequence written as data matches one written by hand", () => {
  const o = { x: 0, y: 0 };
  let calls = 0;
  const tl = iuiSequence(
    [
      { targets: o, to: { x: 10 } },
      { label: "mid" },
      { steps: [{ targets: o, to: { y: 4 } }, { wait: 50 }], options: { repeat: 1 } },
      { call: () => calls++, at: "mid" },
      { targets: o, set: { x: 99 } },
      { targets: o, from: { y: 100 }, duration: 10 },
    ],
    { defaults },
  );
  assert.equal(tl.duration, 410);
  tl.seek(150);
  assert.deepEqual([o.x, o.y, calls], [10, 2, 1]);
  tl.seek(300);
  assert.equal(o.y, 2);
  tl.seek(410);
  assert.deepEqual(o, { x: 99, y: 4 });
  assert.throws(() => iuiSequence([{} as never]), IuiError);
});

test("phases share one loop length", () => {
  const phase = iuiPhases(1000, { rest: 1, move: 3, hold: 1 });
  assert.deepEqual([phase.move.start, phase.move.end], [200, 800]);
  assert.equal(phase.move.progress(500), 0.5);
  assert.equal(phase.hold.progress(0), 0);
  assert.throws(() => iuiPhases(1, { a: 0 }), IuiError);
});

test("scrubber follows at any frame rate and then rests", () => {
  const run = (dt: number) => {
    const loop = new IuiScheduler({ source: iuiManualSource() });
    const tl = new IuiTimeline({ defaults, scheduler: loop }).wait(100);
    const scrubber = new IuiScrubber(tl, { scheduler: loop, halfLife: 40 });
    scrubber.to(1);
    for (let t = 0; t < 40; t += dt) loop.step(dt);
    const half = tl.progress;
    for (let t = 0; t < 2000; t += dt) loop.step(dt);
    assert.equal(tl.progress, 1);
    assert.ok(loop.isIdle);
    scrubber.to(0.25, { jump: true });
    assert.equal(tl.progress, 0.25);
    return half;
  };
  assert.ok(Math.abs(run(20) - run(4)) < 1e-6);
  assert.ok(Math.abs(run(8) - 0.5) < 1e-6);
});

test("inspection finds jumps and open loops and leaves no trace", () => {
  const o = { x: 0, color: "#000000" };
  const smooth = new IuiTimeline({ defaults: { duration: 500, ease: "cubic-out" } }).to(o, { x: 100 }).to(o, { x: 0 });
  smooth.seek(120);
  const { x } = o;
  assert.deepEqual(iuiInspectTimeline(smooth, { loop: true }), []);
  assert.equal(o.x, x);
  assert.equal(smooth.time, 120);
  smooth.revert();
  const broken = new IuiTimeline({ defaults: { duration: 500, ease: "linear" } }).to(o, { x: 100 }).set(o, { x: 30 }, 250);
  const [jump, loop] = iuiInspectTimeline(broken, { loop: true });
  assert.equal(jump?.kind, "jump");
  assert.ok(Math.abs(jump!.time - 250) < 20);
  assert.equal(loop?.kind, "open-loop");
});
