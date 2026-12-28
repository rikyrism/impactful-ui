import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runCli } from "../scripts/commands.ts";

let folder = "";
let scene = "";
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "iui-cli-"));
  scene = join(folder, "scene.mjs");
  await writeFile(
    scene,
    `export default ({ IuiStage, IuiRect, IuiTimeline }) => {
      const stage = new IuiStage({ width: 40, height: 20, background: "#fff" });
      const box = new IuiRect({ width: 10, height: 10, fill: "#e11d48" });
      stage.add(box);
      return { stage, timeline: new IuiTimeline().to(box, { x: 30 }, { duration: 200 }) };
    };`,
  );
});
after(() => rm(folder, { recursive: true, force: true }));

const data = async (...args: string[]) => {
  const { output, code } = await runCli([...args, "--json"]);
  assert.equal(code, 0, output);
  return JSON.parse(output);
};

test("commands answer with the same facts as the library", async () => {
  const spring = await data("physics", "spring", "--duration", "400", "--bounce", "0");
  assert.equal(spring.overshoot, 0);
  assert.match(spring.css.easing, /^linear\(/);
  assert.equal((await data("physics", "throw", "--velocity", "1000", "--max", "50")).target, 50);
  assert.equal((await data("timeline", "ease", "linear")).samples[5], 0.5);
  assert.deepEqual(await data("timeline", "stagger", "--count", "3", "--step", "50", "--from", "last"), [100, 50, 0]);
  assert.equal((await data("vector", "path", "M0 0H10V10H0Z")).length, 40);
  assert.equal((await data("vector", "path", await data("vector", "combine", "union", "M0 0H10V10H0Z", "M5 0H15V10H5Z"))).area, 150);
  assert.equal((await data("vector", "path", await data("vector", "offset", "M0 0H10V10H0Z", "--by", "-2"))).area, 36);
  assert.equal((await data("vector", "morph", "M0 0H10", "M0 10H10", "--steps", "3")).length, 3);
  assert.equal((await data("spatial3d", "layout", "ring", "--count", "6")).length, 6);
  assert.ok(Math.abs((await data("math-anim", "integrate", "x^2", "--from", "0", "--to", "3")) - 9) < 1e-6);
  assert.ok(Math.abs((await data("math-anim", "integrate", "x", "--from", "-2", "--to", "-1")) + 1.5) < 1e-9);
  assert.match((await runCli(["math-anim", "plot", "1/x"])).output, /^<svg/);
  assert.match((await runCli(["craft", "theme", "--accent", "#0f766e"])).output, /--iui-accent/);
  assert.equal((await runCli(["craft", "contrast", "#999", "#fff"])).code, 2);
});

test("scenes become files, and twice the same ones", async () => {
  const out = (name: string) => join(folder, name);
  for (const name of ["a.gif", "b.gif"]) assert.equal((await runCli(["export", "gif", scene, "--out", out(name), "--fps", "10"])).code, 0);
  const [a, b] = await Promise.all([readFile(out("a.gif")), readFile(out("b.gif"))]);
  assert.equal(a.subarray(0, 6).toString("latin1"), "GIF89a");
  assert.ok(a.equals(b));
  assert.match((await runCli(["export", "frames", scene, "--out", out("frames"), "--fps", "10"])).output, /wrote 2 frames/);
  assert.match((await runCli(["export", "sprites", scene, "--out", out("sheet"), "--fps", "10"])).output, /sprite\.css/);
  assert.equal((await runCli(["scene2d", "render", scene, "--out", out("still.svg"), "--time", "200"])).code, 0);
  assert.match(await readFile(out("still.svg"), "utf8"), /^<svg/);
  assert.equal((await runCli(["scene2d", "render", scene, "--out", out("still.png")])).code, 0);
  assert.match((await runCli(["timeline", "check", scene])).output, /without jumps/);
});

test("the audit reads folders and reports through its exit code", async () => {
  const [bad, config] = [join(folder, "bad.css"), join(folder, "config.json")];
  await writeFile(bad, ".a { font-size: 8px }");
  await writeFile(config, JSON.stringify({ rules: { "text-tiny": "off" } }));
  assert.equal((await runCli(["audit", folder])).code, 2);
  assert.equal((await runCli(["audit", bad, "--config", config])).code, 0);
  assert.match((await runCli(["audit", bad, "--format", "sarif"])).output, /"2\.1\.0"/);
  await writeFile(config, "{");
  assert.equal((await runCli(["audit", bad, "--config", config])).code, 1);
});

test("wrong use is explained and never looks like success", async () => {
  for (const args of [["nope"], ["physics", "nope"], ["constructor"], ["physics", "constructor"], ["physics", "spring", "--nope", "1"], ["physics", "spring", "--duration", "abc"], ["physics", "spring", "toString"], ["timeline", "ease"], ["timeline", "ease", "nope"], ["export", "gif", "missing.js", "--out", "x.gif"], ["audit", "missing"], ["vector", "path"], ["scene2d", "render", scene, "--out", "x.bmp"], ["craft", "contrast", "nope", "#fff"], ["timeline", "eases", "extra"]]) {
    const { code, isError, output } = await runCli(args);
    assert.deepEqual([code, isError], [1, true], args.join(" "));
    assert.doesNotMatch(output, /\n\s+at /, args.join(" "));
  }
  for (const args of [[], ["help"], ["physics"], ["physics", "--help"], ["--version"]]) assert.equal((await runCli(args)).code, 0);
});

test("the program itself sets the exit code", async () => {
  const run = (...args: string[]) => new Promise<number>((done) => execFile(process.execPath, ["scripts/cli.ts", ...args], (error) => done(error ? Number(error.code) : 0)));
  assert.deepEqual(await Promise.all([run("version"), run("nope"), run("craft", "contrast", "#999", "#fff")]), [0, 1, 2]);
});
