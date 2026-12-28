<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="impactful-ui" width="404">
  </picture>
</p>

<p align="center">Motion, graphics and interface quality for the web, in one TypeScript library that is also a skill for coding agents.</p>

<p align="center">
  <a href="https://github.com/rikyrism/impactful-ui/actions/workflows/ci.yml"><img src="https://github.com/rikyrism/impactful-ui/actions/workflows/ci.yml/badge.svg" alt="Checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f766e" alt="License: MIT"></a>
</p>

## What is inside

- **Springs and timelines** that can be interrupted, reversed, scrubbed and tied to scrolling
- **2D scenes** that look the same on canvas, in SVG and as plain pixels
- **3D** with CSS, WebGL or inside a 2D scene, from the same nodes
- **Vector work**: path measuring, trimming, morphing, and a player for JSON clips
- **Math**: plots, graphs and formulas that change step by step
- **Export** to GIF, PNG frames and sprite sheets, byte for byte the same on every run
- **Craft tools**: readable themes from one colour, and an audit with 36 rules for CSS, HTML and components
- **Page helpers**: layout moves, split text, dragging, visibility
- **React** hooks and components, optional

No runtime dependencies. Works on servers. Uses only what you import: a spring adds about 1 kB, a timeline about 14 kB, a scene about 24 kB, all compressed.

## Install in a coding agent

This adds the skill: your agent learns when to use which part, and can run the tools and the audit. It needs Node 22.18 or newer, and no build.

**Any agent.** Asks where to install. Works for Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Windsurf, Cline and many more:

```sh
npx skills add rikyrism/impactful-ui -g
```

Leave out `-g` to add it to the current project only. To skip the questions, name the agent, as in `-a codex -y`.

**Or with what your agent brings along.** Codex has no row, because its plugins do not load a skill from the root of a repository. Use the line above there.

| Agent | Install |
| --- | --- |
| Claude Code | `/plugin marketplace add rikyrism/impactful-ui`<br>`/plugin install impactful-ui@impactful-ui` |
| GitHub Copilot CLI | `copilot plugin marketplace add rikyrism/impactful-ui`<br>`copilot plugin install impactful-ui@impactful-ui` |
| Gemini CLI | `gemini skills install https://github.com/rikyrism/impactful-ui.git` |

Choose one way per agent, or the skill shows up twice. Then start a new session and ask for what you need:

> Use impactful-ui to audit this page and fix what it finds.

As a plugin in Claude Code, each part also has a command of its own. Type `/impactful-ui` to see them, and add what it is about, as in `/impactful-ui:audit src/pages`:

| Command | |
| --- | --- |
| `/impactful-ui:audit` | Check CSS, HTML and components for accessibility, motion and generic looks |
| `/impactful-ui:craft` | Make a readable theme, and check type, spacing, states and copy |
| `/impactful-ui:export` | Turn a scene into a GIF, PNG frames or a sprite sheet |
| `/impactful-ui:math-anim` | Plot functions and animate graphs, formulas and algebra |
| `/impactful-ui:physics` | Tune springs, throws and dragging, or get a CSS easing |
| `/impactful-ui:scene2d` | Draw and animate a scene on canvas or as SVG |
| `/impactful-ui:spatial3d` | Place things in 3D space with cameras, solids and layouts |
| `/impactful-ui:timeline` | Put motion in order with sequences, stagger, scroll and layout moves |
| `/impactful-ui:vector` | Measure, trim and morph SVG paths, or play JSON clips |

Added with `npx skills`, it is one command: `/impactful-ui` in Claude Code, `$impactful-ui` in Codex.

To update, run `npx skills update -g`, or the update command of your agent's plugins.

## Install as a library

The package is not on the npm registry yet. Install it from this repository:

```sh
npm install github:rikyrism/impactful-ui
```

## Start

```ts
import { IuiTimeline, iuiStagger } from "impactful-ui";

new IuiTimeline({ defaults: { duration: 300, ease: "cubic-out" } })
  .from(".title", { y: 16, opacity: 0 })
  .from(".card", { y: 12, opacity: 0 }, { at: "with+80", delay: iuiStagger(40) })
  .play();
```

A value that can change its mind:

```ts
import { IuiMover } from "impactful-ui";

const x = new IuiMover(0, { spring: { duration: 350, bounce: 0.15 } });
x.onChange((value) => (document.querySelector<HTMLElement>(".card")!.style.translate = `${value}px`));
x.to(200);
```

A scene:

```ts
import { IuiEllipse, IuiStage, IuiTimeline } from "impactful-ui";

const stage = new IuiStage({ width: 320, height: 120, label: "A dot moves to the right" });
const dot = new IuiEllipse({ x: 30, y: 60, radius: 14, fill: "#f04e23" });
stage.add(dot);
stage.mount(document.querySelector<HTMLElement>("#scene")!);
new IuiTimeline({ repeat: Infinity, alternate: true }).to(dot, { x: 290 }, { duration: 900, ease: "cubic-in-out" }).play();
```

React:

```tsx
import { useIuiSpring, useIuiStyle } from "impactful-ui/react";

export function Panel({ open }: { open: boolean }) {
  const x = useIuiSpring(open ? 0 : -240);
  return <aside {...useIuiStyle<HTMLElement>(x, (value) => ({ translate: `${value}px` }))}>Menu</aside>;
}
```

## Command line

```sh
npx impactful-ui audit src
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
| [Rendering budget](references/rendering-budget.md) | keeping it smooth |
| [Deterministic export](references/deterministic-export.md) | the same bytes every time |
| [Guides](commands) | one per command |

## Limits

- This is version 0.1. Names can still change, see [the changelog](CHANGELOG.md).
- Without a browser, text and pictures from addresses are not drawn. The tools say so when it happens.
- JSON clips play without scripts, effects, 3D layers and text along paths. `IuiVectorClip` lists what it leaves out.
- The audit reads code and does not open pages. It stays silent when it cannot be sure.
- Browser checks run in Chrome. Firefox and Safari are not covered by automated checks yet.

## Contributing

Bug reports with a small example help most. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for anything that should not be public.

[MIT](LICENSE)
