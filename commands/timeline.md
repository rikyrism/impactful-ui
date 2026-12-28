---
description: Put motion in order with sequences, stagger, scroll and layout moves
argument-hint: "[page or component]"
disable-model-invocation: true
---

# timeline

Several movements in one order, on a clock that can be played, reversed, scrubbed and rendered.

## Quick answers

```sh
impactful-ui timeline ease cubic-out
impactful-ui timeline eases
impactful-ui timeline stagger --count 8 --step 40 --from center --limit 300
impactful-ui timeline check scene.mjs
```

`check` samples a scene and reports values that jump. `--loop yes` also compares the end with the start.

## Example

```ts
import { IuiTimeline, iuiMotionGuard, iuiStagger } from "impactful-ui";

const intro = new IuiTimeline({ defaults: { duration: 300, ease: "cubic-out" } })
  .from(".title", { y: 16, opacity: 0 })
  .from(".item", { y: 12, opacity: 0 }, { at: "with+80", delay: iuiStagger(40, { limit: 300 }) })
  .label("ready")
  .to(".badge", { scale: [0.96, 1] }, { at: "ready-100" });

if (iuiMotionGuard.plan("move").run) intro.play();
else intro.finish();
```

## Where a step starts

| `at` | Meaning |
| --- | --- |
| left out, `"end"` | after everything so far |
| `"with"` | together with the step before |
| `"after"` | when the step before ends |
| `"ready"` | at a label |
| `1200` | at that time in ms |
| `"with+80"`, `"end-100"` | any of these, moved |

Values can be a number, a string with units or colours, a list to pass through, or `{ from, to, duration, ease }`. `play()`, `pause()`, `reverse()`, `seek()`, `rate`, `progress` and `finished` do what they say. `revert()` puts everything back.

## Scrolling

```ts
import { IuiTimeline, iuiScrollLink } from "impactful-ui";

const section = document.querySelector("section")!;
const parallax = new IuiTimeline({ defaults: { ease: "linear" } }).to(".photo", { y: [-40, 40] }, { duration: 1000 });
iuiScrollLink({ target: section, range: "through" }).drive(parallax, { halfLife: 60 });
```

Never take over scrolling itself. Content has to be readable without the effect.

## Layout moves

```ts
import { iuiExpand, iuiFlip } from "impactful-ui";

const list = document.querySelector("ul")!;
await iuiFlip(() => list.querySelectorAll("li"), () => list.append(list.firstElementChild!));
await iuiExpand(document.querySelector<HTMLElement>(".details")!, true);
```

`iuiFlip` measures, runs the change, and glides from old to new places. Elements with the same `data-iui-key` count as one, even when they were replaced. Pass `size: false` for text, which would look squeezed.

## Ready-made effects

```ts
import { IuiTimeline, iuiAccent, iuiAlong, iuiAnimateNative, iuiMarquee, iuiPlayText, iuiScramble, iuiTyping } from "impactful-ui";

const title = document.querySelector<HTMLElement>("h1")!;
iuiPlayText(title, iuiScramble("Made for you", { order: "center" }));
iuiPlayText(document.querySelector<HTMLElement>(".prompt")!, iuiTyping(["fast", "calm"], { eraseLast: true }), { repeat: Infinity });
iuiAccent(".save", "pop"); // pulse, pop, wiggle, shake, bounce, flash, highlight
const logos = iuiMarquee(document.querySelector<HTMLElement>(".logos")!, { speed: 40 });
document.querySelector(".pause")!.addEventListener("click", () => logos.pause());
new IuiTimeline().to(iuiAlong(".plane", "M0 80 C80 0 160 0 240 80", { turn: true }), { progress: [0, 1] }, { duration: 1200 }).play();
iuiAnimateNative(".card", { y: [12, 0], opacity: [0, 1] }, { duration: 300 }); // runs in the browser, smooth while scripts are busy
```

Screen readers get the finished text once, without the flicker.

## Mistakes to avoid

- `setTimeout` chains. They cannot be reversed, sought or exported.
- The same entrance on every section. One focal moment per view is enough.
- Hiding content in CSS and showing it by script. If the script fails, the page stays empty. Use `.from()`.
- A stagger that grows with the list. Give it a `limit`.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
