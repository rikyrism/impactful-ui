import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom, IuiScheduler, iuiFromScreen, iuiManualSource } from "../src/core/index.ts";
import {
  IUI_SCENE_CHANGES,
  IuiEllipse,
  IuiGroup,
  IuiRect,
  IuiStage,
  IuiTransformFrame,
  iuiChangeScene,
  iuiDescribedNodes,
  iuiDraggable,
  iuiPanZoom,
  iuiSetWorldMatrix,
} from "../src/scene2d/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const input = (x: number, y: number, extra: object = {}) => ({ id: 1, x, y, time: 0, button: 0, ...extra });
const drag = (stage: IuiStage, from: [number, number], to: [number, number], keys: object = {}) => {
  stage.pointer.down(input(...from));
  stage.pointer.move(input(...to, { source: keys }));
  stage.pointer.up(input(...to, { source: keys }));
};

test("a node keeps its place on screen when its placement is written anew", () => {
  const random = new IuiRandom(5);
  for (let i = 0; i < 200; i++) {
    const any = () => ({ x: random.range(-50, 50), y: random.range(-50, 50), rotation: random.range(-720, 720), scaleX: random.range(-2, 2), scaleY: random.range(-2, 2), originX: random.range(-9, 9), originY: random.range(-9, 9) });
    const node = new IuiRect({ ...any(), skew: random.range(-30, 30), width: 10, height: 10 });
    const parent = new IuiGroup({ ...any(), children: [node] });
    const wanted = node.worldMatrix;
    const { rotation } = node;
    iuiSetWorldMatrix(node, wanted);
    node.worldMatrix.forEach((value, k) => near(value, wanted[k]!, 1e-6));
    near(node.rotation, rotation, 1e-6);
    assert.ok(parent.children.length === 1);
  }
});

test("a frame resizes, turns and moves what it holds", () => {
  const stage = new IuiStage({ width: 400, height: 400 });
  const box = new IuiRect({ x: 100, y: 100, width: 100, height: 50, fill: "#f00" });
  let changes = 0;
  const frame = new IuiTransformFrame(stage, { onChange: () => void changes++ });
  stage.add(box, frame);
  assert.equal(stage.pick({ x: 210, y: 160 }), null);
  frame.attach(box);
  drag(stage, [200, 150], [250, 200]);
  const seen = () => Object.values(box.worldBounds()!).map((value) => Math.round(value * 1000) / 1000);
  assert.deepEqual(seen(), [100, 100, 150, 100]);
  drag(stage, [100, 150], [50, 150]);
  assert.deepEqual(seen(), [50, 100, 200, 100]);
  // Shift keeps the proportions, Alt the middle.
  drag(stage, [250, 200], [350, 200], { shiftKey: true });
  assert.deepEqual(seen(), [50, 100, 300, 150]);
  drag(stage, [350, 175], [300, 175], { altKey: true });
  assert.deepEqual(seen(), [100, 100, 200, 150]);
  drag(stage, [200, 170], [210, 190]);
  assert.deepEqual(seen(), [110, 120, 200, 150]);
  // The handle for turning stands above the frame. A quarter turn, snapped.
  drag(stage, [210, 96], [320, 200], { shiftKey: true });
  near(box.rotation, 90, 1e-6);
  near(box.worldBounds()!.width, 150, 1e-6);
  near(box.worldBounds()!.x + 75, 210, 1e-6);
  // It never turns inside out.
  drag(stage, [135, 295], [135, -900]);
  assert.ok(box.scaleX > 0 && box.scaleY > 0);
  assert.ok(changes > 6);
  frame.attach();
  assert.equal(stage.pick({ x: 390, y: 390 }), null);
});

test("a frame changes the size alone, and several nodes at once", () => {
  const stage = new IuiStage({ width: 400, height: 400 });
  const box = new IuiRect({ x: 50, y: 50, width: 100, height: 40, originX: 50, originY: 20, rotation: 90, fill: "#f00" });
  const frame = new IuiTransformFrame(stage, { resize: "size" });
  stage.add(box, frame);
  frame.attach(box);
  const right = box.toWorld({ x: 100, y: 20 });
  const left = box.toWorld({ x: 0, y: 20 });
  drag(stage, [right.x, right.y], [right.x, right.y + 60]);
  near(box.width, 160, 1e-6);
  assert.deepEqual([box.scaleX, box.scaleY, box.height], [1, 1, 40]);
  near(box.toWorld({ x: 0, y: 20 }).x, left.x);
  near(box.toWorld({ x: 0, y: 20 }).y, left.y);

  const pair = [new IuiRect({ x: 100, y: 200, width: 20, height: 20, fill: "#000" }), new IuiEllipse({ x: 190, y: 290, radius: 10, fill: "#000" })];
  stage.add(...pair, frame);
  frame.attach(...pair);
  drag(stage, [200, 300], [300, 400]);
  near(pair[0]!.scaleX, 2);
  near(pair[1]!.x, 280);
  near(pair[1]!.y, 380);
});

test("a map is dragged, coasts and keeps to its borders", () => {
  const source = iuiManualSource();
  const stage = new IuiStage({ width: 100, height: 100, scheduler: new IuiScheduler({ source }) });
  const pin = new IuiRect({ x: 10, y: 10, width: 10, height: 10, fill: "#000" });
  const world = new IuiGroup({ children: [new IuiRect({ width: 300, height: 300, fill: "#eee" }), pin] });
  stage.add(world);
  const map = iuiPanZoom(stage, world, { bounds: { x: 0, y: 0, width: 300, height: 300 }, min: 0.5, max: 4 });
  const release = iuiDraggable(pin, stage);
  drag(stage, [50, 50], [30, 40]);
  assert.deepEqual(map.view, { x: -20, y: -10, zoom: 1 });
  drag(stage, [50, 50], [90, 90]);
  assert.deepEqual(map.view, { x: 0, y: 0, zoom: 1 });
  drag(stage, [15, 15], [35, 15]);
  assert.equal(map.view.x, 0);
  assert.equal(pin.x, 30);
  for (const time of [0, 10, 20, 30]) time === 0 ? stage.pointer.down(input(90, 50, { time })) : stage.pointer.move(input(90 - time, 50, { time }));
  stage.pointer.up(input(60, 50, { time: 30 }));
  const thrown = map.view.x;
  for (let i = 0; i < 200; i++) source.advance(16);
  assert.ok(map.view.x < thrown - 50);
  assert.ok(map.view.x >= -200);
  assert.equal(source.pending, false);
  const middle = iuiFromScreen(map.view, { x: 50, y: 50 });
  map.zoomTo(2);
  near(iuiFromScreen(map.view, { x: 50, y: 50 }).x, middle.x);
  map.zoomTo(99);
  assert.equal(map.view.zoom, 4);
  map.fit(pin, { padding: 10 });
  assert.equal(map.view.zoom, 4);
  map.show({ x: 0, y: 0, zoom: 1 }, { duration: 100 });
  for (let i = 0; i < 20; i++) source.advance(16);
  assert.deepEqual(map.view, { x: 0, y: 0, zoom: 1 });
  release();
  map.dispose();
  drag(stage, [50, 50], [30, 40]);
  assert.equal(world.x, 0);
});

test("scenes change without a trace and depend only on the time", () => {
  for (const kind of IUI_SCENE_CHANGES) {
    const stage = new IuiStage({ width: 40, height: 30 });
    const [red, blue] = [new IuiGroup({ children: [new IuiRect({ width: 40, height: 30, fill: "#f00" })] }), new IuiGroup({ children: [new IuiRect({ width: 40, height: 30, fill: "#00f" })] })];
    stage.add(red, blue);
    const change = iuiChangeScene(red, blue, kind, { size: stage, duration: 100, ease: "linear", scheduler: new IuiScheduler() });
    const at = (time: number) => (change.seek(time), Buffer.from(stage.toPixels().data).toString("hex"));
    const [start, middle, end] = [at(0), at(50), at(100)];
    assert.ok(start.startsWith("ff0000ff"), kind);
    assert.ok(end.startsWith("0000ffff"), kind);
    assert.equal(end, `${"0000ffff".repeat(1200)}`, kind);
    assert.ok(middle !== start && middle !== end, kind);
    // No hole ever opens between the two.
    assert.ok([...stage.toPixels().data].every((value, i) => i % 4 !== 3 || value > 250), kind);
    for (const time of [20, 50, 80]) {
      at(time);
      const { data } = stage.toPixels();
      assert.ok(data.every((value, i) => i % 4 !== 3 || value >= 250), `${kind} at ${time}`);
    }
    assert.equal(at(50), middle, kind);
    change.revert();
    assert.deepEqual([red.visible, blue.visible, red.x, blue.x, blue.clip, blue.opacity, blue.blur], [true, true, 0, 0, null, 1, 0]);
  }
  assert.throws(() => iuiChangeScene(new IuiGroup(), new IuiGroup(), "spin" as never, { size: { width: 1, height: 1 } }), /no scene change/);
});

test("labelled nodes are described and can be used by keyboard", () => {
  const stage = new IuiStage({ width: 100, height: 100, label: "Chart" });
  const bar = new IuiRect({ width: 10, height: 10, fill: "#000", label: 'Sales "north"' });
  const button = new IuiRect({ x: 20, width: 10, height: 10, fill: "#000", label: "Open", aria: { expanded: false, "bad name": 1 } });
  const hidden = new IuiRect({ label: "never", visible: false });
  stage.add(new IuiGroup({ children: [bar, hidden] }), button);
  let clicks = 0;
  button.on("click", () => void clicks++);
  assert.deepEqual(iuiDescribedNodes(stage).map((node) => [node.label, node.access!.role, node.access!.focusable]), [['Sales "north"', "img", false], ["Open", "button", true]]);
  stage.pointer.send("click", button);
  assert.equal(clicks, 1);
  const svg = stage.toSvg();
  assert.match(svg, /role="group"/);
  assert.match(svg, /<g role="img" aria-label="Sales &quot;north&quot;">/);
  assert.match(svg, /<g role="button" aria-label="Open" aria-expanded="false">/);
  assert.doesNotMatch(svg, /tabindex|data-iui-node|bad name/);
  // The bare stage can be pressed too.
  let bare = 0;
  stage.on("click", (event) => void (event.target === stage && bare++));
  stage.pointer.down(input(90, 90));
  stage.pointer.up(input(90, 90));
  stage.pointer.up(input(90, 90));
  assert.equal(bare, 1);
  const moved: number[] = [];
  iuiDraggable(button, stage, { bounds: { x: { max: 25 } }, onEnd: () => void moved.push(button.x) });
  let prevented = 0;
  stage.pointer.send("key", button, { key: "ArrowRight", preventDefault: () => void prevented++ } as never);
  assert.deepEqual([moved, prevented], [[25], 1]);
});
