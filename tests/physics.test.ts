import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError, IuiScheduler, IuiScope, iuiManualSource } from "../src/core/index.ts";
import {
  type IuiMotion,
  IuiMover,
  IuiVelocityTracker,
  iuiDescribeSpring,
  iuiGlideMotion,
  iuiInertiaMotion,
  iuiResolveSpring,
  iuiRubberBand,
  iuiRubberBandInverse,
  iuiSpringEase,
  iuiSpringMotion,
} from "../src/physics/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** Reference answer by brute force, to check the closed form against something unrelated. */
function integrate(k: number, c: number, m: number, from: number, to: number, v: number, ms: number) {
  let x = from;
  let speed = v;
  const dt = 1e-5;
  const force = (px: number, pv: number) => (-k * (px - to) - c * pv) / m;
  for (let i = 0; i < Math.round(ms / 1000 / dt); i++) {
    const midX = x + (speed * dt) / 2;
    const midV = speed + (force(x, speed) * dt) / 2;
    x += midV * dt;
    speed += force(midX, midV) * dt;
  }
  return { value: x, velocity: speed };
}

/** Speed must equal the slope of the position everywhere except at a wall. */
function assertSmooth(motion: IuiMotion, skip: number[] = []) {
  const span = Math.min(motion.duration, 5000);
  for (let i = 1; i < 60; i++) {
    const t = (span * i) / 60;
    if (skip.some((s) => Math.abs(s - t) < 2)) continue;
    const slope = ((motion.at(t + 0.01).value - motion.at(t - 0.01).value) / 0.02) * 1000;
    near(motion.at(t).velocity, slope, Math.max(1, Math.abs(slope)) * 1e-2);
  }
}

test("springs match numeric integration in every damping regime", () => {
  for (const [k, c, m, v] of [
    [100, 10, 1, 0],
    [100, 10, 1, 800],
    [100, 20, 1, -300],
    [100, 60, 1, 50],
    [400, 5, 3, 0],
    [100, 20.0000001, 1, 0],
  ] as const) {
    const motion = iuiSpringMotion({ from: 20, to: 120, velocity: v, stiffness: k, damping: c, mass: m });
    for (const ms of [40, 200, 600]) {
      if (ms > motion.duration) continue;
      const exact = integrate(k, c, m, 20, 120, v, ms);
      near(motion.at(ms).value, exact.value, 0.02);
      near(motion.at(ms).velocity, exact.velocity, 0.3);
    }
    assertSmooth(motion);
  }
});

test("springs land on the target and stay finite in extreme cases", () => {
  const motion = iuiSpringMotion({ from: 0, to: 1000, duration: 400, bounce: 0.4 });
  assert.equal(motion.at(motion.duration).value, 1000);
  near(motion.at(motion.duration - 0.01).value, 1000, 0.6);
  const stiff = iuiSpringMotion({ from: 0, to: 1, stiffness: 1, damping: 1e5 });
  for (const t of [0, 10, 1e4, 1e8, 1e12]) assert.ok(Number.isFinite(stiff.at(t).value));
  assert.equal(iuiSpringMotion({ from: 0, to: 1, damping: 0 }).duration, Infinity);
  assert.equal(iuiSpringMotion({ from: 5, to: 5 }).duration, 0);
  const kick = iuiSpringMotion({ from: 5, to: 5, velocity: 100 });
  assert.ok(kick.at(30).value > 5 && kick.duration > 100);
});

test("spring descriptions convert both ways and reject nonsense", () => {
  for (const bounce of [-0.5, 0, 0.25, 0.9]) {
    const back = iuiDescribeSpring({ ...iuiResolveSpring({ duration: 420, bounce, mass: 2 }) });
    near(back.duration, 420, 1e-6);
    near(back.bounce, bounce, 1e-9);
  }
  near(iuiDescribeSpring({ stiffness: 100, damping: 10 }).duration, 628.318, 0.01);
  assert.throws(() => iuiResolveSpring({ stiffness: NaN }), IuiError);
  assert.throws(() => iuiResolveSpring({ mass: 0 }), IuiError);
  assert.throws(() => iuiResolveSpring({ damping: -1 }), IuiError);
  assert.throws(() => iuiResolveSpring({ duration: 100, stiffness: 5 }), IuiError);
});

test("no bounce means no overshoot, more bounce means more", () => {
  const peak = (bounce: number) => {
    const { ease } = iuiSpringEase({ duration: 400, bounce });
    return Math.max(...Array.from({ length: 500 }, (_, i) => ease(i / 500)));
  };
  assert.ok(peak(0) <= 1);
  assert.ok(peak(0.2) > 1.001 && peak(0.5) > peak(0.2));
  const { ease } = iuiSpringEase({ duration: 400 });
  assert.equal(ease(0), 0);
  assert.equal(ease(1), 1);
  assert.throws(() => iuiSpringEase({ damping: 0 }), IuiError);
});

test("glide keeps the entry speed and only overshoots on request", () => {
  const smooth = iuiGlideMotion({ from: 0, to: 1, duration: 200 });
  near(smooth.at(100).value, 0.5);
  near(smooth.at(50).value, 0.15625);
  const quick = iuiGlideMotion({ from: 0, to: 10, velocity: 1000, duration: 300 });
  assertSmooth(quick);
  let highest = 0;
  for (let t = 0; t <= 300; t++) highest = Math.max(highest, quick.at(t).value);
  assert.ok(highest <= 10 + 1e-9);
  const wild = iuiGlideMotion({ from: 0, to: 10, velocity: 1000, duration: 300, overshoot: true });
  assert.ok(wild.at(60).value > 10);
  assertSmooth(iuiGlideMotion({ from: 0, to: 10, velocity: -200, duration: 300 }));
  assert.equal(iuiGlideMotion({ from: 0, to: 4, duration: 0 }).at(0).value, 4);
});

test("inertia leaves at the release speed and hits walls at the exact moment", () => {
  const free = iuiInertiaMotion({ from: 10, velocity: 1000 });
  assert.deepEqual(free.at(0), { value: 10, velocity: 1000 });
  near(free.target, 335, 0.3);
  assertSmooth(free);
  const walled = iuiInertiaMotion({ from: 0, velocity: 2000, bounds: { max: 100 } });
  const contact = -325 * Math.log((650 - 100) / 650);
  near(walled.at(contact).value, 100, 1e-6);
  near(walled.at(contact - 1e-6).velocity, walled.at(contact + 1e-6).velocity, 0.1);
  assert.equal(walled.at(1e6).value, 100);
  assert.ok(walled.at(contact + 40).value > 100);
  assertSmooth(walled, [contact]);
});

test("inertia snaps, returns from outside and ignores a still release", () => {
  const snapped = iuiInertiaMotion({ from: 0, velocity: 700, snap: 100 });
  assert.equal(snapped.target, 200);
  near(snapped.at(0.001).velocity, 700, 5);
  assert.equal(iuiInertiaMotion({ from: 0, velocity: 700, snap: [0, 300], bounds: { max: 250 } }).target, 250);
  assert.equal(iuiInertiaMotion({ from: 140, velocity: 0, bounds: { min: 0, max: 100 } }).target, 100);
  assert.equal(iuiInertiaMotion({ from: 40, velocity: 0 }).duration, 0);
  const atWall = iuiInertiaMotion({ from: 100, velocity: 500, bounds: { max: 100 } });
  assert.ok(atWall.at(30).value > 100);
  assert.equal(atWall.target, 100);
});

test("rubber band resists and inverts", () => {
  const bounds = { min: 0, max: 100 };
  assert.equal(iuiRubberBand(50, bounds), 50);
  assert.equal(iuiRubberBand(200, bounds, 0.5), 150);
  assert.equal(iuiRubberBand(200, bounds, 0), 100);
  near(iuiRubberBandInverse(iuiRubberBand(-80, bounds), bounds), -80);
  assert.equal(iuiRubberBandInverse(130, bounds, 0), 100);
  assert.equal(iuiRubberBand(-150, { min: 0, max: -100 }, 0), -100);
});

test("velocity tracker reads flicks, holds and duplicates", () => {
  const steady = new IuiVelocityTracker();
  for (let i = 0; i <= 10; i++) steady.add(i * 10, i * 5);
  near(steady.velocity(), 500, 1e-6);
  assert.equal(steady.velocity(400), 0);
  const flick = new IuiVelocityTracker();
  flick.add(0, 0);
  flick.add(900, 40);
  near(flick.velocity(), 400, 1e-6);
  const twin = new IuiVelocityTracker();
  twin.add(5, 0);
  twin.add(5, 10);
  assert.equal(twin.velocity(), 0);
  twin.add(NaN, 4);
  twin.add(1, 4);
  assert.equal(twin.velocity(), 0);
});

test("mover keeps speed when redirected and reports rest once", () => {
  const loop = new IuiScheduler({ source: iuiManualSource() });
  const mover = new IuiMover(0, { scheduler: loop, spring: { duration: 300 } });
  const settled: number[] = [];
  mover.onSettle((v) => settled.push(v));
  mover.to(100);
  for (let i = 0; i < 6; i++) loop.step(16);
  const { value, velocity } = mover;
  assert.ok(velocity > 100);
  mover.to(0);
  assert.equal(mover.value, value);
  loop.step(1);
  near(mover.velocity, velocity, velocity * 0.1);
  for (let i = 0; i < 200; i++) loop.step(16);
  assert.equal(mover.value, 0);
  assert.deepEqual(settled, [0]);
  assert.ok(loop.isIdle);
});

test("mover result does not depend on frame rate", () => {
  const run = (dt: number) => {
    const loop = new IuiScheduler({ source: iuiManualSource() });
    const mover = new IuiMover(0, { scheduler: loop });
    mover.to(50, { duration: 400, bounce: 0.3 });
    for (let t = 0; t < 200; t += dt) loop.step(dt);
    return mover.value;
  };
  near(run(20), run(5), 1e-9);
});

test("mover can be restarted from its own listeners and belongs to its scope", () => {
  const loop = new IuiScheduler({ source: iuiManualSource() });
  const scope = new IuiScope();
  const mover = scope.run(() => new IuiMover(0, { scheduler: loop }));
  let trips = 0;
  mover.onSettle(() => {
    if (++trips < 3) mover.glide(trips * 10, { duration: 20 });
  });
  mover.glide(5, { duration: 20 });
  for (let i = 0; i < 20; i++) loop.step(10);
  assert.equal(trips, 3);
  assert.equal(mover.value, 20);
  mover.to(500);
  scope.dispose();
  assert.ok(loop.isIdle);
});
