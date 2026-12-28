---
description: Make a readable theme, and check type, spacing, states and copy
argument-hint: "[colour, page or component]"
disable-model-invocation: true
---

# craft

Colours, type, spacing, states and copy. Work through [the checklist](../references/ui-craft-checklist.md) before calling a screen done.

## Quick answers

```sh
impactful-ui craft theme --accent "#0f766e" --out theme.css
impactful-ui craft contrast "#8a8a8a" "#ffffff" --size 14
impactful-ui craft rules
```

`contrast` exits with 2 when text is too hard to read, and names the nearest colour that works.

## Steps

1. **Look first.** Find the tokens, fonts, spacing and components already in use. If there is a system, extend it and skip `theme`.
2. **Name the kind of screen.** Selling, operating, reading and experiencing need different scale, density and motion.
3. **Refine or redesign.** Refining keeps the identity. Redesigning replaces it. Ask when the request leaves it open.
4. **Build all states**: rest, hover, focus, pressed, disabled, busy, error, empty.
5. **Check**: `audit`, then real eyes at 320 and 1280 pixels wide, light and dark.

## Tokens

```ts
import { IUI_DURATIONS, IUI_SPACE, iuiCreatePalette, iuiExitDuration, iuiInnerRadius, iuiThemeCss, iuiTypeScale } from "impactful-ui";

const css = iuiThemeCss({ accent: "#0f766e", radius: 12 });
const dark = iuiCreatePalette({ accent: "#0f766e", scheme: "dark" });
const sizes = iuiTypeScale({ base: 16, ratio: 1.2 });
const inner = iuiInnerRadius(16, 8); // corners that run in parallel
const leave = iuiExitDuration(IUI_DURATIONS.steady); // leaving is quicker than coming
const gap = IUI_SPACE[4];
```

Use colours by role (`--iui-ink`, `--iui-surface`, `--iui-accent`) and never by value inside components. Every text role reaches 4.5:1 on every ground, for any accent.

## Less motion

```ts
import { iuiMotionGuard } from "impactful-ui";

const plan = iuiMotionGuard.plan("entrance");
const distance = plan.travel ? 16 : 0;
const duration = Math.min(300, plan.maxDuration);
iuiMotionGuard.choice = "reduce"; // what a switch on the page would set
```

## Mistakes to avoid

- Cards inside cards, one gap everywhere, a gradient because the space looked empty.
- Placeholders in place of labels, colour as the only sign, focus rings removed.
- Invented numbers, customers or quotes. Mark samples as samples.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
