---
description: Open a page in a browser, click every button and find what breaks
argument-hint: "[address]"
disable-model-invocation: true
---

# check

Uses a page the way people do, and reports what does not work. [audit](audit.md) reads the source, `check` looks at the result. A page can pass one and fail the other.

## Commands

```sh
impactful-ui check http://localhost:5173/
impactful-ui check http://localhost:5173/ http://localhost:5173/prices --width 1440,768,360
impactful-ui check http://localhost:5173/ --out pictures --json
impactful-ui check https://example.com/ --click no
```

It needs Chrome, Chromium or Edge; `CHROME_PATH` points to another place. A small page takes about 15 seconds, one with hundreds of controls up to two minutes. It exits with 2 when something was found.

Start the site first, in the background, and stop it afterwards if you started it.

## What it finds

| | |
| --- | --- |
| **Broken** | errors on the page, files and pictures that do not load, links that lead nowhere |
| **Dead** | buttons, tabs, switches and menu entries that change nothing, also those that only show after a click |
| **In the way** | controls that lie under something else, or are hard to hit |
| **Does not fit** | pages that scroll sideways, text on text, text that is cut off |
| **Hard to see** | text without enough contrast on its real background, whole screens that show nothing |

It looks at each width in light and dark, and leaves a picture of each in `.iui/check`.

## Safe by default

- It clicks only on pages of this computer. For others it asks for `--click no`.
- Requests that may change data are held back and listed. `--changes yes` lets them through: only for a test database, and only after the user agreed.
- Downloads are refused, and questions of the page are answered with no.

## How to work with it

1. Read the findings and confirm each in the code. A button may be meant for later, but then it should not be there yet.
2. **Open the pictures.** Nothing here measures whether the page is good, or whether a drawing lies on a word.
3. Fix, and run it again.
4. Say what it does not cover: typing into forms, dragging, signing in, other browsers, real phones.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
