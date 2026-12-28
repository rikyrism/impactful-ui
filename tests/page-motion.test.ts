import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom, IuiScheduler } from "../src/core/index.ts";
import { iuiFitView, iuiFromScreen, iuiKeepInside, iuiMixViews, iuiToScreen, iuiZoomAt } from "../src/core/index.ts";
import { iuiListFlow, iuiMarqueeCopies, iuiMoveEntry, iuiScramble, iuiSortIndex, iuiTyping, iuiWheelFactor } from "../src/dom/index.ts";
import { IuiEllipse, IuiRect } from "../src/scene2d/index.ts";
import { IUI_ACCENTS, IuiTimeline, iuiAccent, iuiAlong } from "../src/timeline/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("a scramble starts and ends exactly and is the same every time", () => {
  for (const order of ["start", "end", "center", "random"] as const) {
    const script = iuiScramble("Hello, wide World 👩‍👩‍👧 42", { from: "nothing", order, seed: 4 });
    assert.equal(script.at(-5), "nothing");
    assert.equal(script.at(0), "nothing");
    assert.equal(script.at(script.duration), "Hello, wide World 👩‍👩‍👧 42");
    const seen = Array.from({ length: 60 }, (_, i) => script.at(i * 20));
    assert.deepEqual(seen, Array.from({ length: 60 }, (_, i) => script.at(i * 20)));
    assert.ok(new Set(seen).size > 10);
  }
  assert.equal(iuiScramble("a b", { settle: 1000, duration: 1000 }).at(500)[1], " ");
  assert.match(iuiScramble("ABCDEF", { settle: 500, duration: 500 }).at(100), /^[A-Z]{6}$/);
  assert.match(iuiScramble("abc", { settle: 500, duration: 500, noise: "01" }).at(100), /^[01]{3}$/);
  assert.equal(iuiScramble("").at(10), "");
  assert.throws(() => iuiScramble("a", { noise: "" }), /at least one letter/);
});

test("typing adds one letter at a time and only deletes what differs", () => {
  const script = iuiTyping(["design fast", "design well"], { seed: 2, hold: 500 });
  const seen: string[] = [];
  for (let time = 0; time <= script.duration + 1; time += 1) if (seen.at(-1) !== script.at(time)) seen.push(script.at(time));
  assert.equal(seen[0], "");
  assert.equal(seen.at(-1), "design well");
  assert.ok(seen.includes("design fast"));
  assert.equal(seen.slice(seen.indexOf("design fast")).reduce((least, text) => Math.min(least, text.length), 99), "design ".length);
  seen.slice(1).forEach((text, i) => assert.equal(Math.abs(text.length - seen[i]!.length), 1));
  assert.equal(script.caret!(script.duration), true);
  assert.equal(script.caret!(script.duration + 600), false);
  assert.equal(iuiTyping("ab", { eraseLast: true }).at(1e9), "");
  assert.equal(iuiTyping([]).duration, 0);
});

test("a marquee has enough copies to never show a hole", () => {
  for (const [frame, content, gap] of [[500, 100, 20], [500, 900, 20], [500, 500, 0], [1, 1, 0]] as const) {
    const copies = iuiMarqueeCopies(frame, content, gap);
    assert.ok(copies * (content + gap) - (content + gap) >= frame, `${frame} ${content}`);
  }
  assert.equal(iuiMarqueeCopies(500, 0, 0), 1);
});

test("targets travel along a line and return afterwards", () => {
  const dots = [new IuiEllipse({ radius: 3, x: 7, rotation: 5 }), new IuiEllipse({ radius: 3 })];
  const timeline = new IuiTimeline({ scheduler: new IuiScheduler() }).to(iuiAlong(dots, "M0 0H100V100", { turn: true, spread: 0.25 }), { progress: [0, 1] }, { duration: 1000, ease: "linear" });
  timeline.seek(250);
  near(dots[0]!.x, 50, 1e-3);
  near(dots[1]!.x, 0, 1e-3);
  timeline.seek(750);
  near(dots[0]!.y, 50, 1e-3);
  near(dots[0]!.rotation, 90, 1e-3);
  near(dots[1]!.x, 100, 0.5);
  timeline.revert();
  assert.deepEqual([dots[0]!.x, dots[0]!.y, dots[0]!.rotation], [7, 0, 5]);
  // Closed lines go round, open ones stop.
  const [open] = iuiAlong({ x: 0, y: 0 }, "M0 0H10") as [{ progress: number; target: { x: number } }];
  open.progress = 1.5;
  near(open.target.x, 10);
  const [round] = iuiAlong({ x: 0, y: 0 }, "M0 0H10V10H0Z", { offset: 2 }) as [{ progress: number; target: { x: number; y: number } }];
  round.progress = 1.125;
  near(round.target.x, 5, 1e-3);
  near(round.target.y, 2, 1e-3);
  assert.throws(() => iuiAlong({}, ""), /no line/);
});

test("accents leave everything as it was", async () => {
  for (const kind of IUI_ACCENTS) {
    const scheduler = new IuiScheduler();
    const box = new IuiRect({ x: 5, y: 6, scale: 2, rotation: 10, opacity: 0.8, width: 10, height: 10, fill: "#123456" });
    const look = () => [box.x, box.y, box.scaleX, box.scaleY, box.rotation, box.opacity, box.fill];
    const before = look();
    const timeline = iuiAccent(box, kind, { scheduler });
    const finished = timeline.finished;
    let changed = false;
    for (let i = 0; i < 120; i++) {
      scheduler.step(16);
      changed ||= JSON.stringify(look()) !== JSON.stringify(before);
    }
    assert.ok(changed, kind);
    assert.deepEqual(look(), before, kind);
    assert.equal(await finished, true);
  }
  assert.throws(() => iuiAccent({}, "explode" as never), /no accent/);
});

test("sorting swaps once and never flickers, whatever the sizes", () => {
  const random = new IuiRandom(8);
  const stack = (sizes: number[]) => {
    let y = 0;
    return sizes.map((height) => ({ x: 0, y: (y += height + 10) - height - 10, width: 100, height }));
  };
  for (let round = 0; round < 300; round++) {
    let sizes = Array.from({ length: 6 }, () => random.range(10, 200));
    let index = random.int(0, 5);
    const pointer = random.range(-500, 800);
    // The place on screen stays while the list below it changes.
    for (let steps = 0; ; steps++) {
      assert.ok(steps < 3, "it never came to rest");
      const boxes = stack(sizes);
      const to = iuiSortIndex(boxes, index, { x: 0, y: pointer - boxes[index]!.y });
      if (to === index) break;
      sizes = iuiMoveEntry(sizes, index, to);
      index = to;
    }
  }
  const row = [0, 1, 2].map((i) => ({ x: i * 50, y: 0, width: 40, height: 40 }));
  assert.equal(iuiListFlow(row), "x");
  assert.equal(iuiSortIndex(row, 0, { x: 31, y: 0 }), 1);
  assert.equal(iuiSortIndex(row, 0, { x: 29, y: 0 }), 0);
  assert.equal(iuiSortIndex([...row].reverse(), 0, { x: -31, y: 0 }), 1);
  const grid = Array.from({ length: 6 }, (_, i) => ({ x: (i % 3) * 50, y: Math.floor(i / 3) * 50, width: 40, height: 40 }));
  assert.equal(iuiListFlow(grid), "grid");
  assert.equal(iuiSortIndex(grid, 0, { x: 48, y: 52 }), 4);
  assert.equal(iuiSortIndex(grid, 0, { x: 20, y: 5 }), 0);
  assert.deepEqual(iuiMoveEntry(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
  assert.deepEqual(iuiMoveEntry(["a"], 4, 0), ["a"]);
});

test("a view keeps the place under the pointer and stays inside", () => {
  const view = { x: 12, y: -30, zoom: 1.5 };
  const at = { x: 200, y: 90 };
  const next = iuiZoomAt(view, at, 4);
  const [before, after] = [iuiFromScreen(view, at), iuiFromScreen(next, at)];
  near(before.x, after.x, 1e-9);
  near(before.y, after.y, 1e-9);
  near(iuiToScreen(next, after).x, 200, 1e-9);
  assert.deepEqual(iuiKeepInside({ x: 50, y: -900, zoom: 2 }, { x: 0, y: 0, width: 100, height: 100 }, { width: 100, height: 100 }), { x: 0, y: -100, zoom: 2 });
  assert.deepEqual(iuiKeepInside({ x: 50, y: 0, zoom: 0.5 }, { x: 0, y: 0, width: 100, height: 100 }, { width: 100, height: 100 }), { x: 25, y: 25, zoom: 0.5 });
  const fit = iuiFitView({ x: 10, y: 10, width: 200, height: 50 }, { width: 120, height: 120 }, 10);
  near(fit.zoom, 0.5);
  near(iuiToScreen(fit, { x: 10, y: 35 }).x, 10);
  assert.equal(iuiFitView({ x: 0, y: 0, width: 0, height: 0 }, { width: 10, height: 10 }).zoom, 1);
  const way = iuiMixViews(view, next);
  near(way(0.5).zoom, Math.sqrt(6));
  near(iuiFromScreen(way(0.3), at).x, before.x, 1e-9);
  near(iuiWheelFactor({ deltaY: -10, deltaMode: 0 }) * iuiWheelFactor({ deltaY: 10, deltaMode: 0 }), 1);
});
