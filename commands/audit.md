---
description: Check CSS, HTML and components for accessibility, motion and generic looks
argument-hint: "[files or folder]"
disable-model-invocation: true
---

# audit

Finds problems in CSS, SCSS, HTML, JSX, TSX, Vue, Svelte and Astro files, and in styles and templates within JavaScript and TypeScript. Text in plain quotes is passed over. Read only: it changes nothing.

Run it on the source and not on the finished build, where files are joined and names are lost.

## Commands

```sh
impactful-ui audit src
impactful-ui audit src --json
impactful-ui audit --format sarif --out audit.sarif
impactful-ui audit --format github
```

It exits with 2 when there are errors or warnings. Advisories alone count as clean.

## How to work with it

1. Run it on the part that the task is about.
2. Open the code of each finding and confirm it. The tool stays silent about what it cannot know, so silence is not proof.
3. Look for what no tool sees: order of attention, wrong words, missing states, keyboard paths, 200% zoom.
4. Report by effect on people: what it is, where, who is hurt, and the smallest fix.
5. Fix only what was asked for. Then run it again.

## Levels

| Level | Meaning |
| --- | --- |
| error | someone cannot read or use it |
| warning | it hurts people, or looks automatic |
| advisory | worth a look, may be intended |

`impactful-ui craft rules` lists all rules.

## Exceptions

A line comment, with a reason, on the same line or the one before:

```css
/* iui-allow layer-race: sits above a widget from another company */
.notice { z-index: 99999; }
```

Or `impactful.config.json` in the folder where the tool runs:

```json
{
  "ignore": ["legacy"],
  "rules": { "violet-gradient": "off", "text-tiny": "error" },
  "waivers": [{ "rule": "colored-glow", "file": "src/game/**", "reason": "neon signs are the subject" }]
}
```

Exceptions that no longer match anything are listed, so they can be removed. Do not add one just to get a clean result.

## In code

```ts
import { iuiAudit, iuiFormatAudit } from "impactful-ui";

const report = iuiAudit([{ path: "a.css", text: ".a { color: #aaa; background: #fff }" }]);
console.log(iuiFormatAudit(report));
```

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
