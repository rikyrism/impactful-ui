# Choosing a look

For a site without a look, or one that gets a new one. People choose far better between real pages than between adjectives, so three directions are drawn and shown before anything is built.

## When to do it

| Situation | Do |
| --- | --- |
| Nothing there yet, or a new look is wanted | three directions |
| There is a look, and a page is added | keep the look, no choice needed |
| The user described the look, or gave a design | build that |
| The user says "just decide" | choose the strongest yourself and say why in one line |

## Three directions that differ

1. Write down what is special about this subject: how it works, where it happens, what its people know by heart.
2. Collect at least six things from that world: signs, papers, tools, places, habits. Not from other websites.
3. Drop what every competitor does, and its plain opposite.
4. Keep the three that tell a different story. They have to differ in at least three of these: layout, type, colour, pictures, the way it moves. The same page in three colours is one direction.
5. Give each one idea that the page is remembered by, and make sure the real content fits it.

Suggest the one you believe in, and say what is hard about each. The familiar way, well done, stands below them as a fourth choice.

## Previews

One HTML file each, in `.iui/choose`:

- the real first screen and the start of the next section, with the real name and real words
- styles inside the file, no build step, nothing from other sites that is not needed
- works at 1280 and at 390 pixels wide
- moves the way the finished page would, briefly, and stands still with less motion
- shows what is made up as made up; no invented customers, numbers or prices that look real

About 60 to 150 lines are enough. It is a sketch of the idea and not the first version of the site.

## Showing them

Write `.iui/choose/choices.json`:

```json
{
  "title": "How should Harbour feel?",
  "language": "en",
  "choices": [
    {
      "id": "tide-table",
      "name": "Tide table",
      "idea": "The day as a printed tide table: what leaves when, and from which pier.",
      "risk": "needs times that are really kept up to date.",
      "colors": ["#0b2a3c", "#f2efe6", "#e4572e"],
      "type": "Narrow and sturdy",
      "suggested": true
    },
    { "id": "ship-log", "name": "Ship log", "idea": "One long page of a log, line by line." },
    { "id": "flags", "name": "Signal flags", "idea": "Every section is a flag with its own meaning." }
  ],
  "familiar": { "name": "Large photo and three services", "idea": "Quickly understood, and like most others." }
}
```

`id` also names the preview, here `tide-table.html`. `language` is `en` or `id`; for others add all `words`, and the command names those that are missing. Write everything in the language of the user.

```sh
impactful-ui page choose
impactful-ui page answer
```

1. `page choose` opens the page in the browser and prints its address. Give the address to the user as well. Previews may follow later, the page shows each one as soon as it is there.
2. `page answer` waits up to 100 seconds. Nothing chosen yet means: run it again. Do not build in the meantime.
3. **Other directions wanted:** read the note, write three new ones that share nothing with those before, and run `page choose` again. The open page changes by itself. After two such rounds, ask what is missing.
4. **Chosen:** follow the note. The preview decides layout, type, colour and motion. Then close the page:

```sh
impactful-ui page close
```

The page runs only on this computer, under an address that cannot be guessed. If it cannot be opened, for example on a remote machine, describe the three directions in the conversation and ask there.

## After the choice

Write the look into `DESIGN.md`, as in [init](../commands/init.md): the idea, colours by role, typefaces, what moves. Then build. The preview is the measure, but its code is not the start: the real page gets proper structure, all states and the checks.
