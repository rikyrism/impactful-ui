---
description: Refine type, spacing, words, phone layout and error states
argument-hint: "[page or component]"
disable-model-invocation: true
---

# polish

The last round before something goes out. It keeps the idea, the structure and the content, and makes them right.

## Steps

1. **See it first**: run `check` on the page and open the pictures.

   ```sh
   impactful-ui check http://localhost:5173/
   ```

2. **Fix what is broken** before what is not pretty.
3. **Go through the passes** in this order. Each one can undo the one after it.
4. **Run `check` and `audit` again**, and compare the pictures with the first ones.

## Passes

| Pass | Look for |
| --- | --- |
| Words | say it shorter, name the thing, buttons that say what happens, errors that say what to do |
| Type | few sizes with clear steps, lines of 45 to 75 letters, headings that break well, figures that line up |
| Spacing | more room between groups than inside them, edges that line up, no gap that is there by accident |
| Colour | the accent only where it means something, readable in both schemes |
| Phone | order by importance, targets of 44 pixels, nothing behind the keyboard or a fixed bar |
| States | hover, focus, pressed, busy, empty, failed, and done |
| Hard cases | a very long name, no picture, one entry, a thousand entries, a slow connection |
| Motion | short, can be interrupted, gone with less motion |

What the numbers mean stands in [the checklist](../references/ui-craft-checklist.md).

## Limits

- No new sections, features or colours. If the page needs them, say so at the end.
- No other words for facts, prices or legal text without asking.
- Stop when two rounds in a row change nothing that a visitor would notice.

## Report

Say what changed in the order a visitor meets it, what was found and left alone, and what was not checked.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
