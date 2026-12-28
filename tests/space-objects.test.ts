import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom } from "../src/core/index.ts";
import { IuiEllipse, IuiRect, IuiStage } from "../src/scene2d/index.ts";
import {
  IuiCamera,
  IuiMesh,
  IuiParticles,
  IuiSpaceGroup,
  IuiSpaceView,
  IuiSprite,
  IuiSwarm,
  iuiBallLayout,
  iuiBoxGeometry,
  iuiExtrudeGeometry,
  iuiPickSpace,
  iuiPlaneGeometry,
  iuiSphereGeometry,
  iuiSpray,
  iuiSurfaceGeometry,
  iuiTorusGeometry,
} from "../src/spatial3d/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("every corner of a built-in solid has a place on the texture", () => {
  for (const geometry of [iuiPlaneGeometry(4, 4, 3, 2), iuiBoxGeometry(4), iuiSphereGeometry(4), iuiTorusGeometry(4, 1), iuiExtrudeGeometry("M0 0H10V5H0Z", 3), iuiSurfaceGeometry((u, v) => ({ x: u, y: v, z: 0 }), 3, 3)]) {
    assert.deepEqual(geometry.spots!.map((spots) => spots.length), geometry.faces.map((face) => face.length));
    assert.ok(geometry.spots!.flat().every(({ x, y }) => x >= 0 && x <= 1.0001 && y >= 0 && y <= 1.0001));
  }
});

test("what is picked is what is painted", () => {
  const random = new IuiRandom(9);
  for (let round = 0; round < 40; round++) {
    const colors = ["#f00", "#0f0", "#00f", "#ff0"];
    const camera = new IuiCamera({ perspective: random.range(200, 900), x: random.range(-90, 90), y: random.range(-90, 90), zoom: random.range(0.6, 1.5), flat: round % 5 === 0 });
    const solids = colors.map((fill, i) => {
      const any = (reach: number) => random.range(-reach, reach);
      const geometry = [iuiBoxGeometry(50, 30, 20), iuiSphereGeometry(20, 12, 8), iuiPlaneGeometry(50, 50), iuiTorusGeometry(20, 6, 16, 8)][i]!;
      // Apart from each other, where painting from far to near is exact.
      return new IuiMesh({ geometry, fill, lit: false, x: (i % 2) * 90 - 45, y: (i >> 1) * 80 - 40, z: any(30), rotateX: any(180), rotateY: any(180), rotateZ: any(180), scaleX: i % 2 ? 1 : -1 });
    });
    const view = new IuiSpaceView({ width: 200, height: 160, camera, children: solids });
    const stage = new IuiStage({ width: 200, height: 160 });
    stage.add(view);
    const { data } = stage.toPixels();
    const at = (x: number, y: number) => [...data.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 4)];
    for (let i = 0; i < 60; i++) {
      const [x, y] = [random.int(2, 197), random.int(2, 157)];
      // Away from edges, where colours are mixed.
      const around = [at(x, y), at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].map(String);
      if (new Set(around).size > 1) continue;
      const hit = view.pickSpot({ x: x + 0.5, y: y + 0.5 });
      const [r, g, b, a] = at(x, y);
      const wanted = a === 0 ? null : colors.indexOf(`#${[r, g, b].map((value) => (value ? "f" : "0")).join("")}`);
      assert.equal(hit ? solids.indexOf(hit.node as IuiMesh) : null, wanted, `round ${round} at ${x} ${y}`);
      if (!hit) continue;
      const seen = camera.project(hit.point)!;
      near(seen.x + 100, x + 0.5, 1e-3);
      near(seen.y + 80, y + 0.5, 1e-3);
    }
  }
});

test("a hit tells the face, the place on the texture and the way the surface looks", () => {
  const mesh = new IuiMesh({ geometry: iuiPlaneGeometry(100, 100), scaleX: 2 });
  const world = new IuiSpaceGroup({ children: [mesh] });
  const hit = iuiPickSpace(world, new IuiCamera(), { x: 50, y: -25 })!;
  near(hit.spot!.x, 0.75);
  near(hit.spot!.y, 0.25);
  assert.deepEqual([hit.face, hit.member, Math.round(hit.distance)], [0, null, 802]);
  near(hit.normal.z, 1);
  // From behind, a flat thing can still be met, a closed one never from inside.
  mesh.rotateY = 180;
  near(iuiPickSpace(world, new IuiCamera(), { x: 0, y: 0 })!.normal.z, 1);
  mesh.geometry = iuiBoxGeometry(4000);
  assert.equal(iuiPickSpace(world, new IuiCamera(), { x: 0, y: 0 }), null);
  mesh.scaleX = 0;
  assert.equal(iuiPickSpace(world, new IuiCamera(), { x: 0, y: 0 }), null);
});

test("layers, swarms and sprites are picked too", () => {
  const swarm = new IuiSwarm({ geometry: iuiBoxGeometry(10), count: 3, place: (i) => ({ x: i * 40 - 40, ...(i === 1 ? { opacity: 0 } : {}) }) });
  const label = new IuiSprite({ content: new IuiEllipse({ radius: 5, fill: "#000" }), x: 40, z: 100, layer: -1 });
  const world = new IuiSpaceGroup({ children: [swarm, label] });
  const pick = (x: number) => iuiPickSpace(world, new IuiCamera(), { x, y: 0 });
  assert.deepEqual([pick(-40)?.member, pick(0), pick(40)?.node === swarm], [0, null, true]);
  label.layer = 0;
  assert.equal(pick(43)?.node, label);
  assert.equal(iuiPickSpace(world, new IuiCamera(), { x: 43, y: 0 }, { sprites: false })?.node, swarm);
});

test("solids in a scene hear about the pointer", () => {
  const stage = new IuiStage({ width: 200, height: 100 });
  const [left, right] = [-50, 50].map((x) => new IuiMesh({ geometry: iuiBoxGeometry(40), x })) as [IuiMesh, IuiMesh];
  const pair = new IuiSpaceGroup({ children: [left, right] });
  stage.add(new IuiSpaceView({ width: 200, height: 100, children: [pair] }));
  const log: string[] = [];
  const name = (node: unknown) => (node === left ? "left" : node === right ? "right" : "pair");
  for (const node of [left, right, pair]) for (const type of ["enter", "leave", "click"] as const) node.on(type, (event) => void log.push(`${type} ${name(event.current)}`));
  const input = (x: number) => ({ id: 1, x, y: 50, time: 0, button: 0 });
  stage.pointer.move(input(50));
  stage.pointer.move(input(150));
  stage.pointer.move(input(100));
  assert.deepEqual(log.splice(0), ["enter pair", "enter left", "leave left", "enter right", "leave right", "leave pair"]);
  stage.pointer.down(input(50));
  stage.pointer.up(input(50));
  assert.deepEqual(log.splice(0), ["enter pair", "enter left", "click left", "click pair"]);
  // A press that ends somewhere else turned the scene and is no click.
  stage.pointer.down(input(40));
  stage.pointer.up(input(60));
  assert.deepEqual(log, []);
});

test("a swarm follows its data and any layout", () => {
  const swarm = new IuiSwarm({ geometry: iuiBoxGeometry(2), count: 50, place: iuiBallLayout(40) });
  assert.equal(swarm.members.length, 50);
  assert.equal(swarm.members, swarm.members);
  for (const { matrix } of swarm.members) near(Math.hypot(matrix[12]!, matrix[13]!, matrix[14]!), 40);
  swarm.place = (i, count, time) => ({ x: i * time, scale: 2, fill: count > 1 ? "#f00" : "#000" });
  swarm.time = 3;
  assert.deepEqual([swarm.members[2]!.matrix[12], swarm.members[2]!.matrix[0], swarm.members[2]!.fill], [6, 2, "#f00"]);
  swarm.count = 0;
  assert.equal(swarm.members.length, 0);
  swarm.count = 1.5;
  assert.throws(() => swarm.members, /whole number/);
});

test("particles depend only on seed and time", () => {
  const options = { rate: 50, burst: 10, duration: 1000, life: [500, 900] as const, speed: [10, 60] as const, gravity: { x: 0, y: 100, z: 0 }, drag: 0.5, area: { x: 10, y: 0, z: 10 }, spread: 40, colors: ["#f00", "#0f0"], seed: "rain" };
  const spray = iuiSpray(options);
  const forward = [0, 100, 450, 999, 1400, 1899, 1900].map((time) => JSON.stringify(spray(time)));
  const backward = [1900, 1899, 1400, 999, 450, 100, 0].map((time) => JSON.stringify(iuiSpray(options)(time))).reverse();
  assert.deepEqual(forward, backward);
  assert.equal(spray(0).length, 11);
  assert.equal(spray(1900).length, 0);
  assert.equal(spray(-1).length, 0);
  // Every one flies on without a jump.
  let before = new Map(spray(0).map((particle) => [particle.index, particle]));
  for (let time = 5; time < 1900; time += 5) {
    const now = new Map(spray(time).map((particle) => [particle.index, particle]));
    for (const [index, { x, y, z, color }] of now) {
      const last = before.get(index);
      if (!last) continue;
      assert.equal(color, last.color);
      assert.ok(Math.hypot(x - last.x, y - last.y, z - last.z) < 1);
    }
    before = now;
  }
  const still = iuiSpray({ burst: 1, life: 1000, speed: 100, spread: 0, direction: { x: 1, y: 0, z: 0 }, gravity: { x: 0, y: 10, z: 0 } })(500)[0]!;
  near(still.x, 50);
  near(still.y, 1.25);
  assert.equal(iuiSpray()(100).length, 0);
  assert.throws(() => iuiSpray({ rate: 1e9 }), /at most/);
  assert.throws(() => iuiSpray({ rate: 1, life: 0 }), /life/);
  assert.throws(() => iuiSpray({ rate: 1, colors: [] }), /color/);
  const cloud = new IuiParticles({ spray: { burst: 5 }, time: 10 });
  assert.equal(cloud.particles.length, 5);
  cloud.spray = { burst: 7 };
  assert.equal(cloud.particles.length, 7);
});

test("a texture is painted without a browser", () => {
  const stage = new IuiStage({ width: 100, height: 100 });
  const picture = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
  const mesh = new IuiMesh({ geometry: iuiPlaneGeometry(80, 80), texture: picture, lit: false });
  stage.add(new IuiSpaceView({ width: 100, height: 100, children: [mesh] }), new IuiRect({ width: 1, height: 1 }));
  const at = (x: number) => [...stage.toPixels().data.slice((50 * 100 + x) * 4, (50 * 100 + x) * 4 + 4)];
  assert.deepEqual([at(20), at(80), at(5)[3]], [[255, 0, 0, 255], [0, 0, 255, 255], 0]);
  mesh.rotateY = 180;
  assert.deepEqual(at(20), [0, 0, 255, 255]);
  // The picture itself is written into a drawing once, however many pieces show it.
  mesh.rotateY = 50;
  assert.equal(stage.toSvg().match(/data:image/g)!.length, 1);
  // Straight lines stay straight in perspective: the middle of the picture is the middle of the plane.
  mesh.assign({ rotateY: 60, z: 0 });
  const edge = Array.from({ length: 100 }, (_, x) => x).find((x) => at(x)[3] === 255 && at(x)[1] === 0 && at(x)[2]! > at(x)[0]!)!;
  near(edge, 50, 1.5);
});
