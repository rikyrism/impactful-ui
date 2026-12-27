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

![A ball falls onto a line, the line gives way, and the name impactful-ui appears](assets/impact.gif)

The animation above was drawn and exported by the library itself, without a browser: [examples/impact.mjs](examples/impact.mjs).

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

## Install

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

## As a skill for coding agents

[SKILL.md](SKILL.md) tells an agent which guide to read for which task. It runs from the sources, without a build, on Node 22.18 or newer. Clone the repository once and link it where your agent looks for skills:

```sh
git clone https://github.com/rikyrism/impactful-ui ~/impactful-ui

mkdir -p ~/.claude/skills && ln -s ~/impactful-ui ~/.claude/skills/impactful-ui   # Claude Code
mkdir -p ~/.codex/skills && ln -s ~/impactful-ui ~/.codex/skills/impactful-ui     # Codex CLI
mkdir -p ~/.gemini/skills && ln -s ~/impactful-ui ~/.gemini/skills/impactful-ui   # Gemini CLI
```

These folders belong to the agents and can change between versions. Their own documentation has the last word.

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
