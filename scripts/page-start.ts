import { iuiThemeCss } from "../src/index.ts";

export interface PageStart {
  name: string;
  accent: string;
}

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);

/** Files of a small page that works, reads well and moves with purpose. The words say what belongs there. */
export function pageStart({ name, accent }: PageStart): Record<string, string> {
  const title = escape(name);
  const entry = (kind: string, heading: string, text: string) => `          <li data-iui-key="${heading.toLowerCase()}" data-kind="${kind}">
            <h3>${heading}</h3>
            <p>${text}</p>
          </li>`;
  return {
    "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <meta name="description" content="One sentence for search results: what ${title} is and who it is for.">
    <link rel="stylesheet" href="./theme.css">
    <link rel="stylesheet" href="./style.css">
    <script type="module" src="./main.ts"></script>
  </head>
  <body>
    <a class="skip" href="#content">Skip to content</a>
    <header class="wide bar">
      <a class="name" href="./">${title}</a>
      <nav aria-label="Main">
        <a href="#work">Work</a>
        <a href="#questions">Questions</a>
      </nav>
    </header>
    <main id="content">
      <section class="wide opening">
        <div class="lead">
          <h1>Say what ${title} does in one line</h1>
          <p>Then who it is for and what changes for them. Two sentences are enough.</p>
          <a class="button" href="#work">See the work</a>
        </div>
        <figure class="proof">
          <p>Show the real thing here: a screenshot, a photo, or a part people can try.</p>
        </figure>
      </section>
      <section class="wide" id="work" aria-labelledby="work-title">
        <h2 id="work-title">Let people find their own case</h2>
        <div class="choices" role="group" aria-label="Show">
          <button type="button" data-show="all" aria-pressed="true">Everything</button>
          <button type="button" data-show="new" aria-pressed="false">For newcomers</button>
          <button type="button" data-show="team" aria-pressed="false">For teams</button>
        </div>
        <ul class="entries">
${entry("new", "First", "Replace this with something real, and name the result it brings.")}
${entry("team", "Second", "Not every entry needs the same length. Say what there is to say.")}
${entry("new", "Third", "Leave entries out that nobody would miss.")}
${entry("team", "Fourth", "Four good ones are better than nine that sound alike.")}
        </ul>
      </section>
      <section class="wide" id="questions" aria-labelledby="questions-title">
        <h2 id="questions-title">Questions people really ask</h2>
        <details>
          <summary>What does it cost?</summary>
          <p>Answer in the first sentence. Explain afterwards.</p>
        </details>
        <details>
          <summary>How do I begin?</summary>
          <p>Name the first step, and how long it takes.</p>
        </details>
      </section>
    </main>
    <footer class="wide">
      <p>${title}. Add a way to reach you.</p>
    </footer>
  </body>
</html>
`,
    "theme.css": iuiThemeCss({ accent }),
    "style.css": `*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: var(--iui-page); color: var(--iui-ink); font: 1.0625rem/1.6 ui-sans-serif, system-ui, sans-serif; }
h1, h2, h3 { margin: 0; line-height: 1.12; text-wrap: balance; }
h1 { font-size: clamp(2.25rem, 1.4rem + 4vw, 4.25rem); letter-spacing: -0.025em; }
h2 { font-size: clamp(1.625rem, 1.3rem + 1.6vw, 2.5rem); letter-spacing: -0.015em; }
h3 { font-size: 1.25rem; }
p { margin: 0; max-width: 62ch; }
a { color: inherit; text-underline-offset: 0.2em; }
:focus-visible { outline: 2px solid var(--iui-focus); outline-offset: 2px; }

.wide { width: min(100% - 2.5rem, 72rem); margin-inline: auto; }
.skip { position: absolute; left: 1rem; top: -4rem; padding: 0.75rem 1rem; background: var(--iui-surface); color: var(--iui-ink); }
.skip:focus { top: 1rem; }
.bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 2rem; padding-block: 1rem; }
.bar a { display: inline-flex; align-items: center; min-height: 2.75rem; text-decoration: none; }
.bar nav { display: flex; gap: 1.5rem; }
.name { font-weight: 700; }

section { padding-block: clamp(3rem, 2rem + 5vw, 7rem); }
.opening { display: grid; gap: 2.5rem; align-items: center; }
.lead { display: grid; gap: 1.25rem; justify-items: start; }
.lead p { font-size: 1.1875rem; color: var(--iui-ink-muted); }
.proof { display: grid; place-items: center; min-height: 20rem; margin: 0; padding: 2rem; background: var(--iui-accent-tint); border-radius: var(--iui-radius); }

.button, .choices button { display: inline-flex; align-items: center; min-height: 2.75rem; padding: 0.5rem 1.25rem; border: 1px solid transparent; border-radius: var(--iui-radius-control); font: inherit; font-weight: 600; cursor: pointer; }
.button { background: var(--iui-accent); color: var(--iui-accent-ink); text-decoration: none; }
.choices { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-block: 1.5rem 2rem; }
.choices button { background: var(--iui-surface); color: var(--iui-ink); border-color: var(--iui-line-strong); }
.choices button[aria-pressed="true"] { background: var(--iui-ink); color: var(--iui-page); }

.entries { display: grid; gap: 2rem 3rem; margin: 0; padding: 0; list-style: none; }
.entries li { display: grid; gap: 0.5rem; align-content: start; padding-top: 1rem; border-top: 1px solid var(--iui-line-strong); }
.entries [hidden] { display: none; }

details { border-bottom: 1px solid var(--iui-line); }
h2 + details { margin-top: 1.5rem; }
summary { padding-block: 1rem; font-weight: 600; cursor: pointer; }
details p { padding-bottom: 1.25rem; }
footer { padding-block: 2rem 3rem; color: var(--iui-ink-muted); }

@media (min-width: 48rem) {
  .opening { grid-template-columns: 1.1fr 1fr; gap: 4rem; }
  .entries { grid-template-columns: 1fr 1fr; }
}
`,
    "main.ts": `import { IuiTimeline, iuiFlip, iuiMotionGuard, iuiStagger } from "impactful-ui";

// One entrance, for the part people see first. Without scripts the page is simply there.
if (iuiMotionGuard.plan("entrance").travel) {
  new IuiTimeline({ defaults: { duration: 320, ease: "cubic-out" } })
    .from(".lead > *", { y: 14, opacity: 0 }, { delay: iuiStagger(50) })
    .from(".proof", { opacity: 0, scale: 0.98 }, { at: "with+120" })
    .play();
}

// Entries glide to their new places, so that people see what stayed.
const entries = [...document.querySelectorAll<HTMLElement>(".entries li")];
const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-show]")];
for (const button of buttons) {
  button.addEventListener("click", () => {
    const wanted = button.dataset.show;
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    void iuiFlip(entries, () => {
      for (const entry of entries) entry.hidden = wanted !== "all" && entry.dataset.kind !== wanted;
    }, { size: false });
  });
}
`,
  };
}
