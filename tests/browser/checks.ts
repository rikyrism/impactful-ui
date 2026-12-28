import { StrictMode, createElement as h, useState } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { IuiMotionGuard, iuiMotionGuard } from "../../src/craft/index.ts";
import * as iui from "../../src/index.ts";
import * as r from "../../src/react/index.ts";

const checks: { name: string; run: () => unknown }[] = [];
const check = (name: string, run: () => unknown) => void checks.push({ name, run });
const shots: Record<string, string> = {};

function near(actual: number, expected: number, tolerance: number, what = "value"): void {
  if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${what} is ${actual}, not within ${tolerance} of ${expected}`);
}
function equal(actual: unknown, expected: unknown, what = "value"): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what} is ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
}
const frame = () => new Promise<number>((done) => requestAnimationFrame(done));
const frames = async (count: number) => {
  for (let i = 0; i < count; i++) await frame();
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(test: () => boolean, what: string, limit = 3000): Promise<void> {
  const start = performance.now();
  while (!test()) {
    if (performance.now() - start > limit) throw new Error(`${what} did not happen within ${limit}ms`);
    await frame();
  }
}

/** Fresh place on the page for one check. */
function room(html = ""): HTMLElement {
  const element = document.createElement("div");
  element.style.cssText = "position:absolute;left:0;top:0;width:600px";
  element.innerHTML = html;
  document.body.replaceChildren(element);
  return element;
}

const press = (target: Element, type: string, x: number, y: number, extra: PointerEventInit = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: 0, clientX: x, clientY: y, ...extra }));

/** Mean difference per channel, 0 to 255, over what is seen on white. */
function difference(a: Uint8ClampedArray, b: Uint8ClampedArray): { mean: number; far: number } {
  equal(a.length, b.length, "picture size");
  let [sum, far] = [0, 0];
  for (let i = 0; i < a.length; i += 4) {
    let most = 0;
    for (let c = 0; c < 3; c++) {
      const seen = (d: Uint8ClampedArray) => (d[i + c]! * d[i + 3]!) / 255 + 255 - d[i + 3]!;
      most = Math.max(most, Math.abs(seen(a) - seen(b)));
    }
    sum += most;
    if (most > 40) far++;
  }
  return { mean: sum / (a.length / 4), far: far / (a.length / 4) };
}

const SIZE = { width: 240, height: 180 };
function scene(): iui.IuiStage {
  const stage = new iui.IuiStage({ ...SIZE, background: "#fffaf0" });
  const picture = { width: 2, height: 2, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 128]) };
  stage.add(
    new iui.IuiRect({ x: 10, y: 10, width: 70, height: 50, radius: 12, fill: { type: "linear", from: { x: 0, y: 0 }, to: { x: 70, y: 50 }, stops: [{ at: 0, color: "#0f766e" }, { at: 1, color: "#fde047" }] } }),
    new iui.IuiEllipse({ x: 130, y: 40, radiusX: 34, radiusY: 24, rotation: 25, fill: { type: "radial", center: { x: 0, y: 0 }, radius: 34, stops: [{ at: 0, color: "#fff" }, { at: 1, color: "#be123c" }] }, stroke: "#111", strokeWidth: 3 }),
    new iui.IuiStar({ x: 200, y: 40, points: 5, radius: 28, fill: "#7c2d12", blend: "multiply" }),
    new iui.IuiPathShape({ path: "M10 90 C40 60 70 150 110 90", stroke: "#1d4ed8", strokeWidth: 7, cap: "round", dash: [14, 10], fill: null } as never),
    new iui.IuiGroup({
      x: 130,
      y: 80,
      opacity: 0.5,
      clip: iui.IuiPath.parse("M0 0H60V60H0Z"),
      children: [new iui.IuiRect({ width: 50, height: 50, fill: "#f00" }), new iui.IuiRect({ x: 25, y: 25, width: 50, height: 50, fill: "#00f" })],
    }),
    new iui.IuiImage({ x: 205, y: 90, width: 30, height: 30, source: picture } as never),
    new iui.IuiRect({ x: 20, y: 130, width: 90, height: 30, rotation: -8, skew: 12, fill: "#15803d", opacity: 0.7, blend: "screen" }),
    new iui.IuiArc({ x: 200, y: 145, radius: 26, innerRadius: 12, from: -90, to: 150, fill: "#a21caf" }),
  );
  return stage;
}

check("canvas shows the same as the software renderer", () => {
  const stage = scene();
  const container = room();
  stage.mount(container, { renderer: "canvas", fit: "none", maxRatio: 1 });
  const canvas = container.querySelector("canvas")!;
  equal([canvas.width, canvas.height], [240, 180], "canvas size");
  shots.canvas = canvas.toDataURL();
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, 240, 180);
  const software = stage.toPixels();
  equal(software.skipped, [], "skipped");
  const { mean, far } = difference(data, software.data);
  near(mean, 0, 1.2, "mean difference");
  near(far, 0, 0.006, "share of pixels far off");
});

check("svg shows the same as the software renderer", async () => {
  const stage = scene();
  const container = room();
  stage.mount(container, { renderer: "svg", fit: "none" });
  if (!container.querySelector("svg path, svg rect")) throw new Error("the svg is empty");
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stage.toSvg())}`;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), SIZE);
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  shots.svg = canvas.toDataURL();
  const { mean, far } = difference(context.getImageData(0, 0, 240, 180).data, stage.toPixels().data);
  near(mean, 0, 1.5, "mean difference");
  near(far, 0, 0.012, "share of pixels far off");
});

check("a mounted stage redraws once after a change and stays quiet otherwise", async () => {
  const stage = new iui.IuiStage({ width: 20, height: 20 });
  const box = new iui.IuiRect({ width: 20, height: 20, fill: "#f00" });
  stage.add(box);
  const container = room();
  stage.mount(container, { fit: "none", maxRatio: 1 });
  const context = container.querySelector("canvas")!.getContext("2d")!;
  let clears = 0;
  const clear = context.clearRect.bind(context);
  context.clearRect = (...args) => (clears++, clear(...args));
  await frames(3);
  const before = clears;
  box.fill = "#00f";
  box.x = 1;
  box.x = 0;
  await frames(4);
  equal([...context.getImageData(5, 5, 1, 1).data], [0, 0, 255, 255], "colour");
  if (clears - before > 1) throw new Error(`drew ${clears - before} times`);
  stage.unmount();
  equal(container.childElementCount, 0, "children after unmount");
});

check("pointer events reach the shape below them", async () => {
  const stage = new iui.IuiStage({ width: 100, height: 100 });
  const box = new iui.IuiRect({ x: 50, y: 50, width: 40, height: 40, fill: "#f00", interactive: true });
  stage.add(box);
  const container = room();
  container.style.width = "200px";
  stage.mount(container);
  const canvas = container.querySelector("canvas")!;
  near(canvas.getBoundingClientRect().width, 200, 0.5, "width");
  let clicks = 0;
  box.on("click" as never, () => clicks++);
  const fire = (type: string, x: number, y: number) => canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, bubbles: true }));
  fire("pointerdown", 140, 140);
  fire("pointerup", 140, 140);
  fire("pointerdown", 20, 20);
  fire("pointerup", 20, 20);
  equal(clicks, 1, "clicks");
});

check("text on canvas is measured as the browser draws it", () => {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = "400 20px sans-serif";
  const font = { family: "sans-serif", size: 20 };
  near(iui.iuiMeasureText("Halo dunia, WAVE", font), context.measureText("Halo dunia, WAVE").width, 0.01, "width");
  equal(iui.iuiLayoutText("one two three four", font, { maxWidth: 80 }).every(({ width }) => width <= 80), true, "lines fit");
});

const turned = { x: 40, y: -20, z: 60, rotateX: 25, rotateY: -35, rotateZ: 15 };
check("css space puts elements where the camera sees them", async () => {
  const host = room();
  Object.assign(host.style, { width: "400px", height: "300px" });
  const camera = new iui.IuiCamera({ perspective: 700, x: 90, y: -50, targetX: 10 });
  const space = new iui.IuiCssSpace(host, camera);
  const element = document.createElement("div");
  Object.assign(element.style, { width: "120px", height: "80px" });
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
    const dot = document.createElement("i");
    dot.style.cssText = `position:absolute;width:0;height:0;left:${x! * 100}%;top:${y! * 100}%`;
    element.append(dot);
    return { dot, x: x! * 120 - 60, y: y! * 80 - 40, z: 0 };
  });
  const world = new iui.IuiSpaceGroup({ rotateY: 20, scale: 1.2 });
  const node = new iui.IuiSpaceNode(turned);
  world.add(node);
  space.attach(element, node);
  space.update();
  for (const { dot, ...point } of corners) {
    const seen = camera.project(iui.iuiMatrix4Apply(node.worldMatrix, point))!;
    const box = dot.getBoundingClientRect();
    near(box.x, 200 + seen.x, 0.1, "x");
    near(box.y, 150 + seen.y, 0.1, "y");
  }
  space.dispose();
  equal(host.contains(element), false, "attached after dispose");
});

check("webgl covers the same pixels as the painter", () => {
  const camera = new iui.IuiCamera({ perspective: 600, x: 60, y: -80 });
  const view = new iui.IuiSpaceView({ width: 200, height: 200, camera });
  view.world.add(new iui.IuiMesh({ geometry: iui.iuiBoxGeometry(80, 60, 70), ...turned, x: 0, y: 0, z: 0, fill: "#d97706" }));
  const stage = new iui.IuiStage({ width: 200, height: 200, background: "#ffffff" });
  stage.add(view);
  const canvas = Object.assign(document.createElement("canvas"), { width: 200, height: 200 });
  canvas.style.cssText = "width:200px;height:200px";
  room().append(canvas);
  const space = new iui.IuiWebglSpace(canvas, view.world, camera);
  space.render();
  const flat = Object.assign(document.createElement("canvas"), { width: 200, height: 200 });
  const context = flat.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(canvas, 0, 0, 200, 200);
  shots.webgl = canvas.toDataURL();
  const { mean, far } = difference(context.getImageData(0, 0, 200, 200).data, stage.toPixels().data);
  space.dispose();
  near(mean, 0, 6, "mean difference");
  near(far, 0, 0.02, "share of pixels far off");
});

check("timelines move page elements and put them back", () => {
  const box = room('<div id="b" style="width:100px;height:50px;transform:rotate(10deg);color:rgb(255,0,0)"></div>').firstElementChild as HTMLElement;
  const before = box.getAttribute("style");
  const timeline = new iui.IuiTimeline({ defaults: { ease: "linear" } }).to(box, { x: 100, opacity: 0, color: "#0000ff", width: 200 }, { duration: 1000 });
  timeline.seek(500);
  const style = getComputedStyle(box);
  equal(style.opacity, "0.5", "opacity");
  equal(style.width, "150px", "width");
  near(new DOMMatrix(style.transform).e, 50, 0.01, "x");
  near(new DOMMatrix(style.transform).b, Math.sin(Math.PI / 18), 1e-4, "own turn");
  timeline.revert();
  const tidy = (text: string | null) => text!.replace(/\s|;$/g, "").split(";").sort();
  equal(tidy(box.getAttribute("style")), tidy(before), "style after revert");
});

check("timelines play in real time", async () => {
  const target = { x: 0 };
  const timeline = new iui.IuiTimeline().to(target, { x: 1 }, { duration: 150 });
  const start = performance.now();
  timeline.play();
  equal(await timeline.finished, true, "completed");
  near(performance.now() - start, 150, 60, "time");
  equal(target.x, 1);
});

check("css easings are accepted by the browser", () => {
  for (const name of iui.iuiEaseNames()) {
    let css = "";
    try {
      css = iui.iuiEaseToCss(name);
    } catch {
      css = iui.iuiEaseToCss(iui.iuiResolveEase(name));
    }
    if (!CSS.supports("transition-timing-function", css)) throw new Error(`${name}: ${css}`);
  }
  const style = document.createElement("style");
  style.textContent = iui.iuiThemeCss({ accent: "#0f766e" });
  room().append(style);
  const root = getComputedStyle(document.documentElement);
  if (root.getPropertyValue("--iui-accent").trim() === "") throw new Error("the theme sets no accent");
});

/** Scheduler that only moves when told to. */
const manual = () => {
  const source = iui.iuiManualSource();
  return { scheduler: new iui.IuiScheduler({ source, maxDelta: 1e6 }), source };
};
const boxOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};
const sameBox = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>, what: string, tolerance = 0.1) => {
  for (const key of ["x", "y", "width", "height"] as const) near(a[key], b[key], tolerance, `${what} ${key}`);
};

check("layout moves start at the old place and end at the new one", async () => {
  const root = room(`<style>.p{position:absolute;left:10px;top:10px;width:100px;height:80px;border-radius:10px}.p.on{left:200px;top:150px;width:300px;height:120px}
    .c{position:absolute;left:10px;top:10px;width:40px;height:20px;transform:rotate(90deg) translate(3px,5px);transform-origin:0 0;transition:transform 1s}.on .c{left:200px;top:60px;width:80px}</style><div class="p"><div class="c"></div></div>`);
  const [parent, child] = [root.querySelector<HTMLElement>(".p")!, root.querySelector<HTMLElement>(".c")!];
  const before = [boxOf(parent), boxOf(child)];
  const { scheduler } = manual();
  const done = iui.iuiFlip([child, parent], () => parent.classList.add("on"), { duration: 100, ease: "linear", scheduler });
  await Promise.resolve().then(() => {}).then(() => {});
  sameBox(boxOf(parent), before[0]!, "parent at the start");
  sameBox(boxOf(child), before[1]!, "child at the start");
  scheduler.step(50);
  near(parent.getBoundingClientRect().width, 200, 0.5, "parent halfway");
  scheduler.step(60);
  await done;
  equal([parent.style.transform, child.style.transform, child.style.transition, parent.style.borderRadius], ["", "", "", ""], "styles afterwards");
  near(parent.getBoundingClientRect().width, 300, 0.01, "parent at the end");
});

check("a new element takes over from the old one with the same key", async () => {
  const root = room('<div data-iui-key="a" style="position:absolute;left:0;top:0;width:50px;height:50px"></div>');
  const { scheduler } = manual();
  const done = iui.iuiFlip(() => root.querySelectorAll<HTMLElement>("[data-iui-key]"), () => void (root.innerHTML = '<div data-iui-key="a" style="position:absolute;left:300px;top:0;width:100px;height:50px"></div>'), { duration: 100, scheduler });
  await Promise.resolve().then(() => {}).then(() => {});
  sameBox(boxOf(root.firstElementChild!), { x: 0, y: 0, width: 50, height: 50 }, "start");
  scheduler.step(200);
  await done;
  equal(boxOf(root.firstElementChild!).x, 300, "end");
});

check("boxes open and close by height, also when turned around", async () => {
  const box = room('<div hidden style="padding:10px;border:0"><div style="height:80px"></div></div>').firstElementChild as HTMLElement;
  const { scheduler } = manual();
  const options = { duration: 100, ease: "linear" as const, scheduler };
  void iui.iuiExpand(box, true, options);
  near(box.offsetHeight, 0, 1, "start");
  scheduler.step(50);
  near(box.offsetHeight, 50, 1, "halfway");
  const closing = iui.iuiExpand(box, false, options);
  near(box.offsetHeight, 50, 1, "after turning around");
  scheduler.step(200);
  await closing;
  equal([box.hidden, box.style.height, box.style.paddingTop, box.inert], [true, "", "10px", true], "closed");
  const opening = iui.iuiExpand(box, true, options);
  scheduler.step(200);
  await opening;
  equal([box.hidden, box.offsetHeight, box.inert], [false, 100, false], "open");
});

check("scrolling drives a timeline", async () => {
  const root = room('<div id="s" style="height:200px;overflow:auto;position:relative"><div style="height:500px"></div><div id="t" style="height:100px"></div><div style="height:500px"></div></div>');
  const [container, target] = [root.querySelector("#s")!, root.querySelector("#t")!];
  const state = { x: 0 };
  const timeline = new iui.IuiTimeline({ defaults: { ease: "linear" } }).to(state, { x: 100 }, { duration: 1000 });
  const link = iui.iuiScrollLink({ container, target });
  link.drive(timeline);
  equal(state.x, 0, "before");
  container.scrollTop = 450;
  await until(() => state.x !== 0, "the timeline moving");
  near(state.x, 50, 0.5, "middle");
  container.scrollTop = 900;
  await until(() => state.x > 99.9, "the end");
  link.dispose();
  container.scrollTop = 0;
  await frames(3);
  equal(state.x, 100, "after dispose");
});

check("visibility is reported when things come and go", async () => {
  const root = room('<div id="s" style="height:100px;overflow:auto"><div style="height:400px"></div><div id="t" style="height:300px"></div><div style="height:400px"></div></div>');
  const seen: string[] = [];
  const stop = iui.iuiWhenVisible(
    root.querySelector("#t")!,
    () => {
      seen.push("in");
      return () => void seen.push("out");
    },
  );
  await frames(4);
  equal(seen, [], "before");
  root.querySelector("#s")!.scrollTop = 450;
  await until(() => seen.length === 1, "entering");
  root.querySelector("#s")!.scrollTop = 0;
  await until(() => seen.length === 2, "leaving");
  equal(seen, ["in", "out"]);
  stop();
});

check("split text looks and reads the same, and comes back whole", () => {
  const root = room('<p style="width:220px;font:16px sans-serif;margin:0">Motion explains <b>what changed</b> and where it went, 你好 السلام.</p>');
  const paragraph = root.firstElementChild as HTMLElement;
  const [html, text, height, node] = [paragraph.innerHTML, paragraph.textContent, paragraph.offsetHeight, paragraph.firstChild];
  for (const by of ["word", "letter"] as const) {
    const split = iui.iuiSplitText(paragraph, by);
    equal(paragraph.firstElementChild!.textContent, text, "spoken text");
    equal(split.parts.map((part) => part.textContent).join(""), text!.replace(/\s/g, ""), "parts");
    if (split.lines().length < 2) throw new Error("no lines were found");
    near(paragraph.offsetHeight, height, 4, "height");
    split.revert();
    equal(paragraph.innerHTML, html, "content after revert");
    equal(paragraph.firstChild === node, true, "same text node");
  }
});

const pointer = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, bubbles: true, cancelable: true }));
check("elements follow the pointer and stay inside their frame", async () => {
  const root = room('<div id="f" style="width:300px;height:200px;position:relative"><div id="d" style="width:50px;height:50px"></div></div>');
  const element = root.querySelector<HTMLElement>("#d")!;
  let clicks = 0;
  element.addEventListener("click", () => clicks++);
  const drag = iui.iuiDragElement(element, { bounds: root.querySelector("#f")! });
  pointer(element, "pointerdown", 10, 10);
  pointer(window, "pointermove", 20, 10);
  pointer(window, "pointermove", 110, 60);
  near(drag.offset.x, 90, 0.01, "x while held");
  near(element.getBoundingClientRect().x, 90, 0.5, "place while held");
  pointer(window, "pointermove", 900, 60);
  if (drag.offset.x <= 250 || drag.offset.x > 500) throw new Error(`no give beyond the frame: ${drag.offset.x}`);
  pointer(window, "pointerup", 900, 60);
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  equal(clicks, 0, "clicks after a drag");
  await until(() => Math.abs(drag.offset.x - 250) < 0.01, "coming back to the edge");
  drag.dispose();
  equal(element.style.translate, "", "translate after dispose");
});

check("react hooks spring, build scenes and survive strict mode", async () => {
  const container = room();
  let go: (value: number) => void = () => {};
  let renders = 0;
  let setups = 0;
  function Demo() {
    const [target, setTarget] = useState(0);
    go = setTarget;
    renders++;
    const x = r.useIuiSpring(target, { duration: 100, bounce: 0 });
    const box = r.useIuiStyle<HTMLDivElement>(x, (value) => ({ width: value, opacity: 0.5 }));
    const { ref } = r.useIuiTimeline<HTMLElement>((timeline, root) => void timeline.to(root, { opacity: [0, 1] }, { duration: 50 }));
    return h("section", { ref }, h("div", { ...box, id: "box" }), h(r.IuiStage, { width: 40, height: 20, label: "Demo", setup: (stage: iui.IuiStage) => { setups++; stage.add(new iui.IuiRect({ width: 40, height: 20, fill: "#f00" })); return () => { setups--; }; } }));
  }
  const root = createRoot(container);
  root.render(h(StrictMode, null, h(Demo)));
  await until(() => container.querySelector("canvas") !== null, "the scene");
  await wait(120);
  const box = container.querySelector<HTMLElement>("#box")!;
  equal(box.style.width, "0px", "width at first");
  equal(getComputedStyle(container.querySelector("section")!).opacity, "1", "opacity after the timeline");
  equal([setups, container.querySelectorAll("canvas").length], [1, 1], "scenes");
  go(100);
  await frames(2);
  const before = renders;
  await until(() => box.style.width === "100px", "the spring arriving");
  equal(renders, before, "renders while moving");
  root.unmount();
  equal([setups, container.childElementCount], [0, 0], "left over");
});

check("react keeps leaving elements until they are gone", async () => {
  const container = room();
  let setOpen: (open: boolean) => void = () => {};
  let release: () => void = () => {};
  function Demo() {
    const [open, set] = useState(true);
    setOpen = set;
    const { isMounted, ref } = r.useIuiPresence<HTMLDivElement>(open, () => new Promise<void>((done) => (release = done)));
    return isMounted ? h("div", { ref, id: "p" }) : null;
  }
  const root = createRoot(container);
  root.render(h(StrictMode, null, h(Demo)));
  const element = () => container.querySelector<HTMLElement>("#p");
  await until(() => element() !== null, "mounting");
  setOpen(false);
  await until(() => element()?.dataset.iuiState === "leaving", "leaving");
  equal(element()!.inert, true, "inert");
  setOpen(true);
  await until(() => element()?.dataset.iuiState === "open", "coming back");
  release();
  await frames(3);
  equal(element() !== null, true, "still there after coming back");
  setOpen(false);
  await wait(50);
  release();
  await until(() => element() === null, "unmounting");
  setOpen(true);
  await until(() => element() !== null, "mounting again");
  root.unmount();
});

/** Loop that only moves when told to. */
const steady = () => new iui.IuiScheduler({ source: iui.iuiManualSource(), maxDelta: Infinity });
const boxes = (html: string) => [...room(html).children] as HTMLElement[];
const left = (element: Element) => element.getBoundingClientRect().left;
const touch = (target: EventTarget, type: string, x: number, y: number) =>
  target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, isPrimary: true, bubbles: true, cancelable: true, button: 0 }));

check("a flip that starts midway goes on from what is seen", async () => {
  const [a, b] = boxes('<div style="position:absolute;width:50px;height:50px;transition:transform .3s"></div>'.repeat(2)) as [HTMLElement, HTMLElement];
  const scheduler = steady();
  const options = { duration: 100, ease: "linear", scheduler } as const;
  const move = (x: number, ...elements: HTMLElement[]) => () => {
    for (const element of elements) element.style.left = `${x}px`;
  };
  const first = iui.iuiFlip([a, b], move(400, a, b), options);
  await frame();
  scheduler.step(50);
  void iui.iuiFlip([b], move(0, b), options);
  await frame();
  near(left(a), 200, 1, "the untouched one");
  near(left(b), 200, 1, "start of the way back");
  scheduler.step(25);
  near(left(b), 150, 1, "a quarter of the way back");
  scheduler.step(24);
  near(left(a), 396, 2, "the untouched one near its end");
  scheduler.step(100);
  await first;
  equal([left(a), left(b), a.style.transform, a.style.transition], [400, 0, "", "transform 0.3s"], "end");
});

check("flips fade in what was hidden and end with their scope", async () => {
  const [hidden] = boxes('<div style="display:none;position:absolute;left:300px;width:50px;height:50px"></div>') as [HTMLElement];
  const scheduler = steady();
  const scope = new iui.IuiScope();
  const run = scope.run(() => iui.iuiFlip([hidden], () => void (hidden.style.display = "block"), { duration: 100, ease: "linear", scheduler }));
  await frame();
  scheduler.step(50);
  equal([left(hidden), hidden.style.opacity], [300, "0.5"], "halfway");
  scope.dispose();
  await run;
  equal([hidden.style.opacity, scheduler.isIdle], ["", true], "after the scope");
});

check("a press that turns into scrolling is no tap", () => {
  const [pad] = boxes('<div style="width:100px;height:100px"></div>') as [HTMLElement];
  const log: string[] = [];
  const stop = iui.iuiOnPan(pad, { axis: "x", onTap: () => log.push("tap"), onMiss: () => log.push("miss"), onStart: () => log.push("start") });
  for (const [y, end] of [[10, "pointerup"], [60, "pointerup"], [10, "pointercancel"]] as const) {
    touch(pad, "pointerdown", 10, 10);
    if (y !== 10) touch(window, "pointermove", 10, y);
    touch(window, end, 10, y);
  }
  equal(log, ["tap", "miss", "miss"], "events");
  stop();
  let quit = () => {};
  quit = iui.iuiOnPan(pad, { onDown: () => quit(), onStart: () => log.push("late") });
  touch(pad, "pointerdown", 10, 10);
  touch(window, "pointermove", 60, 10);
  equal(log.length, 3, "events after stopping");
});

check("something held beyond its limit can be grabbed again without a jump", async () => {
  const [card] = boxes('<div style="width:50px;height:50px"></div>') as [HTMLElement];
  const scheduler = steady();
  const drag = iui.iuiDragElement(card, { axis: "x", bounds: { x: { min: 0, max: 100 } }, scheduler });
  touch(card, "pointerdown", 0, 10);
  for (const x of [10, 150, 300]) touch(window, "pointermove", x, 10);
  touch(window, "pointerup", 300, 10);
  scheduler.step(16);
  const seen = drag.offset.x;
  if (seen <= 101) throw new Error("it was not stretched");
  touch(card, "pointerdown", 200, 10);
  touch(window, "pointermove", 204, 10);
  near(drag.offset.x, seen, 4, "offset after grabbing");
  touch(window, "pointercancel", 204, 10);
  drag.dispose();
});

check("line heights and path data animate", () => {
  const [text] = boxes('<p style="font-size:16px;line-height:2">x</p>') as [HTMLElement];
  new iui.IuiTimeline({ scheduler: steady() }).to(text, { lineHeight: 1.5 }).finish();
  equal(getComputedStyle(text).lineHeight, "24px", "line height");
  const path = room('<svg><path d="M0 0L10 10"/></svg>').querySelector("path")!;
  new iui.IuiTimeline({ scheduler: steady() }).to(path, { d: "M0 0L50 10" }).finish();
  equal(path.getBBox().width, 50, "width of the path");
});

check("scroll links notice content that grows", async () => {
  const container = room('<div style="height:100px;overflow:auto"><div style="height:200px"></div></div>').firstElementChild as HTMLElement;
  const link = iui.iuiScrollLink({ container });
  container.scrollTop = 50;
  await until(() => Math.abs(link.progress.peek() - 0.5) < 0.01, "following");
  (container.firstElementChild as HTMLElement).style.height = "600px";
  await until(() => Math.abs(link.progress.peek() - 0.1) < 0.01, "noticing the growth");
  container.append(Object.assign(document.createElement("div"), { style: "height:500px" }));
  await until(() => Math.abs(link.progress.peek() - 0.05) < 0.01, "noticing something new");
  link.dispose();
});

check("split text is read with its line breaks", () => {
  const text = room("<p>Hello<br>World</p>").firstElementChild as HTMLElement;
  const first = iui.iuiSplitText(text);
  equal(text.firstElementChild!.textContent, "Hello World", "spoken text");
  first.revert();
  iui.iuiSplitText(text, "letter");
  first.revert();
  equal(text.dataset.iuiSplit, "letter", "mark after a second revert of the old one");
});

check("reopening takes a way out back", async () => {
  let setOpen!: (open: boolean) => void;
  function Notice() {
    const [open, set] = useState(true);
    setOpen = set;
    const { isMounted, ref } = r.useIuiPresence<HTMLDivElement>(open, (element) => new iui.IuiTimeline().to(element, { opacity: 0 }, { duration: 120 }).play());
    return isMounted ? h("div", { ref, id: "notice" }, "Saved") : null;
  }
  const container = room();
  const root = createRoot(container);
  root.render(h(Notice));
  await until(() => container.querySelector("#notice") !== null, "mounting");
  setOpen(false);
  await wait(60);
  setOpen(true);
  await wait(200);
  equal(getComputedStyle(container.querySelector("#notice")!).opacity, "1", "opacity");
  setOpen(false);
  await until(() => container.querySelector("#notice") === null, "leaving");
  root.unmount();
});

check("timeline hooks respect the delay and less motion", async () => {
  function Demo({ options }: { options: r.UseIuiTimelineOptions }) {
    const { ref } = r.useIuiTimeline<HTMLDivElement>((t, root) => void t.from(root, { opacity: 0 }, { duration: 30 }).on("complete", () => (ended = performance.now())), [], options);
    return h("div", { ref, id: "demo" }, "x");
  }
  let ended = 0;
  const container = room();
  const root = createRoot(container);
  const start = performance.now();
  root.render(h(Demo, { options: { delay: 250 } }));
  await until(() => ended > 0, "the end");
  if (ended - start < 240) throw new Error(`it ended after ${ended - start}ms`);
  root.unmount();
  iuiMotionGuard.choice = "reduce";
  try {
    const again = createRoot(container);
    again.render(h(Demo, { options: { repeat: Infinity } }));
    await until(() => container.querySelector("#demo") !== null, "mounting");
    near(Number(getComputedStyle(container.querySelector("#demo")!).opacity), 1, 1e-3, "opacity of an endless one");
    again.unmount();
  } finally {
    iuiMotionGuard.choice = "system";
  }
});

check("a webgl canvas keeps its size, and shared cameras update every view", async () => {
  const canvas = room('<canvas width="300" height="150"></canvas>').firstElementChild as HTMLCanvasElement;
  const ratio = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
  try {
    const camera = new iui.IuiCamera();
    const view = new iui.IuiWebglSpace(canvas, new iui.IuiSpaceGroup(), camera);
    for (let i = 0; i < 4; i++) view.render();
    equal([canvas.width, canvas.height, canvas.clientWidth], [600, 300, 300], "size");
    view.dispose();
  } finally {
    if (ratio) Object.defineProperty(window, "devicePixelRatio", ratio);
  }
});

check("an svg stage fills its place and broken pictures do no harm", async () => {
  const place = room();
  const stage = new iui.IuiStage({ width: 300, height: 100 });
  const picture = new Image();
  picture.src = "/nothing-here.png";
  await picture.decode().catch(() => {});
  const blank = document.createElement("canvas");
  blank.width = 0;
  const last = new iui.IuiRect({ width: 300, height: 100, fill: "#f00" });
  stage.add(new iui.IuiImage({ source: picture, width: 10, height: 10 }), new iui.IuiImage({ source: blank, width: 10, height: 10 }), last);
  stage.mount(place, { renderer: "svg" });
  const box = place.firstElementChild!.getBoundingClientRect();
  equal([box.width, box.height], [600, 200], "size of the svg");
  stage.mount(place);
  await frames(2);
  equal([...(place.firstElementChild as HTMLCanvasElement).getContext("2d")!.getImageData(5, 5, 1, 1).data], [255, 0, 0, 255], "what comes after the broken picture");
  stage.unmount();
});

check("an element attached to space twice comes back whole", () => {
  const host = room('<div style="width:200px;height:200px"></div><p style="color:red">x</p>');
  const [frameBox, text] = [...host.children] as [HTMLElement, HTMLElement];
  const space = new iui.IuiCssSpace(frameBox, new iui.IuiCamera(), { scheduler: steady() });
  space.attach(text, new iui.IuiSpaceGroup()).attach(text, new iui.IuiSpaceGroup());
  space.dispose();
  equal([text.parentElement === host, text.getAttribute("style")], [true, "color:red"], "place and style");
});

const softened = () => {
  const stage = new iui.IuiStage({ width: 240, height: 180, background: "#fffaf0" });
  stage.add(
    new iui.IuiRect({ x: -40, y: -40, width: 330, height: 70, fill: "#0f766e", blur: 6 }),
    new iui.IuiRect({ x: 30, y: 50, width: 50, height: 40, radius: 8, fill: "#be123c", rotation: 20, scale: 1.3, shadow: "6px 8px 10px rgb(0 0 0 / 0.6)" }),
    new iui.IuiRect({ x: 110, y: 50, width: 50, height: 40, fill: "#1d4ed8", filter: "brightness(1.3) saturate(0.5) hue-rotate(80deg) contrast(0.8)" }),
    new iui.IuiRect({ x: 180, y: 50, width: 40, height: 40, fill: "#a16207", filter: "sepia(0.5) invert(0.3) grayscale(0.4)" }),
    new iui.IuiGroup({
      x: 20,
      y: 110,
      opacity: 0.8,
      clip: iui.IuiPath.parse("M0 0H70V45H0Z"),
      shadow: { x: 4, y: 4, blur: 2, color: "#000000" },
      children: [new iui.IuiEllipse({ x: 30, y: 25, radius: 20, fill: "#15803d", blur: 1.5 }), new iui.IuiRect({ x: 40, y: 10, width: 60, height: 20, fill: "#7c3aed" })],
    }),
    new iui.IuiRect({ x: 140, y: 120, width: 30, height: 30, fill: "#111", scaleX: 2, blur: 3 }),
  );
  return stage;
};

check("shadows, blurs and colour filters look the same everywhere", async () => {
  const stage = softened();
  const soft = stage.toPixels();
  const context = (factory?: typeof iui.iuiCreateContext) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    Object.assign(ctx.canvas, SIZE);
    ctx.fillStyle = "#fffaf0";
    ctx.fillRect(0, 0, SIZE.width, SIZE.height);
    stage.render(new iui.IuiCanvasSurface(ctx, factory));
    return ctx.getImageData(0, 0, SIZE.width, SIZE.height).data;
  };
  const native = difference(context(), soft.data);
  near(native.mean, 0, 1.5, "canvas");
  near(native.far, 0, 0.004, "canvas");
  // Some browsers have no filters on a canvas.
  const byHand = difference(
    context((width, height) => {
      const ctx = iui.iuiCreateContext(width, height)!;
      return new Proxy(ctx, {
        has: (target, key) => key !== "filter" && key in target,
        get: (target, key) => {
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
        set: (target, key, value) => Reflect.set(target, key, value),
      });
    }),
    soft.data,
  );
  near(byHand.mean, 0, 1.5, "by hand");
  const picture = new Image();
  picture.src = `data:image/svg+xml,${encodeURIComponent(stage.toSvg())}`;
  await picture.decode();
  const ctx = document.createElement("canvas").getContext("2d")!;
  Object.assign(ctx.canvas, SIZE);
  ctx.drawImage(picture, 0, 0);
  const svg = difference(ctx.getImageData(0, 0, SIZE.width, SIZE.height).data, soft.data);
  near(svg.mean, 0, 1.5, "svg");
  near(svg.far, 0, 0.004, "svg");
});

check("nodes on a canvas and in an svg are reached by keyboard and named", async () => {
  for (const renderer of ["canvas", "svg"] as const) {
    const place = room();
    const stage = new iui.IuiStage({ width: 100, height: 60, label: "Seats" });
    const seats = ["A1", "A2"].map((label, i) => new iui.IuiRect({ x: 10 + i * 40, y: 10, width: 30, height: 30, fill: "#0f766e", label }));
    stage.add(...seats);
    const log: string[] = [];
    for (const seat of seats) {
      seat.on("click", () => void log.push(`click ${seat.label}`));
      seat.on("focus", () => void log.push(`focus ${seat.label}`));
    }
    stage.mount(place, { renderer, fit: "none", maxRatio: 1 });
    const buttons = () => [...place.querySelectorAll<HTMLElement>("[role=button]")];
    equal(buttons().map((button) => button.getAttribute("aria-label")), ["A1", "A2"], renderer);
    equal(stage.element!.getAttribute("role"), "group");
    buttons()[1]!.focus();
    equal(document.activeElement === buttons()[1], true, "takes the focus");
    buttons()[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    buttons()[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    equal(log, ["focus A2", "click A2", "click A1"], renderer);
    await frames(2);
    if (renderer === "canvas") {
      const { data } = place.querySelector("canvas")!.getContext("2d")!.getImageData(46, 6, 1, 1);
      equal([...data].slice(0, 3).join() !== "0,0,0", true, "ring");
    }
    seats[0]!.remove();
    seats[1]!.aria = { pressed: true };
    await frames(2);
    equal(buttons().map((button) => `${button.getAttribute("aria-label")}${button.getAttribute("aria-pressed")}`), ["A2true"], "follows the scene");
    seats[1]!.label = "";
    await frames(2);
    equal([buttons().length, stage.element!.getAttribute("role"), place.querySelectorAll("[tabindex]").length], [0, "img", 0]);
    stage.unmount();
  }
});

check("a map in a page zooms with the wheel around the mouse", () => {
  const place = room();
  const stage = new iui.IuiStage({ width: 200, height: 100 });
  const world = new iui.IuiGroup({ children: [new iui.IuiRect({ width: 400, height: 400, fill: "#ddd" })] });
  stage.add(world);
  const map = iui.iuiPanZoom(stage, world, { wheel: "pan" });
  stage.mount(place, { fit: "none" });
  const element = stage.element!;
  const wheel = (init: WheelEventInit) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 50, clientY: 40, ...init });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };
  equal(wheel({ deltaY: -30, ctrlKey: true }), true);
  near(map.view.zoom, Math.exp(0.3), 1e-6);
  near((50 - map.view.x) / map.view.zoom, 50, 1e-6);
  wheel({ deltaX: 10, deltaY: 20 });
  near((50 - map.view.x) / map.view.zoom, 50 + 10 / map.view.zoom, 1e-6);
  const touch = (id: number, type: string, x: number) => press(element, type, x, 50, { pointerType: "touch", pointerId: id, isPrimary: id === 1 });
  map.show({ x: 0, y: 0, zoom: 1 });
  touch(1, "pointerdown", 50);
  touch(2, "pointerdown", 100);
  touch(2, "pointermove", 150);
  near(map.view.zoom, 2, 1e-6);
  touch(2, "pointerup", 150);
  touch(1, "pointerup", 50);
  map.dispose();
  equal(wheel({ deltaY: 5 }), false);
  equal(element.style.touchAction, "");
  stage.unmount();
});

check("an svg file looks the same after being read", async () => {
  const defs = `<defs><linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f43f5e"/><stop offset="1" stop-color="#1d4ed8" stop-opacity=".5"/></linearGradient>
    <linearGradient id="u" gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="110" y2="0" gradientTransform="skewX(30)"><stop offset="20%" stop-color="gold"/><stop offset="80%" stop-color="teal"/></linearGradient>
    <radialGradient id="r" cx=".4" cy=".4" r=".6"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#7c3aed"/></radialGradient>
    <clipPath id="c" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/><rect width=".3" height=".3"/></clipPath>
    <mask id="m"><rect width="120" height="120" fill="url(#w)"/></mask><linearGradient id="w"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>
    <symbol id="s" viewBox="0 0 10 10"><path d="M5 0L10 10H0z"/></symbol></defs>`;
  const drawings: Record<string, string> = {
    gradients: `<rect x="5" y="5" width="70" height="30" fill="url(#l)"/><path d="M10 50H110V80H10z" fill="url(#u)"/><circle cx="90" cy="95" r="20" fill="url(#r)"/><rect x="85" y="5" width="30" height="30" rx="12" ry="5" fill="url(#r)"/>`,
    placement: `<g transform="translate(60 60) rotate(30) scale(1.2 .7) skewX(20)" stroke="#111" stroke-width="3"><rect x="-30" y="-30" width="60" height="60" fill="#0ea5e9" fill-opacity=".4"/><path d="M-30-30l60 60M30-30 a20 10 30 1 0 5 25" fill="none" stroke-linecap="round" stroke-dasharray="9 5"/></g>`,
    clips: `<rect x="5" y="5" width="60" height="50" fill="#be123c" clip-path="url(#c)"/><g mask="url(#m)" transform="translate(0 60)"><rect width="120" height="50" fill="#15803d"/></g>`,
    symbols: `<use href="#s" x="10" y="10" width="40" height="20" fill="#f97316"/><use href="#s" x="60" y="10" width="40" height="40" transform="rotate(10)" opacity=".5"/><svg x="10" y="60" width="90" height="40" viewBox="0 0 30 30" preserveAspectRatio="xMaxYMid slice"><circle cx="15" cy="15" r="15" fill="#0f766e"/></svg>`,
    rules: `<style>path{fill:none;stroke:#111}.a{stroke:#e11d48;stroke-width:4}g .deep{stroke:green}</style><path class="a" d="M10 10h50v50z"/><path style="stroke-linejoin:round;stroke-width:9" d="M70 20l30 40l-40 0z"/><polygon points="10,80 40,80 25,110 55,95 5,95" fill-rule="evenodd" fill="#1e293b"/>`,
    blends: `<rect width="80" height="80" fill="#fde047"/><rect x="40" y="40" width="80" height="80" fill="#38bdf8" style="mix-blend-mode:multiply"/><g opacity=".5"><circle cx="40" cy="80" r="20"/><circle cx="55" cy="80" r="20" fill="red"/></g>`,
  };
  for (const [name, body] of Object.entries(drawings)) {
    const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="180">${defs}${body}</svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
    await image.decode();
    const context = Object.assign(document.createElement("canvas"), SIZE).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { node, width, height } = iui.iuiReadSvg(text);
    const stage = new iui.IuiStage({ width, height });
    stage.add(node);
    const { mean, far } = difference(context.getImageData(0, 0, 240, 180).data, stage.toPixels().data);
    near(mean, 0, 1.5, `${name}: mean difference`);
    near(far, 0, 0.012, `${name}: share of pixels far off`);
  }
});

/** The same world through the painter in a scene and through WebGL. */
function bothWays(world: iui.IuiSpaceGroup, camera: iui.IuiCamera, kind: "webgl" | "webgl2" = "webgl2") {
  const view = new iui.IuiSpaceView({ width: 240, height: 180, camera });
  const nodes = [...world.children];
  view.world.add(...nodes);
  const stage = new iui.IuiStage({ ...SIZE, background: "#ffffff" });
  stage.add(view);
  const canvas = Object.assign(document.createElement("canvas"), SIZE);
  canvas.style.cssText = "width:240px;height:180px";
  room().append(canvas);
  if (kind === "webgl") canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
  const space = new iui.IuiWebglSpace(canvas, view.world, camera);
  space.render();
  const read = () => {
    const context = Object.assign(document.createElement("canvas"), SIZE).getContext("2d", { willReadFrequently: true })!;
    context.drawImage(canvas, 0, 0, 240, 180);
    return context.getImageData(0, 0, 240, 180).data;
  };
  return { stage, view, space, canvas, card: read(), read };
}

function chart(width = 64, height = 64, clear = false) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([(x / width) * 255, (y / height) * 255, (x >> 3) % 2 === (y >> 3) % 2 ? 220 : 40, clear && x < width / 2 ? 0 : 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

check("textures look the same painted, in svg and with webgl", async () => {
  const cases: [string, iui.IuiMesh[], iui.IuiCamera][] = [
    ["floor", [new iui.IuiMesh({ geometry: iui.iuiPlaneGeometry(200, 200), rotateX: 68, y: 30, texture: chart() })], new iui.IuiCamera({ perspective: 260 })],
    ["box", [new iui.IuiMesh({ geometry: iui.iuiBoxGeometry(80), rotateX: -25, rotateY: 35, texture: chart(50, 30) })], new iui.IuiCamera({ perspective: 400 })],
    ["ball", [new iui.IuiMesh({ geometry: iui.iuiSphereGeometry(60), rotateY: 30, texture: chart() })], new iui.IuiCamera({ perspective: 500 })],
    ["clear", [new iui.IuiMesh({ geometry: iui.iuiPlaneGeometry(120, 90), rotateY: 40, fill: "#0f766e", texture: chart(64, 64, true) })], new iui.IuiCamera({ perspective: 400 })],
    ["open", [new iui.IuiMesh({ geometry: iui.iuiPlaneGeometry(120, 90), rotateY: 40, fill: null, texture: chart(64, 64, true) })], new iui.IuiCamera({ flat: true })],
  ];
  for (const [name, nodes, camera] of cases) {
    for (const kind of ["webgl2", "webgl"] as const) {
      const { stage, space, card } = bothWays(new iui.IuiSpaceGroup({ children: nodes }), camera, kind);
      const software = stage.toPixels();
      equal(software.skipped, []);
      const { mean, far } = difference(card, software.data);
      space.dispose();
      near(mean, 0, 4, `${name} ${kind}: mean difference`);
      near(far, 0, 0.03, `${name} ${kind}: share of pixels far off`);
      if (kind === "webgl") continue;
      for (const output of ["canvas", "svg"]) {
        const context = Object.assign(document.createElement("canvas"), SIZE).getContext("2d", { willReadFrequently: true })!;
        if (output === "canvas") stage.renderToContext(context);
        else {
          const image = new Image();
          image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stage.toSvg())}`;
          await image.decode();
          context.drawImage(image, 0, 0);
        }
        const seen = difference(context.getImageData(0, 0, 240, 180).data, software.data);
        near(seen.mean, 0, 4, `${name} ${output}: mean difference`);
      }
    }
  }
});

check("swarms and particles look the same painted and with webgl", () => {
  const camera = new iui.IuiCamera({ perspective: 500, x: 60, y: -40 });
  const place = (i: number) => ({ ...iui.iuiGridLayout(6, 34, 34)(i, 24), rotateX: i * 20, rotateY: i * 33, scale: 0.6 + (i % 3) * 0.2, scaleX: i % 4 ? 1 : -0.8, fill: i % 2 ? "#be123c" : "#0ea5e9" });
  for (const kind of ["webgl2", "webgl"] as const) {
    const swarm = new iui.IuiSwarm({ geometry: iui.iuiBoxGeometry(18), count: 24, place });
    const { stage, space, card } = bothWays(new iui.IuiSpaceGroup({ children: [swarm] }), camera, kind);
    const { mean, far } = difference(card, stage.toPixels().data);
    space.dispose();
    near(mean, 0, 4.5, `${kind}: mean difference`);
    near(far, 0, 0.04, `${kind}: share far off`);
  }
  const dots = new iui.IuiParticles({ y: 60, time: 1500, spray: { rate: 60, burst: 20, life: [1000, 2000], speed: [40, 120], spread: 60, size: [16, 6], opacity: [1, 0.3], colors: ["#f59e0b", "#7c3aed"] } });
  const { stage, space, card } = bothWays(new iui.IuiSpaceGroup({ children: [dots] }), camera);
  const { mean, far } = difference(card, stage.toPixels().data);
  equal(dots.particles.length > 40, true, "many dots");
  space.dispose();
  near(mean, 0, 2, "dots: mean difference");
  near(far, 0, 0.02, "dots: share far off");
});

check("solids are clicked on a webgl canvas and in a scene", async () => {
  const mesh = new iui.IuiMesh({ geometry: iui.iuiBoxGeometry(60), x: 40, rotateY: 30, texture: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#f00"/></svg>')}` });
  const group = new iui.IuiSpaceGroup({ children: [mesh] });
  const log: string[] = [];
  for (const type of ["enter", "leave", "click"] as const) mesh.on(type, (event) => void log.push(`${type}${event.hit?.face ?? ""}`));
  const { stage, view, space, canvas, read } = bothWays(new iui.IuiSpaceGroup({ children: [group] }), new iui.IuiCamera());
  group.on("click", () => void log.push("group"));
  const go = (element: Element) => {
    const { left, top } = element.getBoundingClientRect();
    press(element, "pointermove", left + 20, top + 20);
    press(element, "pointermove", left + 160, top + 90);
    press(element, "pointerdown", left + 160, top + 90);
    press(element, "pointerup", left + 161, top + 90);
    press(element, "pointermove", left + 5, top + 5);
  };
  await space.loaded();
  shots.textured = canvas.toDataURL();
  equal([...read().slice((90 * 240 + 150) * 4, (90 * 240 + 150) * 4 + 3)].slice(1), [0, 0], "loaded picture");
  go(canvas);
  equal(space.pick({ x: 160, y: 90 })!.node === mesh, true);
  const once = log.splice(0);
  equal(once.map((entry) => entry.replace(/\d/, "")), ["enter", "click", "group", "leave"], "webgl");
  space.dispose();
  stage.mount(room(), { fit: "none" });
  await stage.loaded();
  go(stage.element!);
  equal(log, once, "scene");
  equal(view.pickNode({ x: 160, y: 90 }) === mesh, true);
  await frames(2);
  const { data } = stage.element instanceof HTMLCanvasElement ? stage.element.getContext("2d")!.getImageData(0, 0, stage.element.width, stage.element.height) : { data: [] };
  const middle = (Math.round(stage.element!.clientHeight / 2) * stage.element!.clientWidth + 150) * 4;
  if (devicePixelRatio === 1) equal([data[middle + 1], data[middle + 2]], [0, 0], "picture on the canvas");
  stage.unmount();
});

check("named states move everything inside, one after the other, and can turn round", async () => {
  const container = room();
  let go: (state: string) => void = () => {};
  const log: string[] = [];
  const item: r.IuiMotionStates = { open: { to: { opacity: 1, x: 0 }, timing: { duration: 80, ease: "linear" } }, closed: (index) => ({ to: { opacity: 0, x: 10 * (index + 1) }, timing: { duration: 80 } }) };
  function Menu() {
    const [state, setState] = useState("closed");
    go = setState;
    return h(r.IuiMotion as never, { as: "ul", id: "menu", state, goneIn: "closed", onArrive: (name: string) => log.push(name), states: { open: { to: { opacity: 1 }, timing: { duration: 60, stagger: 60, when: "before" } }, closed: { to: { opacity: 0 }, timing: { duration: 60, stagger: -30, when: "after" } } } } as never,
      ["a", "b", "c"].map((key) => h("div", { key }, h(r.IuiMotion as never, { as: "li", states: item, style: { color: "red" }, className: "item" } as never, key))));
  }
  const root = createRoot(container);
  root.render(h(StrictMode, null, h(Menu)));
  await wait(50);
  equal(container.querySelector("#menu"), null, "gone at first");
  go("open");
  await until(() => container.querySelector("#menu") !== null, "opening");
  const items = () => [...container.querySelectorAll<HTMLElement>(".item")];
  const seen = () => items().map((element) => Number(getComputedStyle(element).opacity));
  equal(new DOMMatrix(getComputedStyle(items()[2]!).transform).e, 30, "own place at first");
  equal(seen(), [0, 0, 0]);
  await until(() => seen()[0]! > 0.3, "first item");
  equal(seen()[2], 0, "last one waits");
  await until(() => log.includes("open"), "arriving");
  equal(seen(), [1, 1, 1]);
  equal(items().map((element) => element.style.transform), ["", "", ""], "transform at rest");
  equal(items()[0]!.style.color, "red");
  go("closed");
  await until(() => seen()[2]! < 0.7, "last one leaves first");
  equal(seen()[0], 1, "first one waits");
  equal(container.querySelector<HTMLElement>("#menu")!.inert, true);
  const middle = seen()[2]!;
  go("open");
  await frames(1);
  near(seen()[2]!, middle, 0.35, "no jump");
  await wait(350);
  equal(seen(), [1, 1, 1], "back again");
  go("closed");
  await until(() => container.querySelector("#menu") === null, "going");
  equal(log.filter((name) => name === "closed").length, 1);
  root.unmount();
});

check("named states also suit late, empty and calm elements", async () => {
  const container = room();
  let change: (next: { state: string; count: number }) => void = () => {};
  const states: r.IuiMotionStates = { open: (index) => ({ to: { x: index * 10 } }), closed: { to: { x: 0 } } };
  function List() {
    const [{ state, count }, set] = useState({ state: "open", count: 2 });
    change = set;
    return h(r.IuiMotion as never, { id: "list", state, goneIn: "closed" } as never, Array.from({ length: count }, (_, key) => h(r.IuiMotion as never, { key, className: "row", states } as never)));
  }
  const root = createRoot(container);
  root.render(h(List));
  const places = () => [...container.querySelectorAll(".row")].map((element) => new DOMMatrix(getComputedStyle(element).transform).e);
  await until(() => places().length === 2, "rows");
  equal(places(), [0, 10]);
  change({ state: "open", count: 3 });
  await until(() => places().length === 3, "a late row");
  equal(places(), [0, 10, 20], "late row");
  change({ state: "closed", count: 0 });
  await until(() => container.querySelector("#list") === null, "leaving without any motion");
  root.unmount();
});

check("a worker of the browser exports with fonts", async () => {
  const { port1, port2 } = new MessageChannel();
  const stop = iui.iuiServeExports({ word: () => { const stage = new iui.IuiStage({ width: 60, height: 30, background: "#ffffff" }); const text = new iui.IuiText({ x: 5, y: 20, text: "Word", size: 20 }); stage.add(text); return { stage, timeline: new iui.IuiTimeline().to(text, { x: 10 }, { duration: 100 }) }; } }, port1);
  const [frame] = await iui.iuiAskExport(port2, { scene: "word", format: "pixels", options: { fps: 10, renderer: "canvas", scale: 2 } });
  equal([frame!.width, frame!.height], [120, 60]);
  equal(frame!.data.some((value, i) => i % 4 === 0 && value < 80), true, "letters");
  stop();
  port1.close();
  port2.close();
});

check("react keeps the order that people sort a list into", async () => {
  const container = room();
  let order: string[] = [];
  function Tasks() {
    const [tasks, setTasks] = useState(["a", "b", "c"]);
    order = tasks;
    const { ref } = r.useIuiSortable<string, HTMLUListElement>(tasks, setTasks);
    return h("ul", { ref }, tasks.map((task) => h("li", { key: task }, task)));
  }
  const root = createRoot(container);
  root.render(h(StrictMode, null, h(Tasks)));
  await until(() => container.querySelector("li[tabindex]") !== null, "sorting");
  const press = async (key: string) => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await frames(2);
  };
  for (const expected of ["bac", "bca"]) {
    [...container.querySelectorAll("li")].find((item) => item.textContent === "a")!.focus();
    await press(" ");
    await press("ArrowDown");
    await press(" ");
    await until(() => order.join("") === expected, expected);
    equal(container.querySelector("ul")!.textContent, expected, "on the page");
  }
  root.unmount();
});

check("server markup of named states is taken over", async () => {
  const Card = () => h(r.IuiMotion as never, { state: "in", initial: "out", id: "card", states: { in: { to: { y: 0, opacity: 1 }, timing: { duration: 40 } }, out: { to: { y: 24, opacity: 0 } } } } as never, "Hi");
  const html = renderToString(h(Card));
  equal(html.includes("translateY(24px)") && html.includes("opacity:0"), true, "first look");
  const container = room(html);
  const errors: unknown[] = [];
  const root = hydrateRoot(container, h(Card), { onRecoverableError: (error) => errors.push(error) });
  const card = container.querySelector<HTMLElement>("#card")!;
  await until(() => card.style.opacity === "1", "arriving");
  await wait(30);
  equal([errors.length, card.style.transform], [0, ""]);
  root.unmount();
});

check("a text script plays, is heard once and leaves no trace", async () => {
  const place = room("<p>Read <b>this</b></p>").firstElementChild as HTMLElement;
  const before = place.innerHTML;
  const bold = place.querySelector("b")!;
  const timeline = iui.iuiPlayText(place, iui.iuiTyping("typed text", { speed: 200 }));
  await frames(3);
  equal(place.firstElementChild!.textContent, "typed text", "what is heard");
  equal(place.lastElementChild!.getAttribute("aria-hidden"), "true");
  await timeline.finished;
  equal(place.lastElementChild!.firstChild!.textContent, "typed text", "end");
  equal((place.querySelector("[data-iui-caret]") as HTMLElement).style.visibility, "hidden", "caret");
  timeline.revert();
  equal(place.innerHTML, before);
  equal(place.querySelector("b") === bold, true, "the same nodes");
});

check("a marquee fills its frame, holds still under focus and comes back whole", async () => {
  const place = room('<div style="width:300px"><a href="#" id="one">One</a><span>Two</span></div>').firstElementChild as HTMLElement;
  const before = place.outerHTML;
  const marquee = iui.iuiMarquee(place, { speed: 200, gap: 20 });
  const belt = place.firstElementChild as HTMLElement;
  equal(belt.offsetWidth >= 300 + (belt.firstElementChild as HTMLElement).offsetWidth, true, "covers");
  equal(place.querySelectorAll("#one").length, 1, "ids");
  equal([...belt.children].slice(1).every((copy) => (copy as HTMLElement).inert), true, "copies are inert");
  const left = () => belt.getBoundingClientRect().left;
  const start = left();
  await wait(120);
  equal(left() < start - 5, true, "moves");
  marquee.speed = -200;
  const turned = left();
  await wait(60);
  equal(left() > turned || left() < turned - 20, true, "runs back");
  (place.querySelector("#one") as HTMLElement).focus();
  await until(() => !marquee.isPlaying, "standing still for the focus");
  (document.activeElement as HTMLElement).blur();
  await until(() => marquee.isPlaying, "going on");
  marquee.dispose();
  equal(place.outerHTML, before);
});

check("page elements follow a line drawn in an svg", () => {
  const place = room('<svg width="400" height="200" viewBox="0 0 200 100" style="position:absolute;left:30px;top:40px"><path id="line" d="M10 10H110V60" fill="none"/></svg><i id="dot" style="position:absolute;left:5px;top:5px;width:20px;height:10px"></i>');
  const dot = place.querySelector("#dot") as HTMLElement;
  const line = place.querySelector("#line") as unknown as SVGGeometryElement;
  const timeline = new iui.IuiTimeline().to(iui.iuiAlong(dot, line), { progress: [0, 1] }, { duration: 100, ease: "linear" });
  const middle = () => {
    const box = dot.getBoundingClientRect();
    return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  };
  timeline.seek(0.001);
  equal(middle(), [50, 60], "start");
  timeline.seek(100);
  equal(middle(), [250, 160], "end");
  timeline.revert();
  equal(dot.style.transform, "");
});

check("native animations show the same as the timeline and end the same", async () => {
  const place = room('<i class="n" style="display:block;width:20px;height:20px;transform:rotate(10deg)"></i><i class="n" style="display:block;width:20px;height:20px;opacity:0.5"></i>');
  const items = [...place.querySelectorAll<HTMLElement>(".n")];
  for (const item of items) item.setAttribute("style", item.style.cssText);
  const before = place.innerHTML;
  const properties = { x: [0, 80], opacity: 0.2, backgroundColor: ["#ff0000", "#0000ff"], scale: [1, { to: 2, duration: 40 }, 1] };
  const options = { duration: 200, ease: "back-out", stagger: iui.iuiStagger(50) };
  const look = () => items.map((item) => {
    const { transform, opacity, backgroundColor } = getComputedStyle(item);
    return [...transform.matchAll(/-?[\d.]+/g), ...opacity.matchAll(/[\d.]+/g), ...backgroundColor.matchAll(/[\d.]+/g)].map(Number);
  }).flat();
  const script = iui.iuiAnimate(items, properties, options).pause();
  const expected = [50 / 3, 200 / 3, 400 / 3, 200, 250].map((time) => (script.seek(time), look()));
  script.revert();
  equal(place.innerHTML, before, "revert of the timeline");
  const native = iui.iuiAnimateNative(items, properties, options);
  native.pause();
  [50 / 3, 200 / 3, 400 / 3, 200, 249.99].forEach((time, i) => {
    native.time = time;
    look().forEach((value, k) => near(value, expected[i]![k]!, 3, `value ${k} at ${time}`));
  });
  native.time = 200;
  native.play();
  equal(await native.finished, true);
  look().forEach((value, k) => near(value, expected[4]![k]!, 0.01, `value ${k} at the end`));
  equal(items.every((item) => item.getAnimations().length === 0), true, "layers are free again");
  native.revert();
  equal(place.innerHTML, before, "revert");
  const loop = iui.iuiAnimateNative(items[0]!, { x: [0, 50] }, { duration: 100, repeat: Infinity, alternate: true });
  equal(loop.duration, Infinity);
  await frames(3);
  equal(loop.isPlaying, true);
  loop.stop().revert();
  equal(place.innerHTML, before, "revert after stop");
  // Starting values must not be read while the browser is already moving things.
  const entrance = iui.iuiAnimateNative(items[1]!, { opacity: [0, 0.5] }, { duration: 60, delay: 40 });
  await entrance.finished;
  equal(getComputedStyle(items[1]!).opacity, "0.5");
  entrance.revert();
});

check("a list is sorted by hand and by keyboard", async () => {
  const place = room(`<ul style="margin:0;padding:0;list-style:none">${["a", "b", "c", "d"].map((name, i) => `<li id="${name}" style="height:${30 + i * 10}px;margin-bottom:4px">${name}</li>`).join("")}</ul>`);
  const list = place.firstElementChild as HTMLElement;
  const order = () => [...list.children].map((item) => item.id).join("");
  const moves: string[] = [];
  const sortable = iui.iuiSortable(list, { onSort: ({ from, to }) => void moves.push(`${from}>${to}`) });
  const a = list.querySelector("#a") as HTMLElement;
  press(a, "pointerdown", 20, 10);
  press(a, "pointermove", 20, 20);
  press(a, "pointermove", 20, 60);
  equal(order(), "bacd", "one step");
  near(a.getBoundingClientRect().top, 50, 1, "stays under the pointer");
  press(a, "pointermove", 20, 170);
  equal(order(), "bcda", "to the end");
  near(a.getBoundingClientRect().top, 160, 1, "stays under the pointer");
  press(a, "pointermove", 20, 60);
  press(a, "pointerup", 20, 60);
  equal(order(), "bacd", "dropped");
  equal(moves, ["0>1"]);
  await until(() => a.style.translate === "", "coming to rest");
  equal(list.innerHTML.includes("style=\"\""), false, "no empty styles");
  a.focus();
  const key = (name: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  key(" ");
  key("ArrowDown");
  equal(order(), "bcad");
  equal(document.activeElement === a, true, "keeps the focus");
  key("End");
  key("Escape");
  equal(order(), "bacd", "cancelled");
  key(" ");
  key("Home");
  key(" ");
  await frames(2);
  equal(order(), "abcd");
  equal(moves, ["0>1", "1>0"]);
  equal(/a dropped in place 1 of 4/.test(document.body.textContent!), true, "is said aloud");
  // Something that draws the list itself gets its old order back first.
  sortable.dispose();
  equal(a.hasAttribute("tabindex"), false);
  let during = "";
  const other = iui.iuiSortable(list, { controlled: true, onSort: () => void (during = order()) });
  press(a, "pointerdown", 20, 10);
  press(a, "pointermove", 20, 70);
  equal(order(), "bacd");
  press(a, "pointerup", 20, 70);
  equal(during, "abcd", "old order for the owner");
  other.dispose();
});

check("a finger has to rest before it sorts", async () => {
  const place = room("<ul><li>a</li><li>b</li></ul>");
  const [a] = place.querySelectorAll("li") as unknown as [HTMLElement];
  const sortable = iui.iuiSortable(place.firstElementChild as HTMLElement);
  const touch = { pointerType: "touch" };
  press(a, "pointerdown", 20, 10, touch);
  press(a, "pointermove", 20, 60, touch);
  equal(a.dataset.iuiDragging, undefined, "scrolling");
  press(a, "pointerup", 20, 60, touch);
  press(a, "pointerdown", 20, 10, touch);
  await until(() => a.dataset.iuiDragging === "", "being picked up");
  press(a, "pointerup", 20, 10, touch);
  equal(a.dataset.iuiDragging, undefined);
  sortable.dispose();
});

check("pinching zooms around the fingers and springs back", async () => {
  const place = room('<div style="width:200px;height:200px"><div id="pic" style="width:200px;height:200px;background:#ccc"></div></div>');
  const picture = place.querySelector("#pic") as HTMLElement;
  const before = place.innerHTML;
  const zoom = iui.iuiPinchZoom(picture, { max: 3 });
  const spot = (id: number, type: string, x: number, y: number) => press(picture, type, x, y, { pointerType: "touch", pointerId: id, isPrimary: id === 1 });
  spot(1, "pointerdown", 80, 100);
  spot(2, "pointerdown", 120, 100);
  spot(2, "pointermove", 160, 100);
  near(zoom.view.zoom, 2, 1e-6, "zoom");
  const box = picture.getBoundingClientRect();
  near((120 - box.left) / 2, 100, 0.5, "place between the fingers");
  spot(2, "pointermove", 900, 100);
  equal(zoom.view.zoom > 3, true, "gives way beyond the limit");
  spot(2, "pointerup", 900, 100);
  spot(1, "pointerup", 80, 100);
  await until(() => Math.abs(zoom.view.zoom - 3) < 1e-6, "springing back");
  equal(picture.getBoundingClientRect().left <= 0 && picture.getBoundingClientRect().right >= 200, true, "fills the frame");
  zoom.reset();
  await until(() => zoom.view.zoom === 1, "reset");
  picture.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -50, clientX: 0, clientY: 0 }));
  equal(zoom.view.zoom > 1.2, true, "wheel");
  zoom.dispose();
  equal(place.innerHTML, before);
});

check("server output is taken over without complaints", async () => {
  function Demo() {
    const x = r.useIuiSpring(1);
    return h("main", null, h("p", { ...r.useIuiStyle<HTMLParagraphElement>(x, (value) => ({ opacity: value })) }, String(r.useIuiReducedMotion())), h(r.IuiStage, { width: 10, height: 10, setup: () => {} }));
  }
  const container = room();
  container.innerHTML = renderToString(h(Demo));
  const complaints: unknown[] = [];
  const log = console.error;
  console.error = (...args: unknown[]) => void complaints.push(args.map(String).join(" ").slice(0, 300));
  const root = hydrateRoot(container, h(Demo), { onRecoverableError: (error) => void complaints.push(String(error)) });
  await wait(80);
  console.error = log;
  equal(complaints, [], "complaints");
  root.unmount();
});

check("less motion shows the end at once", async () => {
  iuiMotionGuard.choice = "reduce";
  try {
    equal(document.documentElement.dataset.iuiMotion, "reduce", "mark on the page");
    const element = room('<div style="width:50px;height:50px"></div>').firstElementChild as HTMLElement;
    const start = performance.now();
    await iui.iuiFlip([element], () => void (element.style.marginLeft = "200px"), { duration: 2000 });
    if (performance.now() - start > 500) throw new Error("it still moved");
    equal(new IuiMotionGuard().isReduced, matchMedia("(prefers-reduced-motion: reduce)").matches, "device setting");
  } finally {
    iuiMotionGuard.choice = "system";
  }
});

(globalThis as { iuiStarted?: boolean }).iuiStarted = true;
const errors: string[] = [];
addEventListener("error", (event) => errors.push(event.message));
addEventListener("unhandledrejection", (event) => errors.push(String(event.reason)));
const report: { name: string; error?: string }[] = [];
for (const { name, run } of checks) {
  errors.length = 0;
  try {
    await Promise.race([run(), wait(5000).then(() => Promise.reject(new Error("did not finish within 5 seconds")))]);
    await frame();
    if (errors.length > 0) throw new Error(`the page reported: ${errors.join("; ")}`);
    report.push({ name });
  } catch (error) {
    report.push({ name, error: String((error as Error)?.message ?? error) });
  }
}
await fetch("/shots", { method: "POST", body: JSON.stringify(shots) });
await fetch("/report", { method: "POST", body: JSON.stringify(report) });
