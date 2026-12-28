---
description: Build a web page from the brief to the finished, checked result
argument-hint: "[what the page is for]"
disable-model-invocation: true
---

# page

A website, landing page or screen that people can use. Graphics and motion serve the page, never the other way round.

## Quick answers

```sh
impactful-ui page start --out my-site --name "My site" --accent "#0f766e"
impactful-ui page choose
impactful-ui page answer
```

`page start` writes `index.html`, `theme.css`, `style.css` and `main.ts`: readable without scripts, responsive, light and dark. It never overwrites a file. In a project that has pages already, follow its structure and skip this. `page choose` and `page answer` let the user pick a direction in the browser.

## Steps

1. **Settle the brief.** Who comes, what they want to do, and what should happen at the end. Ask when that is missing. Everything else can be a sensible guess that you name.
2. **Choose the look together** when there is none yet, or a new one is wanted: three directions as real previews on a local page, where the user picks one. How is in [choosing a look](../references/choosing-a-look.md). Write no page before the answer.
3. **Collect what is real**: product, screenshots, photos, prices, words. What is missing gets a visible placeholder and goes on a list for the user. Never invent customers, numbers or quotes.
4. **Plan before code.** One line per section: its point, and what proves it. A section without either is left out. Show the plan when the page is large.
5. **Set up the look**: one typeface with character, one accent, one recurring idea. The theme comes from [craft](craft.md).
6. **Write the HTML first.** It has to make sense without styles and scripts.
7. **Lay it out from 360 pixels upwards**, then for wide screens. Change the rhythm between sections.
8. **Add motion last**, at most one focal moment per view.
9. **Use it**: run [check](check.md) on the running page and `audit` on the source, open the pictures, and try it by keyboard and with less motion. Fix what is true.

## What the first view needs

| Kind of page | Comes first | Then |
| --- | --- | --- |
| Product or tool | what it does, and the thing itself at work | how to start |
| Service or shop | what you get, where, for how much | order or contact |
| Portfolio or event | the work, or date and place | details |
| Documentation | what to do now, and a search | reference |
| Dashboard | what needs attention today | the rest of the data |

A page about a tool shows the tool in use, in a setting its readers know: a form, a menu, a list, a checkout. Balls and cubes explain nothing, unless shapes are the product.

## Which part for what

| On the page | Use |
| --- | --- |
| Entrance of the first view | `IuiTimeline` with `.from()` |
| Filter, sort or move cards | `iuiFlip` |
| Open and close a part | `iuiExpand`, or `IuiMotion` in React |
| List that people arrange | `iuiSortable` |
| Follow the scrolling | `iuiScrollLink` |
| Play something once it is visible | `iuiPlayWhenVisible` |
| Sheet or card moved by hand | `iuiDragElement` |
| Photo to look at closely | `iuiPinchZoom` |
| Band of logos | `iuiMarquee`, with a pause button |
| Answer to a press | `iuiAccent` |
| Diagram or explanation | `IuiStage` |
| Object that is worth turning around | `IuiWebglSpace`, loaded when it comes near |

## Example

A menu that opens where its button is, and a filter whose cards glide:

```ts
import { iuiExpand, iuiFlip } from "impactful-ui";

const toggle = document.querySelector<HTMLButtonElement>("#menu-button")!;
const menu = document.querySelector<HTMLElement>("#menu")!;
toggle.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") !== "true";
  toggle.setAttribute("aria-expanded", String(open));
  void iuiExpand(menu, open, { duration: 240 });
});

const cards = [...document.querySelectorAll<HTMLElement>(".card")];
document.querySelector("#only-new")!.addEventListener("click", () => {
  void iuiFlip(cards, () => cards.forEach((card) => (card.hidden = !card.matches(".new"))), { size: false });
});
```

Both ask for the wanted amount of motion themselves.

## Mistakes to avoid

- A list of features where people wanted to see the product.
- The same section three times: heading, text, three cards.
- Effects that show what the library can do and not what the page is about.
- Text that would fit any other company. Put another name in, and if it still works, write it again.
- A headline that only appears after a script has run.
- Code samples and tables that are cut off on a phone.

## Report

Say what was built and where it runs, which text or pictures are still placeholders, what was checked, and what was not.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
