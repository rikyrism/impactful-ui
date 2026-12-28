---
description: Judge a design from what is on the screen and rank what to fix
argument-hint: "[page or address]"
disable-model-invocation: true
---

# critique

An honest opinion on a page, from pictures of the running page and not from its code. Changes nothing.

## Steps

1. **Know the purpose.** Read `DESIGN.md` if there is one. Otherwise say in one line whom the page is for and what it should achieve, and mark that as a guess.
2. **Get pictures** at 1440 and 360 wide, light and dark. For a page on this computer:

   ```sh
   impactful-ui check http://localhost:5173/
   ```

   It writes them to `.iui/check` and also reports what is broken. Without a browser, ask the user for screenshots and say what could not be seen.
3. **Open every picture and look** before reading any code. Write down the first thing you notice, the second, and what you would do next. Compare that with the purpose.
4. **Go through the questions** below. Skip what does not apply.
5. **Rank.** At most seven points, the ones that cost the page most first.

## Questions

| Ask | A bad sign |
| --- | --- |
| What is this, and for whom? | not answered on the first screen |
| What should I do? | three buttons of the same weight, or none |
| Is there proof? | claims without the product, prices, places or people |
| Could this be any other company? | the name can be swapped without anyone noticing |
| Where does the eye go? | everything is equally loud |
| Does the rhythm change? | the same block three times in a row |
| Is it easy to read? | long lines, grey on grey, headings close to the wrong text |
| Does it work on a phone? | shrunk and not rearranged, covered text, tiny targets |
| Does motion help? | it delays reading, or shows off |
| What happens when things go wrong? | no empty, slow or failed state |

## The answer

```markdown
**Verdict:** one or two plain sentences.

**Works well:** what to keep, and why. Up to three points.

**To fix, most important first:**
1. What is wrong, where, what it costs the visitor, and the smallest change that solves it.

**Not seen:** pages, states or devices that were left out.
```

Then offer to fix the first points with [polish](polish.md), or a new look with [page](page.md) when the idea itself is weak. Start only when the user says so.

## Mistakes to avoid

- Praise to be polite, or faults to look thorough.
- Taste as fact. Say what a visitor loses. If nothing is lost, leave it out.
- "Improve the hierarchy." Name the element and the change.
- A clean `audit` or `check` as proof of good design. They find faults, not boredom.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
