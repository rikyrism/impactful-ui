import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import * as iui from "../src/index.ts";
import { checkPages, formatChecks } from "./check-page.ts";
import { closeChoice, startChoice, waitForChoice } from "./choose.ts";
import { pageStart } from "./page-start.ts";

type Flags = Record<string, string | undefined>;
/** What a command gives back: text for people and the same facts as data. */
interface Answer {
  text: string;
  data?: unknown;
  /** Exit code. */
  code?: number;
}
interface Action {
  usage: string;
  about: string;
  /** Flags that take a value. */
  flags?: readonly string[];
  /** Number of words that have to follow. */
  needs?: number;
  run(words: string[], flags: Flags): Answer | Promise<Answer>;
}

class UsageError extends Error {}
const fail = (message: string): never => {
  throw new UsageError(message);
};

function number(flags: Flags, name: string): number | undefined;
function number(flags: Flags, name: string, fallback: number): number;
function number(flags: Flags, name: string, fallback?: number): number | undefined {
  const text = flags[name];
  if (text === undefined) return fallback;
  const value = Number(text);
  return text.trim() !== "" && Number.isFinite(value) ? value : fail(`--${name} needs a number, not "${text}"`);
}

function positive(flags: Flags, name: string, fallback: number): number {
  const value = number(flags, name, fallback);
  return value > 0 ? value : fail(`--${name} must be above zero`);
}

function whole(flags: Flags, name: string, fallback: number): number {
  const value = number(flags, name, fallback);
  return Number.isInteger(value) && value > 0 ? value : fail(`--${name} must be a whole number above zero`);
}

function choice<T extends string>(flags: Flags, name: string, options: readonly T[], fallback: T): T {
  const text = flags[name] ?? fallback;
  return options.includes(text as T) ? (text as T) : fail(`--${name} must be one of ${options.join(", ")}`);
}

const tidy = (value: number, digits = 4) => Number(value.toFixed(digits));

async function save(path: string, content: string | Uint8Array): Promise<string> {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(path, content);
  return `wrote ${path} (${typeof content === "string" ? Buffer.byteLength(content) : content.length} bytes)`;
}

async function readJson(path: string): Promise<object> {
  const text = await readFile(path, "utf8").catch(() => fail(`cannot read ${path}`));
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Reported below, like any other content that is no object.
  }
  return typeof value === "object" && value !== null ? value : fail(`${path} is not a JSON file with an animation`);
}

const CHOOSE_FOLDER = ".iui/choose";

const isType = (value: unknown, method: string) => typeof value === "object" && value !== null && typeof (value as Record<string, unknown>)[method] === "function";

/**
 * Loads a scene module. Its default export is `{ stage, timeline }` or a function that
 * gets the whole library and returns that. This runs the module, so it must be trusted.
 */
async function loadScene(path: string): Promise<{ stage: iui.IuiStage; timeline: iui.IuiTimeline }> {
  const module = (await import(pathToFileURL(resolve(path)).href)) as { default?: unknown };
  const made = typeof module.default === "function" ? await (module.default as (library: typeof iui) => unknown)(iui) : module.default;
  const { stage, timeline = new iui.IuiTimeline() } = (made ?? {}) as { stage?: iui.IuiStage; timeline?: iui.IuiTimeline };
  if (!isType(stage, "toPixels") || !isType(timeline, "seek")) fail(`${path} must export { stage, timeline } or a function that returns them`);
  return { stage: stage!, timeline };
}

const EXPORT_FLAGS = ["out", "fps", "duration", "scale", "background", "shutter"] as const;
/** `skipped` collects what could not be drawn in any of the frames. */
const renderOptions = (flags: Flags, skipped: Set<string>): iui.IuiRenderOptions & { fps: number } => {
  const look = { scale: positive(flags, "scale", 1), ...(flags.background === undefined ? {} : { background: flags.background }) };
  return {
    fps: number(flags, "fps", 25),
    duration: number(flags, "duration"),
    shutter: number(flags, "shutter"),
    capture(stage) {
      const pixels = stage.toPixels(look);
      for (const kind of pixels.skipped) skipped.add(kind);
      return pixels;
    },
  };
};

const skippedNote = (skipped: Iterable<string>): string => {
  const kinds = [...skipped];
  return kinds.length > 0 ? `\nnot drawn outside a browser: ${kinds.join(", ")}` : "";
};

/** Files below the given paths, sorted so that every run reports in the same order. */
async function collect(paths: string[]): Promise<string[]> {
  const found = new Set<string>();
  const walk = async (path: string) => {
    for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith(".") || /^(?:node_modules|dist|build|out|coverage|vendor)$/.test(entry.name)) continue;
      const next = `${path}/${entry.name}`;
      if (entry.isDirectory()) await walk(next);
      else if (entry.isFile() && iui.iuiCanAudit(next)) found.add(resolve(next));
    }
  };
  for (const path of paths) {
    const info = await stat(path).catch(() => fail(`there is no file or folder "${path}"`));
    if (info.isDirectory()) await walk(path);
    else if (iui.iuiCanAudit(path)) found.add(resolve(path));
    else fail(`"${path}" is not a stylesheet, page or component`);
  }
  return [...found];
}

const version = (): string => {
  const load = createRequire(import.meta.url);
  for (const path of ["../package.json", "../../package.json"]) {
    try {
      const found = load(path) as { name?: string; version: string };
      if (found.name === "impactful-ui") return found.version;
    } catch {
      // Sources and builds lie at different depths.
    }
  }
  return "0.0.0";
};

const check: Action = {
  usage: "check <address> [more addresses] [--width list] [--out folder] [--click yes|no] [--changes yes|no]",
  about: "Open pages in a browser, click every button, and find what is broken or does not fit",
  needs: 1,
  flags: ["width", "out", "click", "changes"],
  async run(urls, flags) {
    const widths = (flags.width ?? "1440,360").split(",").map(Number);
    if (widths.length > 4 || widths.some((width) => !Number.isInteger(width) || width < 240 || width > 3840)) fail("--width needs one to four numbers from 240 to 3840, such as 1440,360");
    const yes = (name: string, fallback: "yes" | "no") => choice(flags, name, ["yes", "no"], fallback) === "yes";
    const pages = await checkPages(urls, { widths, out: flags.out ?? ".iui/check", click: yes("click", "yes"), changes: yes("changes", "no") });
    return { data: pages, text: formatChecks(pages), code: pages.some(({ findings }) => findings.length > 0) ? 2 : 0 };
  },
};

const audit: Action = {
  usage: "audit [paths...] [--format text|json|sarif|github] [--config file] [--out file]",
  about: "Check styles and markup for things that harm people or look automatic",
  flags: ["format", "config", "out"],
  async run(words, flags) {
    const format = choice(flags, "format", ["text", "json", "sarif", "github"], "text");
    const configPath = flags.config ?? "impactful.config.json";
    const raw = await readFile(configPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (flags.config || error.code !== "ENOENT") return fail(`cannot read ${configPath}`);
      return "{}";
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return fail(`${configPath} is not valid JSON`);
    }
    const config = iui.iuiReadAuditConfig(parsed);
    const files = await collect(words.length > 0 ? words : ["."]);
    if (files.length === 0) return fail("found no stylesheets, pages or components to check");
    const sources = await Promise.all(files.map(async (path) => ({ path: relative(process.cwd(), path).split(sep).join("/"), text: await readFile(path, "utf8") })));
    const report = iui.iuiAudit(sources, config);
    const text =
      format === "json" ? JSON.stringify(report, null, 2) : format === "sarif" ? JSON.stringify(iui.iuiAuditToSarif(report, version()), null, 2) : format === "github" ? iui.iuiAuditToAnnotations(report) : iui.iuiFormatAudit(report);
    return { text: flags.out ? await save(flags.out, `${text}\n`) : text, data: report, code: iui.iuiAuditExitCode(report) };
  },
};

export const COMMANDS: Record<string, { about: string; actions: Record<string, Action> }> = {
  physics: {
    about: "Springs, inertia and their CSS",
    actions: {
      spring: {
        usage: "physics spring [name] [--duration ms --bounce 0..1 | --stiffness n --damping n --mass n]",
        about: "Describe a spring and write it as CSS",
        flags: ["duration", "bounce", "stiffness", "damping", "mass"],
        run([name], flags) {
          if (name && !Object.hasOwn(iui.IUI_SPRINGS, name)) fail(`there is no spring "${name}"; known: ${iui.IUI_SPRING_NAMES.join(", ")}`);
          const given = Object.fromEntries(["duration", "bounce", "stiffness", "damping", "mass"].map((key) => [key, number(flags, key)] as const).filter(([, value]) => value !== undefined));
          const options: iui.IuiSpringOptions = { ...(name ? iui.IUI_SPRINGS[name as keyof typeof iui.IUI_SPRINGS] : {}), ...given };
          const constants = iui.iuiResolveSpring(options);
          const { ease, duration } = iui.iuiSpringEase(options);
          let peak = 0;
          for (let i = 0; i <= 1000; i++) peak = Math.max(peak, ease(i / 1000));
          const css = iui.iuiEaseToCss(ease, 0.002);
          const data = { ...constants, settleTime: Math.round(duration), overshoot: tidy(Math.max(0, peak - 1)), css: { duration: `${Math.round(duration)}ms`, easing: css } };
          return {
            data,
            text: [
              `stiffness ${tidy(constants.stiffness, 2)}, damping ${tidy(constants.damping, 2)}, mass ${tidy(constants.mass, 2)}`,
              `comes to rest after ${data.settleTime}ms, overshoots by ${tidy(data.overshoot * 100, 1)}%`,
              `transition-duration: ${data.css.duration};`,
              `transition-timing-function: ${css};`,
            ].join("\n"),
          };
        },
      },
      throw: {
        usage: "physics throw --velocity px/s [--from px] [--min px] [--max px] [--snap px]",
        about: "Find where something comes to rest after it is let go",
        flags: ["velocity", "from", "min", "max", "snap"],
        run(_words, flags) {
          const velocity = number(flags, "velocity") ?? fail("--velocity is missing");
          const motion = iui.iuiInertiaMotion({ from: number(flags, "from", 0), velocity, bounds: { min: number(flags, "min"), max: number(flags, "max") }, snap: number(flags, "snap") });
          const data = { target: tidy(motion.target, 2), duration: Math.round(motion.duration) };
          return { data, text: `rests at ${data.target} after ${data.duration}ms` };
        },
      },
    },
  },
  timeline: {
    about: "Easing, staggering and checks for finished timelines",
    actions: {
      ease: {
        usage: "timeline ease <name>",
        about: "Write an easing as CSS and show its course",
        needs: 1,
        run([name = ""]) {
          const ease = iui.iuiResolveEase(name);
          const samples = Array.from({ length: 11 }, (_, i) => tidy(ease(i / 10)));
          const css = iui.iuiEaseToCss(name);
          return { data: { name, css, samples }, text: `${css}\n${samples.map((value, i) => `${String(i * 10).padStart(3)}%  ${value}`).join("\n")}` };
        },
      },
      eases: { usage: "timeline eases", about: "List the known easings", run: () => ({ data: iui.iuiEaseNames(), text: iui.iuiEaseNames().join("\n") }) },
      stagger: {
        usage: "timeline stagger --count n --step ms [--from first|last|center|edges|random] [--limit ms]",
        about: "Show the delay of every item",
        flags: ["count", "step", "from", "limit"],
        run(_words, flags) {
          const count = number(flags, "count") ?? fail("--count is missing");
          if (!Number.isInteger(count) || count < 1 || count > 10_000) fail("--count must be a whole number from 1 to 10000");
          const delay = iui.iuiStagger(number(flags, "step", 40), { from: choice(flags, "from", ["first", "last", "center", "edges", "random"], "first"), limit: number(flags, "limit") });
          const delays = Array.from({ length: count }, (_, i) => tidy(delay(null, i, count), 1));
          return { data: delays, text: delays.map((value, i) => `${i}  ${value}ms`).join("\n") };
        },
      },
      check: {
        usage: "timeline check <scene.js> [--loop yes]",
        about: "Look for values that jump, and for loops that do not close",
        needs: 1,
        flags: ["loop"],
        async run([path = ""], flags) {
          const { timeline } = await loadScene(path);
          const findings = iui.iuiInspectTimeline(timeline, { loop: choice(flags, "loop", ["yes", "no"], "no") === "yes" }).map(({ target, ...rest }) => ({ ...rest, target: target.constructor.name }));
          return {
            data: findings,
            text: findings.length === 0 ? "every value moves without jumps" : findings.map(({ kind, target, key, time, before, after }) => `${kind} of ${target}.${key} at ${tidy(time, 1)}ms: ${before} to ${after}`).join("\n"),
            code: findings.length > 0 ? 2 : 0,
          };
        },
      },
    },
  },
  scene2d: {
    about: "Draw 2d scenes to SVG or PNG",
    actions: {
      render: {
        usage: "scene2d render <scene.js> --out file.svg|file.png [--time ms] [--scale n]",
        about: "Draw one moment of a scene",
        needs: 1,
        flags: ["out", "time", "scale"],
        async run([path = ""], flags) {
          const out = flags.out ?? fail("--out is missing");
          const { stage, timeline } = await loadScene(path);
          timeline.seek(number(flags, "time", 0), { silent: true });
          if (/\.svg$/i.test(out)) return { text: await save(out, stage.toSvg()) };
          if (!/\.png$/i.test(out)) fail("--out must end in .svg or .png");
          const pixels = stage.toPixels({ scale: positive(flags, "scale", 1) });
          return { text: (await save(out, await iui.iuiEncodePng(pixels))) + skippedNote(pixels.skipped) };
        },
      },
    },
  },
  spatial3d: {
    about: "Places for items in space",
    actions: {
      layout: {
        usage: "spatial3d layout ring|grid|ball|flow --count n [--width px] [--gap px] [--columns n] [--radius px]",
        about: "Compute positions and the CSS for them",
        needs: 1,
        flags: ["count", "width", "gap", "columns", "radius"],
        run([kind = ""], flags) {
          const count = number(flags, "count") ?? fail("--count is missing");
          if (!Number.isInteger(count) || count < 1 || count > 10_000) fail("--count must be a whole number from 1 to 10000");
          const [width, gap] = [number(flags, "width", 200), number(flags, "gap", 16)];
          const layouts: Record<string, () => iui.IuiSpaceLayout> = {
            ring: () => iui.iuiRingLayout(width, { gap }),
            grid: () => iui.iuiGridLayout(whole(flags, "columns", Math.ceil(Math.sqrt(count))), width + gap, width + gap),
            ball: () => iui.iuiBallLayout(number(flags, "radius", 300)),
            flow: () => iui.iuiFlowLayout(Math.floor(count / 2)),
          };
          const layout = (Object.hasOwn(layouts, kind) ? layouts[kind]! : fail(`there is no layout "${kind}"; known: ${Object.keys(layouts).join(", ")}`))();
          const places = Array.from({ length: count }, (_, i) => {
            const place = layout(i, count);
            const { x, y, z, rotateX, rotateY, rotateZ } = Object.fromEntries(Object.entries(place).map(([key, value]) => [key, tidy(value, 2)])) as typeof place;
            return { x, y, z, rotateX, rotateY, rotateZ, css: `translate3d(${x}px, ${y}px, ${z}px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) rotateZ(${rotateZ}deg)` };
          });
          return { data: places, text: places.map(({ css }) => css).join("\n") };
        },
      },
    },
  },
  vector: {
    about: "Paths and vector clips",
    actions: {
      path: {
        usage: 'vector path "<d>"',
        about: "Measure a path",
        needs: 1,
        run([source = ""]) {
          const { path, error } = iui.iuiReadPath(source);
          const box = path.bounds();
          const data = { length: tidy(path.length), area: tidy(path.area()), bounds: box && { x: tidy(box.x), y: tidy(box.y), width: tidy(box.width), height: tidy(box.height) }, parts: path.subpaths.length, curves: path.curves.length, error };
          return { data, text: Object.entries(data).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : value}`).join("\n"), code: error ? 2 : 0 };
        },
      },
      morph: {
        usage: 'vector morph "<d>" "<d>" [--steps n]',
        about: "Write the shapes between two paths",
        needs: 2,
        flags: ["steps"],
        run([from = "", to = ""], flags) {
          const steps = number(flags, "steps", 5);
          if (!Number.isInteger(steps) || steps < 2 || steps > 1000) fail("--steps must be a whole number from 2 to 1000");
          const morph = iui.iuiMorphPath(from, to);
          const paths = Array.from({ length: steps }, (_, i) => morph(i / (steps - 1)).toString());
          return { data: paths, text: paths.join("\n") };
        },
      },
      combine: {
        usage: 'vector combine <union|subtract|intersect|exclude> "<d>" "<d>"',
        about: "Join, cut or intersect two shapes",
        needs: 3,
        run([kind = "", ...paths]) {
          if (!["union", "subtract", "intersect", "exclude"].includes(kind)) fail(`"${kind}" is not one of union, subtract, intersect, exclude`);
          const path = iui.iuiCombinePaths(kind as iui.IuiCombination, paths.map((source) => iui.IuiPath.parse(source))).toString();
          return { data: path, text: path };
        },
      },
      offset: {
        usage: 'vector offset "<d>" --by n [--join miter|round|bevel]',
        about: "Grow a closed shape, or shrink it with a number below zero",
        needs: 1,
        flags: ["by", "join"],
        run([source = ""], flags) {
          const by = number(flags, "by") ?? fail("--by is missing");
          const path = iui.iuiOffsetPath(iui.IuiPath.parse(source), by, { join: choice(flags, "join", ["miter", "round", "bevel"], "miter") }).toString();
          return { data: path, text: path };
        },
      },
      clip: {
        usage: "vector clip <clip.json>",
        about: "Describe a vector clip and what in it cannot be shown",
        needs: 1,
        async run([path = ""]) {
          const { width, height, fps, duration, markers, warnings, images } = new iui.IuiVectorClip(await readJson(path));
          const data = { width, height, fps, duration, markers, images, warnings };
          return { data, text: [`${width} by ${height}, ${tidy(duration, 1)}ms at ${fps} frames per second`, ...markers.map(({ name, time }) => `marker ${name} at ${tidy(time, 1)}ms`), ...images.map(({ id }) => `needs image ${id}`), ...warnings.map((text) => `not supported: ${text}`)].join("\n") };
        },
      },
    },
  },
  "math-anim": {
    about: "Plots of written math",
    actions: {
      plot: {
        usage: 'math-anim plot "<expression in x>" --out file.svg [--from n --to n --low n --high n]',
        about: "Draw a function with axes",
        needs: 1,
        flags: ["out", "from", "to", "low", "high", "width", "height"],
        async run([source = ""], flags) {
          const f = iui.iuiParseExpression(source);
          const [from, to] = [number(flags, "from", -5), number(flags, "to", 5)];
          if (!(from < to)) fail("--from must be smaller than --to");
          const values = Array.from({ length: 401 }, (_, i) => f(from + ((to - from) * i) / 400)).filter(Number.isFinite).sort((a, b) => a - b);
          // Poles would flatten everything else, so the outermost values do not count.
          const [lowest = -1, highest = 1] = [values[Math.floor(values.length * 0.02)], values[Math.ceil(values.length * 0.98) - 1]];
          const room = (highest - lowest || 2) * 0.1;
          const [width, height] = [number(flags, "width", 640), number(flags, "height", 400)];
          const stage = new iui.IuiStage({ width, height, background: "#ffffff", label: `Graph of ${source}` });
          const axes = new iui.IuiAxes({ x: 48, y: 24, width: width - 72, height: height - 64, xFrom: from, xTo: to, yFrom: number(flags, "low", lowest - room), yTo: number(flags, "high", highest + room), grid: "#e5e7eb" });
          axes.plot(f, { stroke: "#0f766e", strokeWidth: 2.5 });
          stage.add(axes);
          const svg = stage.toSvg();
          return { text: flags.out ? await save(flags.out, svg) : svg };
        },
      },
      integrate: {
        usage: 'math-anim integrate "<expression in x>" --from n --to n',
        about: "Compute the area below a function",
        needs: 1,
        flags: ["from", "to"],
        run([source = ""], flags) {
          const value = iui.iuiIntegrate(iui.iuiParseExpression(source), number(flags, "from") ?? fail("--from is missing"), number(flags, "to") ?? fail("--to is missing"));
          if (!Number.isFinite(value)) fail("there is no finite area between these limits");
          return { data: value, text: String(tidy(value, 10)) };
        },
      },
    },
  },
  export: {
    about: "Turn a scene module into files, the same bytes every time",
    actions: {
      gif: {
        usage: "export gif <scene.js> --out file.gif [--fps n] [--duration ms] [--scale n] [--colors n] [--dither 0..1] [--repeat n] [--shutter 0..1]",
        about: "Write an animated GIF",
        needs: 1,
        flags: [...EXPORT_FLAGS, "colors", "dither", "repeat"],
        async run([path = ""], flags) {
          const out = flags.out ?? fail("--out is missing");
          if (!/\.gif$/i.test(out)) fail("--out must end in .gif");
          const skipped = new Set<string>();
          const { stage, timeline } = await loadScene(path);
          const bytes = await iui.iuiExportGif(stage, timeline, { ...renderOptions(flags, skipped), colors: number(flags, "colors"), dither: number(flags, "dither"), repeat: number(flags, "repeat") });
          return { text: (await save(out, bytes)) + skippedNote(skipped) };
        },
      },
      frames: {
        usage: "export frames <scene.js> --out folder [--fps n] [--duration ms] [--scale n] [--shutter 0..1]",
        about: "Write one PNG per frame",
        needs: 1,
        flags: EXPORT_FLAGS,
        async run([path = ""], flags) {
          const out = flags.out ?? fail("--out is missing");
          const { stage, timeline } = await loadScene(path);
          let count = 0;
          const skipped = new Set<string>();
          for await (const { index, pixels } of iui.iuiRenderFrames(stage, timeline, renderOptions(flags, skipped))) {
            await save(`${out}/frame-${String(index).padStart(5, "0")}.png`, await iui.iuiEncodePng(pixels));
            count++;
          }
          return { text: `wrote ${count} frames to ${out}${skippedNote(skipped)}` };
        },
      },
      sprites: {
        usage: "export sprites <scene.js> --out folder [--fps n] [--columns n] [--name word]",
        about: "Write a sheet of all frames with the CSS that plays it",
        needs: 1,
        flags: [...EXPORT_FLAGS, "columns", "name"],
        async run([path = ""], flags) {
          const out = flags.out ?? fail("--out is missing");
          const name = flags.name ?? "sprite";
          if (!/^[a-z][\w-]*$/i.test(name)) fail("--name must be a plain word");
          const { stage, timeline } = await loadScene(path);
          const skipped = new Set<string>();
          const options = renderOptions(flags, skipped);
          const frames: iui.IuiPixels[] = [];
          for await (const { pixels } of iui.iuiRenderFrames(stage, timeline, options)) frames.push(pixels);
          // One row can be played by CSS alone. Longer clips come with a list of places instead.
          const fitsRow = frames.length * (frames[0]?.width ?? 0) <= 4096;
          const packed = iui.iuiPackSprites(frames, { columns: number(flags, "columns") ?? (fitsRow ? frames.length : undefined) });
          const isRow = packed.sheets.length === 1 && packed.columns >= frames.length;
          const lines: string[] = [];
          for (const [i, sheet] of packed.sheets.entries()) lines.push(await save(`${out}/${name}${packed.sheets.length > 1 ? `-${i}` : ""}.png`, await iui.iuiEncodePng(sheet)));
          if (isRow) lines.push(await save(`${out}/${name}.css`, iui.iuiSpriteCss(name, packed, (frames.length * 1000) / options.fps, `${name}.png`)));
          else lines.push(await save(`${out}/${name}.json`, JSON.stringify(packed.sprites)));
          return { text: lines.join("\n") + skippedNote(skipped) };
        },
      },
    },
  },
  page: {
    about: "A first web page to build on",
    actions: {
      start: {
        usage: "page start --out folder [--name text] [--accent colour]",
        about: "Write a small page with theme, layout and motion",
        flags: ["out", "name", "accent"],
        async run(_words, flags) {
          const out = flags.out ?? fail("--out is missing");
          const files = pageStart({ name: flags.name?.trim() || "Your project", accent: flags.accent ?? "#0f766e" });
          for (const file of Object.keys(files)) if (await stat(`${out}/${file}`).catch(() => null)) fail(`${out}/${file} exists already; choose another folder`);
          const lines: string[] = [];
          for (const [file, content] of Object.entries(files)) lines.push(await save(`${out}/${file}`, content));
          return { text: [...lines, "", "Next, in that folder:", "  npm install github:rikyrism/impactful-ui", "  npm install --save-dev vite", "  npx vite"].join("\n"), data: Object.keys(files) };
        },
      },
      choose: {
        usage: "page choose [--folder folder] [--open yes|no]",
        about: `Show the directions in choices.json as a page on this computer, to choose from. The folder is ${CHOOSE_FOLDER} unless given`,
        flags: ["folder", "open"],
        async run(_words, flags) {
          const folder = flags.folder ?? CHOOSE_FOLDER;
          const { url, choices, missing } = await startChoice(folder, choice(flags, "open", ["yes", "no"], "yes") === "yes");
          const lines = [`${choices.choices.length} directions are on ${url}`];
          if (missing.length > 0) lines.push("", "Still to be written, the page shows them as soon as they are there:", ...missing.map((file) => `  ${file}`));
          return { text: [...lines, "", "Then wait for the answer:", `  impactful-ui page answer${flags.folder ? ` --folder ${flags.folder}` : ""}`].join("\n"), data: { url, missing } };
        },
      },
      answer: {
        usage: "page answer [--folder folder] [--wait seconds]",
        about: "Wait for what was chosen on that page, 100 seconds unless given",
        flags: ["folder", "wait"],
        async run(_words, flags) {
          const outcome = await waitForChoice(flags.folder ?? CHOOSE_FOLDER, positive(flags, "wait", 100));
          if (outcome.status === "waiting") return { data: outcome, text: "nothing chosen yet; run the same command again" };
          const note = outcome.note ? `\nnote: ${outcome.note}` : "";
          if (outcome.status === "others") return { data: outcome, text: `wanted: other directions${note}\nWrite new ones into choices.json and run "page choose" again. The open page changes by itself.` };
          return { data: outcome, text: `chosen: ${outcome.name} (${outcome.id})${note}${outcome.preview ? `\npreview: ${outcome.preview}` : ""}` };
        },
      },
      close: {
        usage: "page close [--folder folder]",
        about: "Close that page",
        flags: ["folder"],
        run: async (_words, flags) => ({ text: (await closeChoice(flags.folder ?? CHOOSE_FOLDER)) ? "closed" : "no page was open" }),
      },
    },
  },
  craft: {
    about: "Design tokens and readable colours",
    actions: {
      theme: {
        usage: "craft theme --accent <colour> [--radius px] [--out file.css]",
        about: "Write a light and dark theme for one brand colour",
        flags: ["accent", "radius", "out"],
        async run(_words, flags) {
          if (number(flags, "radius", 0) < 0) fail("--radius cannot be negative");
          const css = iui.iuiThemeCss({ accent: flags.accent, radius: number(flags, "radius") });
          return { text: flags.out ? await save(flags.out, css) : css };
        },
      },
      contrast: {
        usage: "craft contrast <ink> <ground> [--size px] [--weight n]",
        about: "Measure two colours and suggest a readable one",
        needs: 2,
        flags: ["size", "weight"],
        run([ink = "", ground = ""], flags) {
          const [ratio, needed] = [iui.iuiContrast(ink, ground), iui.iuiNeededContrast(number(flags, "size", 16), number(flags, "weight", 400))];
          const passes = ratio >= needed;
          const suggestion = passes ? undefined : iui.iuiFormatColor(iui.iuiReadableColor(ink, ground, needed));
          return { data: { ratio: tidy(ratio), needed, passes, suggestion }, text: `${iui.iuiFormatContrast(ratio)}, needs ${needed}:1: ${passes ? "readable" : `too low, try ${suggestion}`}`, code: passes ? 0 : 2 };
        },
      },
      rules: {
        usage: "craft rules",
        about: "List what the audit looks for",
        run: () => ({ data: iui.IUI_AUDIT_RULES.map(({ id, title, severity, category, help }) => ({ id, title, severity, category, help })), text: iui.IUI_AUDIT_RULES.map(({ id, title, severity }) => `${id.padEnd(24)} ${severity.padEnd(9)} ${title}`).join("\n") }),
      },
    },
  },
  audit: { about: audit.about, actions: { "": audit } },
  check: { about: "Use pages in a browser and find what is broken", actions: { "": check } },
};

function help(name?: string): string {
  if (name && Object.hasOwn(COMMANDS, name)) {
    const { about, actions } = COMMANDS[name]!;
    return [about, "", ...Object.values(actions).flatMap((action) => [`  impactful-ui ${action.usage}`, `      ${action.about}`])].join("\n");
  }
  return [
    "impactful-ui <command> [flags]",
    "",
    ...Object.entries(COMMANDS).map(([key, { about }]) => `  ${key.padEnd(11)} ${about}`),
    "",
    "Add --json for machine-readable output, or --help after a command for details.",
    "Exit codes: 0 fine, 1 wrong use or failure, 2 something was found.",
  ].join("\n");
}

/** Ties negative numbers to their flag, since `--from -20` would otherwise look like two flags. */
function joinNegatives(args: readonly string[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [word, next] = [args[i]!, args[i + 1]];
    if (/^--[a-z][\w-]*$/.test(word) && next !== undefined && /^-\.?\d/.test(next)) {
      result.push(`${word}=${next}`);
      i++;
    } else result.push(word);
  }
  return result;
}

/** Runs one command line. Kept apart from the process so that tests can call it. */
export async function runCli(args: readonly string[]): Promise<{ output: string; code: number; isError: boolean }> {
  try {
    const [name, ...rest] = args;
    if (name === undefined || name === "help" || name === "--help" || name === "-h") return { output: help(rest[0]), code: 0, isError: false };
    if (name === "version" || name === "--version" || name === "-v") return { output: version(), code: 0, isError: false };
    if (!Object.hasOwn(COMMANDS, name)) return fail(`there is no command "${name}"\n\n${help()}`);
    if (rest.includes("--help") || rest.includes("-h")) return { output: help(name), code: 0, isError: false };
    const { actions } = COMMANDS[name]!;
    const only = actions[""];
    const [word = "", ...after] = rest;
    if (!only && word === "") return { output: help(name), code: 0, isError: false };
    if (!only && !Object.hasOwn(actions, word)) return fail(`${name} has no "${word}"\n\n${help(name)}`);
    const action = only ?? actions[word]!;
    const { values, positionals } = parseArgs({
      args: joinNegatives(only ? rest : after),
      allowPositionals: true,
      options: { json: { type: "boolean" }, ...Object.fromEntries((action.flags ?? []).map((flag) => [flag, { type: "string" as const }])) },
    });
    if (positionals.length < (action.needs ?? 0)) fail(`usage: impactful-ui ${action.usage}`);
    if (!only && positionals.length > (action.needs ?? (word === "spring" ? 1 : 0))) fail(`"${positionals.at(-1)}" is one word too many\nusage: impactful-ui ${action.usage}`);
    const { text, data, code = 0 } = await action.run(positionals, values as Flags);
    return { output: values.json ? JSON.stringify(data ?? { message: text }, null, 2) : text, code, isError: false };
  } catch (error) {
    const known = error instanceof UsageError || error instanceof iui.IuiError || (error as NodeJS.ErrnoException)?.code !== undefined;
    return { output: `impactful-ui: ${known ? (error as Error).message.replace(/^\[impactful-ui\] /, "") : ((error as Error)?.stack ?? String(error))}`, code: 1, isError: true };
  }
}
