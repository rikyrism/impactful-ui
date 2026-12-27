import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom, IuiScheduler, iuiManualSource } from "../src/core/index.ts";
import { IuiEllipse, IuiStage } from "../src/scene2d/index.ts";
import {
  IuiCamera,
  type IuiGeometry,
  IuiMesh,
  IuiOrbit,
  IuiSpaceGroup,
  IuiSpaceLine,
  IuiSpaceView,
  IuiSprite,
  type IuiVec3,
  iuiBallLayout,
  iuiBoxGeometry,
  iuiExtrudeGeometry,
  iuiFlowLayout,
  iuiMatrix4Apply,
  iuiMatrix4Compose,
  iuiMatrix4Invert,
  iuiMatrix4Multiply,
  iuiMatrix4ToCss,
  iuiPlaneGeometry,
  iuiQuatBetween,
  iuiQuatFromAngles,
  iuiQuatFromAxis,
  iuiQuatSlerp,
  iuiQuatToAngles,
  iuiRingLayout,
  iuiSphereGeometry,
  iuiTorusGeometry,
  iuiTriangles,
  iuiVec3,
  iuiVec3Cross,
  iuiVec3Dot,
  iuiVec3Normalize,
} from "../src/spatial3d/index.ts";
import { iuiLensMatrix } from "../src/spatial3d/webgl.ts";
import { IuiTimeline } from "../src/timeline/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const nearVec = (a: IuiVec3, b: IuiVec3, tolerance = 1e-6) => {
  near(a.x, b.x, tolerance);
  near(a.y, b.y, tolerance);
  near(a.z, b.z, tolerance);
};
const ONE = iuiVec3(1, 1, 1);
const turnBy = (x: number, y: number, z: number) => iuiMatrix4Compose(iuiVec3(), iuiQuatFromAngles(x, y, z), ONE);

test("angles follow the css convention", () => {
  nearVec(iuiMatrix4Apply(turnBy(0, 0, 90), iuiVec3(1, 0, 0)), iuiVec3(0, 1, 0));
  nearVec(iuiMatrix4Apply(turnBy(0, 90, 0), iuiVec3(1, 0, 0)), iuiVec3(0, 0, -1));
  nearVec(iuiMatrix4Apply(turnBy(90, 0, 0), iuiVec3(0, 1, 0)), iuiVec3(0, 0, 1));
  const steps = iuiMatrix4Multiply(iuiMatrix4Multiply(turnBy(20, 0, 0), turnBy(0, 30, 0)), turnBy(0, 0, 40));
  turnBy(20, 30, 40).forEach((value, i) => near(value, steps[i]!));
});

test("rotations survive the way to angles and back", () => {
  const random = new IuiRandom(3);
  for (let i = 0; i < 300; i++) {
    const y = i % 10 === 0 ? 90 * (i % 20 === 0 ? 1 : -1) : random.range(-180, 180);
    const q = iuiQuatFromAngles(random.range(-180, 180), y, random.range(-180, 180));
    const { x, y: back, z } = iuiQuatToAngles(q);
    const again = iuiQuatFromAngles(x, back, z);
    near(Math.abs(q.x * again.x + q.y * again.y + q.z * again.z + q.w * again.w), 1, 1e-6);
  }
});

test("slerp turns evenly along the short way and between joins directions", () => {
  const [a, b] = [iuiQuatFromAxis(iuiVec3(0, 0, 1), 10), iuiQuatFromAxis(iuiVec3(0, 0, 1), 350)];
  near(iuiQuatToAngles(iuiQuatSlerp(a, b, 0.25)).z, 5, 1e-6);
  const random = new IuiRandom(5);
  const pick = () => iuiVec3Normalize(iuiVec3(random.gaussian(), random.gaussian(), random.gaussian()));
  for (let i = 0; i < 100; i++) {
    const from = pick();
    const to = i % 10 === 0 ? iuiVec3(-from.x, -from.y, -from.z) : pick();
    nearVec(iuiMatrix4Apply(iuiMatrix4Compose(iuiVec3(), iuiQuatBetween(from, to), ONE), from), to, 1e-5);
  }
});

test("matrices invert, and flat ones say so", () => {
  const random = new IuiRandom(8);
  for (let i = 0; i < 100; i++) {
    const r = () => random.range(-5, 5);
    const m = iuiMatrix4Compose(iuiVec3(r() * 100, r(), r()), iuiQuatFromAngles(r() * 60, r() * 60, r() * 60), iuiVec3(r() + 6, r() + 6, -(r() + 6)));
    iuiMatrix4Multiply(m, iuiMatrix4Invert(m)!).forEach((value, k) => near(value, k % 5 === 0 ? 1 : 0, 1e-9));
  }
  assert.equal(iuiMatrix4Invert(iuiMatrix4Compose(iuiVec3(), iuiQuatFromAngles(0, 0, 0), iuiVec3(1, 0, 1))), null);
  assert.ok(!/e/.test(iuiMatrix4ToCss([1e-9, 1e-7, 123456789.123, ...Array(13).fill(0)]).replace("matrix3d", "")));
});

test("depth zero keeps its size and rays return to their point", () => {
  const camera = new IuiCamera({ perspective: 500 });
  const at = camera.project(iuiVec3(30, -20, 0))!;
  near(at.x, 30);
  near(at.y, -20);
  near(camera.project(iuiVec3(30, 0, 250))!.x, 60);
  assert.equal(camera.project(iuiVec3(0, 0, 600)), null);
  camera.x = 300;
  camera.y = -200;
  camera.targetZ = 40;
  for (const flat of [false, true]) {
    camera.flat = flat;
    const point = iuiVec3(12, 34, -56);
    const { from, direction } = camera.ray(camera.project(point)!);
    const to = { x: point.x - from.x, y: point.y - from.y, z: point.z - from.z };
    near(Math.abs(iuiVec3Dot(iuiVec3Normalize(to), direction)), 1, 1e-9);
  }
});

test("css, painter and graphics card agree on every position", () => {
  const random = new IuiRandom(4);
  const camera = new IuiCamera({ perspective: 600, x: 120, y: -340, z: 500, targetX: 10, zoom: 1.3 });
  for (let i = 0; i < 50; i++) {
    const point = iuiVec3(random.range(-200, 200), random.range(-200, 200), random.range(-200, 200));
    const painter = camera.project(point)!;
    const seen = iuiMatrix4Apply(camera.viewMatrix, point);
    // The browser first pushes the layer by the perspective, then divides by what is left of it.
    const share = 600 / (600 - (seen.z + 600));
    near(seen.x * share * 1.3, painter.x, 1e-6);
    const lens = iuiLensMatrix(camera, 400, 300);
    const row = (r: number) => lens[r]! * seen.x + lens[r + 4]! * seen.y + lens[r + 8]! * seen.z + lens[r + 12]!;
    near((row(0) / row(3)) * 200, painter.x, 1e-6);
    near((row(1) / row(3)) * -150, painter.y, 1e-6);
    assert.ok(Math.abs(row(2) / row(3)) <= 1);
  }
});

const volume = ({ points, faces }: IuiGeometry) =>
  faces.reduce((sum, face) => {
    const [a, ...rest] = face.map((i) => points[i]!);
    for (let i = 1; i < rest.length; i++) sum += iuiVec3Dot(a!, iuiVec3Cross(rest[i - 1]!, rest[i]!)) / 6;
    return sum;
  }, 0);

test("solids are closed, face outward and hold the right volume", () => {
  const solids: [IuiGeometry, number, number][] = [
    [iuiBoxGeometry(2, 3, 4), 24, 1e-9],
    [iuiSphereGeometry(10, 60, 40), (4 / 3) * Math.PI * 1000, 25],
    [iuiTorusGeometry(10, 2, 90, 40), 2 * Math.PI ** 2 * 10 * 4, 5],
    [iuiExtrudeGeometry("M0 0L10 0L10 10L5 5L0 10Z", 2), 150, 1e-6],
    [iuiExtrudeGeometry("M0 0L0 10L10 10L10 0Z", 2), 200, 1e-6],
  ];
  for (const [solid, expected, tolerance] of solids) {
    near(volume(solid), expected, tolerance);
    const edges = new Map<string, number>();
    for (const face of solid.faces) face.forEach((a, i) => edges.set(`${a}-${face[(i + 1) % face.length]}`, 1));
    for (const edge of edges.keys()) assert.ok(edges.has(edge.split("-").reverse().join("-")), `open edge ${edge}`);
    const triangles = iuiTriangles(solid);
    let sum = 0;
    for (let i = 0; i < triangles.length; i += 18) {
      const p = [0, 6, 12].map((k) => iuiVec3(triangles[i + k], triangles[i + k + 1], triangles[i + k + 2]));
      sum += iuiVec3Dot(p[0]!, iuiVec3Cross(p[1]!, p[2]!)) / 6;
    }
    near(sum, expected, tolerance + 0.01);
  }
  assert.throws(() => iuiExtrudeGeometry("M0 0L9 0L9 9L0 9ZM3 3L3 6L6 6L6 3Z", 2));
});

const pixel = (stage: IuiStage, x: number, y: number) => {
  const { data, width } = stage.toPixels();
  return [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
};

test("near things cover far things and back faces stay hidden", () => {
  const front = new IuiMesh({ geometry: iuiPlaneGeometry(40, 40), fill: "#ff0000", lit: false, z: 50 });
  const back = new IuiMesh({ geometry: iuiPlaneGeometry(60, 60), fill: "#0000ff", lit: false });
  const view = new IuiSpaceView({ width: 100, height: 100, children: [front, back] });
  const stage = new IuiStage({ width: 100, height: 100 }).add(view) as IuiStage;
  assert.deepEqual(pixel(stage, 50, 50), [255, 0, 0, 255]);
  assert.deepEqual(pixel(stage, 75, 50), [0, 0, 255, 255]);
  assert.equal(view.pickNode({ x: 50, y: 50 }), front);
  assert.equal(view.pickNode({ x: 75, y: 50 }), back);
  front.z = -50;
  assert.deepEqual(pixel(stage, 50, 50), [0, 0, 255, 255]);
  back.layer = -1;
  assert.deepEqual(pixel(stage, 50, 50), [255, 0, 0, 255]);
  view.world.clear();
  view.world.add(new IuiMesh({ geometry: iuiBoxGeometry(40), rotateX: 30, rotateY: 40, scaleX: -1 }));
  assert.equal(stage.toSvg().match(/<path/g)!.length, 3 * 2 + 1);
});

test("things behind the camera never appear", () => {
  const view = new IuiSpaceView({ width: 100, height: 100 });
  const stage = new IuiStage({ width: 100, height: 100 }).add(view) as IuiStage;
  view.world.add(new IuiMesh({ geometry: iuiPlaneGeometry(50, 50), z: 900 }), new IuiSprite({ z: 900, content: new IuiEllipse({ radius: 9, fill: "red" }) }));
  assert.equal(stage.toPixels().data.some((n) => n > 0), false);
  view.world.clear();
  view.world.add(new IuiSpaceLine({ points: [iuiVec3(0, 0, 0), iuiVec3(0, 100, 5000)], stroke: "#f00", strokeWidth: 4 }));
  assert.ok(pixel(stage, 50, 80)[3]! > 200);
  assert.equal(pixel(stage, 50, 30)[3], 0);
});

test("light brightens the side it falls on", () => {
  const plane = new IuiMesh({ geometry: iuiPlaneGeometry(90, 90), fill: "#ffffff" });
  const view = new IuiSpaceView({ width: 20, height: 20, children: [plane], light: iuiVec3(0, 0, 1), ambient: 0 });
  const stage = new IuiStage({ width: 20, height: 20 }).add(view) as IuiStage;
  assert.equal(pixel(stage, 10, 10)[0], 255);
  plane.rotateY = 60;
  near(pixel(stage, 10, 10)[0]!, 188, 1);
  plane.rotateY = 180;
  assert.equal(pixel(stage, 10, 10)[0], 255);
});

test("changes in space ask the stage for a frame and timelines drive them", () => {
  const scheduler = new IuiScheduler({ source: iuiManualSource() });
  const mesh = new IuiMesh({ geometry: iuiBoxGeometry(10) });
  const view = new IuiSpaceView({ children: [new IuiSpaceGroup({ children: [mesh] })] });
  let changes = 0;
  view.changed = () => void changes++;
  new IuiTimeline({ scheduler }).to(mesh, { rotateY: 90 }, { duration: 100, ease: "linear" }).seek(50);
  assert.equal(mesh.rotateY, 45);
  view.camera.x = 5;
  assert.ok(changes >= 2);
  const dot = new IuiEllipse({ radius: 4 });
  view.world.add(new IuiSprite({ content: dot }));
  changes = 0;
  dot.radius = 5;
  assert.ok(changes > 0);
});

test("layouts place items evenly and face them outward", () => {
  const ring = iuiRingLayout(100);
  const placed = Array.from({ length: 8 }, (_, i) => ring(i, 8));
  near(placed[0]!.z, 0);
  const [a, b] = [placed[0]!, placed[1]!];
  const radius = 100 / (2 * Math.tan(Math.PI / 8));
  near(Math.hypot(b.x - a.x, b.z - a.z), 2 * radius * Math.sin(Math.PI / 8));
  for (let i = 0; i < 30; i++) {
    const spot = iuiBallLayout(50)(i, 30);
    near(Math.hypot(spot.x, spot.y, spot.z), 50, 1e-6);
    const facing = iuiMatrix4Apply(turnBy(spot.rotateX, spot.rotateY, 0), iuiVec3(0, 0, 50));
    nearVec(facing, spot, 1e-5);
  }
  const flow = iuiFlowLayout(1);
  assert.deepEqual([flow(1, 3).x, flow(1, 3).rotateY, flow(0, 3).x, flow(2, 3).rotateY], [0, 0, -140, -55]);
});

test("orbiting drags, coasts, zooms and stays within limits", () => {
  const scheduler = new IuiScheduler({ source: iuiManualSource() });
  const camera = new IuiCamera({ perspective: 400 });
  const orbit = new IuiOrbit(camera, { scheduler, speed: 0.5 });
  nearVec(camera.position, iuiVec3(0, 0, 400));
  orbit.press(1, 0, 0, 0);
  for (let i = 1; i <= 5; i++) orbit.move(1, i * 10, i * 200, i * 10);
  near(orbit.yaw.value, -25);
  assert.equal(orbit.pitch.value, 89);
  assert.ok(camera.y < -390);
  orbit.release(1, 52);
  for (let i = 0; i < 300; i++) scheduler.step(16);
  assert.ok(orbit.yaw.value < -30);
  assert.ok(orbit.pitch.value <= 89.001);
  orbit.zoomBy(100);
  for (let i = 0; i < 300; i++) scheduler.step(16);
  near(orbit.distance.value, 200, 0.01);
  orbit.press(1, 0, 0, 9000);
  orbit.press(2, 100, 0, 9000);
  orbit.move(2, 50, 0, 9010);
  near(orbit.distance.value, 400, 0.01);
  orbit.dispose();
  assert.ok(scheduler.isIdle);
});
