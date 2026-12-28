---
description: Note the goal, readers and style of a project in one file
argument-hint: "[what the project is]"
disable-model-invocation: true
---

# init

Writes `DESIGN.md` in the root of the project, so that every later session starts from the same facts and does not guess again.

## Steps

1. **Read what is there**: an existing `DESIGN.md` or brief, the README, tokens and styles, two or three typical pages, the logo. An existing `DESIGN.md` is extended, never replaced without asking.
2. **Ask what files cannot tell**, at most four short questions in one go:
   - Who comes here, and in what situation?
   - What should they do or know when they leave?
   - What must stay as it is: name, colours, words, legal text?
   - What would make a finished result feel wrong?
3. **Do not ask for a look.** In a project without one, the look is chosen from real previews in [page](page.md), not from adjectives.
4. **Write the file**, short enough to be read every time: under 80 lines.
5. **Show it** and correct what the user corrects.

## The file

```markdown
# Design of <name>

## Purpose
What it is, in one sentence. What people should do here.

## People
Who they are, where and on what device, what they know already.

## Truths
Facts, prices, proof and words that may be used. What must never be claimed.

## Look
The idea in one sentence. Colours by role, typefaces with their use, spacing, corners, pictures.

## Motion
What moves and why, how long, what stays still.

## Avoid
What does not fit, with the reason.

## Open
What is still missing, and who can answer it.
```

Leave out sections that nobody can fill yet, and list them under **Open**. Mark guesses as guesses.

## Mistakes to avoid

- Adjectives without consequences. "Modern and clean" decides nothing; "one typeface, no shadows, lines instead of boxes" does.
- Copying every token into the file. Name the file that holds them.
- Secrets, names of customers or internal numbers. The file is part of the project and may be public.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
