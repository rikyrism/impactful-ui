<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="impactful-ui" width="404">
  </picture>
</p>

<h3 align="center">Motion, graphics and interface quality for the web.</h3>
<p align="center">One TypeScript library that is also a skill for your coding agent.</p>

<p align="center">
  <a href="https://github.com/rikyrism/impactful-ui/actions/workflows/ci.yml"><img src="https://github.com/rikyrism/impactful-ui/actions/workflows/ci.yml/badge.svg" alt="Checks"></a>
  <img src="https://img.shields.io/badge/dependencies-0-f04e23" alt="No runtime dependencies">
  <img src="https://img.shields.io/badge/node-22%2B-3c873a" alt="Node 22 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f766e" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#commands"><b>Commands</b></a> ·
  <a href="#use-it-in-code"><b>Code</b></a> ·
  <a href="#command-line"><b>Command line</b></a> ·
  <a href="#documents"><b>Documents</b></a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/showcase-dark.svg">
  <img src="assets/showcase-light.svg" alt="Six drawings: spring curves, staggered bars, a ring in 3D, a shape turning into a star, a plotted function with its area, and colour themes" width="100%">
</picture>

<p align="center"><sub>Drawn by the library itself, in <a href="examples/showcase.mjs">one small file</a>.</sub></p>

## What you get

Everything here is for building websites and web apps. It is not a set of finished buttons and dialogs: you or your agent write the page, and this brings the motion, the theme, the graphics and the checks.

| | |
| --- | --- |
| **Springs and timelines** | Movement that can be interrupted, reversed, scrubbed and tied to scrolling |
| **2D scenes** | The same picture on canvas, in SVG and as plain pixels, with filters, masks, zooming and keyboard access |
| **3D** | With CSS, WebGL or inside a 2D scene: solids, textures, thousands of copies, particles and pointer events |
| **Vector work** | Measuring, morphing, joining and cutting paths, reading SVG files, and a player for JSON clips |
| **Math** | Plots, graphs and formulas that change step by step |
| **Export** | GIF, PNG frames and sprite sheets, with motion blur, in a worker, byte for byte the same on every run |
| **Themes** | Readable light and dark colours from one brand colour |
| **Audit** | 36 rules that find problems in CSS, HTML and components |
| **Check** | Opens your page in a browser, clicks every button, and finds what is dead, covered, cut off or too wide |
| **Page effects** | Layout moves, typing and scrambled text, marquees, accents, sortable lists, pinch to zoom |
| **React** | Hooks, scenes, and components that move between named states |

Works on servers. You only ship what you import: a spring adds about 1 kB, a timeline about 15 kB, a scene about 30 kB, all compressed.

## Install

One line for any agent. It asks where to install:

```sh
npx skills add rikyrism/impactful-ui -g
```

Or follow the steps for yours. Choose one way per agent, or the skill shows up twice.

### Claude Code

Type these inside Claude Code, one after the other:

```
/plugin marketplace add rikyrism/impactful-ui
```

```
/plugin install impactful-ui@impactful-ui
```

The VS Code extension and local sessions in the **Code** tab of Claude Desktop use the same plugins, so there is nothing more to do for them.

### Claude Desktop and claude.ai

For **Chat** and **Cowork**:

1. Open **Customize**, then **Plugins**.
2. Choose **Add**, then **Add marketplace**, and enter `rikyrism/impactful-ui`.
3. Install **impactful-ui** from the list.

Skills need code execution, which is turned on under **Settings**, then **Capabilities**.

### Codex

```sh
npx skills add rikyrism/impactful-ui -g -a codex
```

### Gemini CLI

```sh
gemini skills install https://github.com/rikyrism/impactful-ui.git
```

### GitHub Copilot CLI

```sh
copilot plugin marketplace add rikyrism/impactful-ui
copilot plugin install impactful-ui@impactful-ui
```

### Cursor, Windsurf and others

Add the name of your agent to the line, as in `npx skills add rikyrism/impactful-ui -g -a cursor`:

<details>
<summary><b>Names of 18 more agents</b></summary>
<br>

| Agent | | Agent | |
| --- | --- | --- | --- |
| Cursor | `-a cursor` | Windsurf | `-a windsurf` |
| Cline | `-a cline` | OpenCode | `-a opencode` |
| Antigravity | `-a antigravity` | Kiro | `-a kiro-cli` |
| Zed | `-a zed` | Warp | `-a warp` |
| Junie | `-a junie` | Goose | `-a goose` |
| Amp | `-a amp` | Roo Code | `-a roo` |
| Kilo Code | `-a kilo` | Qwen Code | `-a qwen-code` |
| Trae | `-a trae` | Continue | `-a continue` |
| Droid | `-a droid` | Augment | `-a augment` |

</details>

Leave out `-g` to install for the current project only. Then start a new session.

<details>
<summary><b>Update or remove</b></summary>
<br>

| Installed with | Update | Remove |
| --- | --- | --- |
| `npx skills` | `npx skills update impactful-ui -g` | `npx skills remove impactful-ui -g` |
| Claude Code | `claude plugin marketplace update impactful-ui`<br>`claude plugin update impactful-ui@impactful-ui` | `claude plugin uninstall impactful-ui@impactful-ui` |
| Gemini CLI | install again | `gemini skills uninstall impactful-ui` |
| Copilot CLI | `copilot plugin update impactful-ui@impactful-ui` | `copilot plugin uninstall impactful-ui@impactful-ui` |

</details>

The tools inside the skill need Node 22.18 or newer. There is nothing to build.

## Commands

### From nothing to a finished page

One command does the whole way. Say what you want, in your own language:

```
/impactful-ui a site for my coffee shop, open from four in the afternoon
```

1. It asks the few things it cannot know, and notes them in `DESIGN.md`.
2. It opens a page on your computer with **three directions as real pages**. Look at them large or as a phone, write what to change, and choose one, or ask for others. Your choice goes straight back to the agent.
3. It builds the page, uses it in a browser, fixes what it finds, and tells you what is left.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/choose-dark.png">
  <img src="assets/choose-light.png" alt="The page to choose from: three live previews for a coffee shop below a time ruler, each with its idea, colours and type, and a field for wishes" width="100%">
</picture>

The same works for a site that needs a new look.

### One part at a time

Or ask in your own words, and the agent picks the right part:

> Use impactful-ui to audit this page and fix what it finds.

As a plugin in Claude Code, every part also has its own command. Add what it is about, as in `/impactful-ui:audit src/pages`.

| Command | |
| --- | --- |
| `/impactful-ui:audit` | Check CSS, HTML and components for accessibility, motion and generic looks |
| `/impactful-ui:check` | Open a page in a browser, click every button and find what breaks |
| `/impactful-ui:craft` | Make a readable theme, and check type, spacing, states and copy |
| `/impactful-ui:critique` | Judge a design from what is on the screen and rank what to fix |
| `/impactful-ui:export` | Turn a scene into a GIF, PNG frames or a sprite sheet |
| `/impactful-ui:init` | Note the goal, readers and style of a project in one file |
| `/impactful-ui:math-anim` | Plot functions and animate graphs, formulas and algebra |
| `/impactful-ui:page` | Build a web page from the brief to the finished, checked result |
| `/impactful-ui:physics` | Tune springs, throws and dragging, or get a CSS easing |
| `/impactful-ui:polish` | Refine type, spacing, words, phone layout and error states |
| `/impactful-ui:scene2d` | Draw and animate a scene on canvas or as SVG |
| `/impactful-ui:spatial3d` | Place things in 3D space with cameras, solids and layouts |
| `/impactful-ui:timeline` | Put motion in order with sequences, stagger, scroll and layout moves |
| `/impactful-ui:vector` | Measure, morph and combine SVG paths, or play JSON clips |

Added with `npx skills`, it is a single command: `/impactful-ui` in Claude Code, `$impactful-ui` in Codex.

## Use it in code

The package is not on the npm registry yet. Install it from this repository:

```sh
npm install github:rikyrism/impactful-ui
```

Bring a page in, one part after the other:

```ts
import { IuiTimeline, iuiStagger } from "impactful-ui";

new IuiTimeline({ defaults: { duration: 300, ease: "cubic-out" } })
  .from(".title", { y: 16, opacity: 0 })
  .from(".card", { y: 12, opacity: 0 }, { at: "with+80", delay: iuiStagger(40) })
  .play();
```

<details>
<summary><b>A value that can change its mind</b></summary>
<br>

```ts
import { IuiMover } from "impactful-ui";

const x = new IuiMover(0, { spring: { duration: 350, bounce: 0.15 } });
x.onChange((value) => (document.querySelector<HTMLElement>(".card")!.style.translate = `${value}px`));
x.to(200);
```

</details>

<details>
<summary><b>A scene on canvas</b></summary>
<br>

```ts
import { IuiEllipse, IuiStage, IuiTimeline } from "impactful-ui";

const stage = new IuiStage({ width: 320, height: 120, label: "A dot moves to the right" });
const dot = new IuiEllipse({ x: 30, y: 60, radius: 14, fill: "#f04e23" });
stage.add(dot);
stage.mount(document.querySelector<HTMLElement>("#scene")!);
new IuiTimeline({ repeat: Infinity, alternate: true }).to(dot, { x: 290 }, { duration: 900, ease: "cubic-in-out" }).play();
```

</details>

<details>
<summary><b>A list that people can sort</b></summary>
<br>

```ts
import { iuiSortable } from "impactful-ui";

iuiSortable(document.querySelector<HTMLElement>("#tasks")!, {
  onSort: ({ from, to }) => console.log(`moved from ${from} to ${to}`),
});
```

Works with a mouse, with fingers and with the keyboard.

</details>

<details>
<summary><b>React</b></summary>
<br>

```tsx
import { useIuiSpring, useIuiStyle } from "impactful-ui/react";

export function Panel({ open }: { open: boolean }) {
  const x = useIuiSpring(open ? 0 : -240);
  return <aside {...useIuiStyle<HTMLElement>(x, (value) => ({ translate: `${value}px` }))}>Menu</aside>;
}
```

Or name the states, and let everything inside follow one after the other:

```tsx
import { IuiMotion, type IuiMotionStates } from "impactful-ui/react";

const list: IuiMotionStates = {
  open: { to: { opacity: 1 }, timing: { stagger: 40 } },
  closed: { to: { opacity: 0 }, timing: { when: "after" } },
};
const item: IuiMotionStates = {
  open: { to: { opacity: 1, y: 0 } },
  closed: { to: { opacity: 0, y: 8 }, timing: { duration: 150 } },
};

export function Menu({ open, entries }: { open: boolean; entries: string[] }) {
  return (
    <IuiMotion as="ul" state={open ? "open" : "closed"} goneIn="closed" states={list}>
      {entries.map((entry) => (
        <IuiMotion as="li" key={entry} states={item}>{entry}</IuiMotion>
      ))}
    </IuiMotion>
  );
}
```

</details>

## Command line

```sh
npx impactful-ui page start --out my-site --name "My site"
npx impactful-ui audit src
npx impactful-ui check http://localhost:5173/
npx impactful-ui craft theme --accent "#0f766e" --out theme.css
npx impactful-ui physics spring snappy
npx impactful-ui export gif scene.mjs --out demo.gif
npx impactful-ui help
```

Add `--json` to any command. The audit also writes SARIF and annotations for GitHub Actions.

## Documents

| | |
| --- | --- |
| [API cheatsheet](references/api-cheatsheet.md) | every name on one page |
| [Architecture](references/architecture.md) | how the parts fit together |
| [Motion principles](references/motion-principles.md) | how long, which curve, when not at all |
| [Craft checklist](references/ui-craft-checklist.md) | is this screen finished |
| [Choosing a look](references/choosing-a-look.md) | three directions, shown as real pages |
| [Rendering budget](references/rendering-budget.md) | keeping it smooth |
| [Deterministic export](references/deterministic-export.md) | the same bytes every time |
| [Guides](commands) | one per command |

## Limits

- This is version 0.3. Names can still change, see [the changelog](CHANGELOG.md).
- Without a browser, text and pictures from addresses are not drawn. The tools say so when it happens.
- JSON clips play without scripts, 3D layers and the rarer effects. `IuiVectorClip` lists what it leaves out.
- The audit reads code and does not open pages; `check` does. Neither can say whether a design is good.
- `check` needs Chrome, Chromium or Edge. It does not type into forms, drag or sign in.
- Browser checks run in Chrome. Firefox and Safari are not covered by automated checks yet.

## Contributing

Bug reports with a small example help most. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for anything that should not be public.

[MIT](LICENSE)
