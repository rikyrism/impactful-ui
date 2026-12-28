import { iuiThemeCss } from "../src/index.ts";
import type { Choice, Choices } from "./choose-data.ts";

const WORDS = {
  en: {
    waiting: "Your agent is waiting for your choice",
    lead: "Every picture is a real page. Open one to see it large, move around in it, and see how it looks on a phone.",
    suggested: "Suggested",
    open: "Open large",
    drawing: "Being drawn",
    risk: "Keep in mind",
    familiar: "Or the familiar way",
    note: "Anything to change? You can leave this empty.",
    others: "Show me others",
    build: "Build this one",
    pick: "Choose this one",
    first: "Choose one first",
    desktop: "Desktop",
    phone: "Phone",
    width: "Width",
    replay: "Play again",
    previous: "Previous",
    next: "Next",
    close: "Close",
    sent: "Sent to your agent",
    sentText: "It builds this one now. You can close this page and go back to the conversation.",
    more: "Looking for others",
    moreText: "New directions appear here by themselves. You can leave this page open.",
    lost: "This page has lost its connection. Tell your agent in the conversation what you chose.",
  },
  id: {
    waiting: "Agent menunggu pilihanmu",
    lead: "Setiap gambar adalah halaman sungguhan. Buka untuk melihatnya lebih besar, mencobanya, dan melihat tampilannya di HP.",
    suggested: "Disarankan",
    open: "Buka besar",
    drawing: "Sedang digambar",
    risk: "Yang perlu diingat",
    familiar: "Atau cara yang sudah lazim",
    note: "Ada yang mau diubah? Boleh dikosongkan.",
    others: "Tampilkan yang lain",
    build: "Bangun yang ini",
    pick: "Pilih yang ini",
    first: "Pilih satu dulu",
    desktop: "Desktop",
    phone: "HP",
    width: "Lebar",
    replay: "Putar lagi",
    previous: "Sebelumnya",
    next: "Berikutnya",
    close: "Tutup",
    sent: "Terkirim ke agent",
    sentText: "Yang ini mulai dibangun. Halaman ini boleh ditutup, lalu kembali ke percakapan.",
    more: "Mencari arah yang lain",
    moreText: "Arah baru akan muncul di sini dengan sendirinya. Biarkan halaman ini terbuka.",
    lost: "Sambungan halaman ini terputus. Sampaikan pilihanmu ke agent lewat percakapan.",
  },
};
type Words = Record<keyof typeof WORDS.en, string>;
export const LANGUAGES = Object.keys(WORDS);
export const WORD_NAMES = Object.keys(WORDS.en);

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);

const STYLE = `
:root { --page: #f4f4f2; --card: #ffffff; --well: #e6e6e2; }
@media (prefers-color-scheme: dark) { :root { --page: #15171a; --card: #1e2125; --well: #0d0f11; } }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: var(--page); color: var(--iui-ink); font: 1rem/1.5 ui-sans-serif, system-ui, sans-serif; }
h1, h2, p { margin: 0; }
h1 { max-width: 22ch; font-size: clamp(2rem, 1.3rem + 2.6vw, 3.5rem); line-height: 1.05; letter-spacing: -0.03em; font-weight: 750; text-wrap: balance; overflow-wrap: anywhere; }
button, input { font: inherit; color: inherit; }
button { display: inline-flex; align-items: center; justify-content: center; min-height: 2.75rem; padding: 0.25rem 1rem; border: 1px solid var(--iui-line-strong); border-radius: 8px; background: transparent; font-weight: 600; cursor: pointer; transition: background-color var(--iui-time-instant), transform var(--iui-time-instant); }
button:hover { background: color-mix(in oklab, var(--iui-ink) 8%, transparent); }
button:active { transform: scale(0.98); }
button.go { border-color: transparent; background: var(--iui-accent); color: var(--iui-accent-ink); }
button.go:hover { background: color-mix(in oklab, var(--iui-accent) 88%, var(--iui-ink)); }
button[aria-pressed="true"] { background: var(--iui-ink); color: var(--page); }
.wide { width: min(100% - 2.5rem, 90rem); margin-inline: auto; }
.top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 2rem; padding-block: 1.25rem; }
.mark { display: flex; align-items: center; gap: 0.5rem; font-weight: 700; letter-spacing: -0.01em; }
.mark path { fill: none; stroke: currentColor; stroke-width: 5; stroke-linecap: round; }
.mark circle { fill: var(--iui-accent); }
.quiet { color: var(--iui-ink-muted); }
.intro { display: grid; gap: 1rem 4rem; align-items: end; padding-block: clamp(1rem, 3vw, 2.5rem) 2rem; }
.intro p { max-width: 52ch; color: var(--iui-ink-muted); }
main { flex: 1; padding-bottom: 2rem; }

.ruler { position: relative; display: none; height: 3.25rem; margin-bottom: 1rem; }
.ruler::before { content: ""; position: absolute; inset: auto 0 0; height: 10px; border-bottom: 1px solid var(--iui-line-strong); background: repeating-linear-gradient(90deg, var(--iui-line-strong) 0 1px, transparent 1px 2.5%); }
.head { position: absolute; left: 0; bottom: 0; display: grid; justify-items: center; width: 0; transition: transform var(--iui-time-broad) var(--iui-ease-snappy); }
.head b { display: grid; place-items: center; min-width: 2.25rem; height: 1.5rem; border-radius: 12px; background: var(--iui-accent); color: var(--iui-accent-ink); font: 700 0.875rem/1 ui-monospace, monospace; }
.head::after { content: ""; width: 2px; height: 1.5rem; background: var(--iui-accent); }

.cards { display: grid; gap: 2.5rem; margin: 0; padding: 0; border: 0; min-width: 0; }
.card { display: grid; align-content: start; gap: 0.75rem; min-width: 0; cursor: pointer; }
.view { position: relative; overflow: hidden; aspect-ratio: 16 / 10; border-radius: 10px; background: var(--well); box-shadow: 0 0 0 1px var(--iui-line); transition: box-shadow var(--iui-time-quick); }
.card:hover .view { box-shadow: 0 0 0 2px var(--iui-line-strong); }
.card:has(input:checked) .view { box-shadow: 0 0 0 3px var(--iui-accent); }
.card:has(input:focus-visible) .view { outline: 2px solid var(--iui-ink); outline-offset: 5px; }
.view iframe { position: absolute; top: 0; left: 0; width: 1280px; height: 800px; border: 0; background: #fff; transform-origin: 0 0; pointer-events: none; opacity: 0; transition: opacity var(--iui-time-steady); }
.view.ready iframe { opacity: 1; }
.wait { position: absolute; inset: 0; display: grid; place-items: center; color: var(--iui-ink-muted); }
.ready .wait { display: none; }
.view:not(.ready) + .name button { visibility: hidden; }
.name { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.625rem; }
.name button { margin-left: auto; }
.name input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; accent-color: var(--iui-accent); outline: none; }
.name h2 { font-size: 1.375rem; line-height: 1.2; letter-spacing: -0.015em; overflow-wrap: anywhere; }
.tag { padding: 0.125rem 0.625rem; border-radius: 99px; background: var(--iui-accent-tint); font-size: 0.875rem; font-weight: 600; }
.card p { max-width: 60ch; overflow-wrap: anywhere; }
.look { display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem 0.75rem; font-size: 0.9375rem; color: var(--iui-ink-muted); }
.swatches { display: flex; }
.swatches i { width: 1.75rem; height: 1.25rem; box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--iui-ink) 22%, transparent); }
.swatches i:first-child { border-radius: 5px 0 0 5px; }
.swatches i:last-child { border-radius: 0 5px 5px 0; }
.familiar { display: grid; gap: 0.25rem; margin-top: 2.5rem; padding-top: 1.25rem; border-top: 1px solid var(--iui-line-strong); cursor: pointer; }
.familiar h2 { font-size: 1.0625rem; }
.familiar p { padding-left: 1.875rem; max-width: 70ch; color: var(--iui-ink-muted); }
.familiar:has(input:focus-visible) { outline: 2px solid var(--iui-ink); outline-offset: 5px; }

.bar { position: sticky; bottom: 0; z-index: 1; background: var(--card); border-top: 1px solid var(--iui-line); }
.bar form { display: flex; flex-wrap: wrap; align-items: center; gap: 0.625rem; padding-block: 0.875rem; }
.bar input { flex: 1 1 18rem; min-width: 0; min-height: 2.75rem; padding: 0.25rem 0.875rem; border: 1px solid var(--iui-line-strong); border-radius: 8px; background: var(--page); }
.bar input::placeholder { color: var(--iui-ink-muted); opacity: 1; }
.bar p { flex-basis: 100%; }
.done { display: grid; gap: 1rem; align-content: center; min-height: 60vh; }
.done h1 { outline: none; }
.done p { max-width: 52ch; }

dialog { width: 100vw; height: 100vh; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: var(--page); color: var(--iui-ink); }
dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
.tools, .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding: 0.75rem 1.25rem; }
.tools h2 { margin-right: auto; font-size: 1.25rem; letter-spacing: -0.015em; }
.pair { display: flex; gap: 0.25rem; }
.stage { display: grid; justify-items: center; background: var(--well); overflow: hidden; }
.stage iframe { width: 100%; height: 100%; border: 0; background: #fff; }
.stage.phone { padding-block: 1rem; }
.stage.phone iframe { width: min(390px, 100%); height: min(844px, 100%); border-radius: 18px; }
.foot p { flex: 1 1 20rem; max-width: 80ch; margin-right: auto; color: var(--iui-ink-muted); }

@media (min-width: 56rem) {
  .intro { grid-template-columns: 1.3fr 1fr; }
  .cards { grid-template-columns: repeat(var(--count), minmax(0, 1fr)); gap: 1.75rem; }
  .ruler { display: block; }
}
@media (max-width: 40rem) {
  .bar button { flex: 1; }
  .foot p { display: none; }
  .foot button { flex: 1; }
}`;

// Plain script for the browser: no library, so that the page is there at once.
const SCRIPT = `
const data = JSON.parse(document.getElementById("data").textContent);
const $ = (query, from = document) => from.querySelector(query);
const $$ = (query, from = document) => [...from.querySelectorAll(query)];
const views = $$(".view[data-id]"), radios = $$("input[name=choice]"), head = $(".head"), dialog = $("dialog"), stage = $(".stage"), message = $("#message");
const versions = {};
let isSent = false, shown = 0;
const chosen = () => radios.find((radio) => radio.checked);
const address = (id) => "files/" + data.previews[id] + "?v=" + versions[id];

function frame(id, title) {
  const element = document.createElement("iframe");
  // Previews may run scripts, but cannot reach this page or answer in your place.
  element.setAttribute("sandbox", "allow-scripts");
  element.title = title;
  element.src = address(id);
  return element;
}
const fit = (view) => { const element = $("iframe", view); if (element) element.style.transform = "scale(" + view.clientWidth / 1280 + ")"; };
const sizes = new ResizeObserver((entries) => { entries.forEach((entry) => fit(entry.target)); point(); });
views.forEach((view) => sizes.observe(view));

function point() {
  const at = Math.max(0, views.findIndex((view) => view.dataset.id === chosen()?.value));
  const view = views[at], ruler = head.parentElement;
  head.style.transform = "translateX(" + (view.getBoundingClientRect().left - ruler.getBoundingClientRect().left + view.clientWidth / 2) + "px)";
  $("b", head).textContent = at + 1;
  ruler.style.visibility = views.some((view) => view.dataset.id === chosen()?.value) ? "" : "hidden";
}
radios.forEach((radio) => radio.addEventListener("change", () => { message.textContent = ""; point(); }));

function draw(files) {
  for (const view of views) {
    const id = view.dataset.id;
    if (!files[id] || files[id] === versions[id]) continue;
    versions[id] = files[id];
    $("iframe", view)?.remove();
    const element = frame(id, "");
    element.inert = true;
    element.setAttribute("aria-hidden", "true");
    element.tabIndex = -1;
    view.prepend(element);
    fit(view);
    view.classList.add("ready");
    if (dialog.open && data.order[shown] === id) show(shown);
  }
}

function show(index) {
  const count = data.order.length;
  let next = (index + count) % count;
  // Passes over pictures that are not there yet.
  for (let i = 0; i < count && !versions[data.order[next]]; i++) next = (next + (index < shown ? -1 : 1) + count) % count;
  shown = next;
  const id = data.order[shown];
  $("#big-name").textContent = data.names[id];
  $("#big-idea").textContent = data.ideas[id];
  stage.replaceChildren(frame(id, data.names[id]));
}
$$("[data-open]").forEach((button) => button.addEventListener("click", (event) => {
  event.preventDefault();
  shown = data.order.indexOf(button.dataset.open);
  dialog.showModal();
  show(shown);
}));
$("#previous").onclick = () => show(shown - 1);
$("#next").onclick = () => show(shown + 1);
$("#replay").onclick = () => show(shown);
$("#close").onclick = () => dialog.close();
dialog.addEventListener("close", () => stage.replaceChildren());
$$("[data-width]").forEach((button) => (button.onclick = () => {
  stage.classList.toggle("phone", button.dataset.width === "phone");
  $$("[data-width]").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
}));
$("#pick").onclick = () => {
  const radio = radios.find((radio) => radio.value === data.order[shown]);
  dialog.close();
  radio.checked = true;
  radio.dispatchEvent(new Event("change"));
  $("#build").focus();
};
document.addEventListener("keydown", (event) => {
  if (event.target.matches?.("input[type=text]") || event.metaKey || event.ctrlKey || event.altKey) return;
  if (dialog.open) {
    if (event.key === "ArrowLeft") show(shown - 1);
    if (event.key === "ArrowRight") show(shown + 1);
  } else if (radios[Number(event.key) - 1]) radios[Number(event.key) - 1].click();
});

async function send(action) {
  const radio = chosen();
  if (isSent) return;
  if (action === "pick" && !radio) return void (message.textContent = data.words.first);
  isSent = true;
  try {
    const response = await fetch("answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ round: data.round, action, id: action === "pick" ? radio.value : undefined, note: $("#note").value }) });
    // The answer of this round is in already, perhaps from a second window.
    if (!response.ok && response.status !== 409) throw new Error(String(response.status));
  } catch {
    isSent = false;
    message.textContent = data.words.lost;
    return;
  }
  finish(action);
}
function finish(action) {
  isSent = true;
  $("#round").hidden = $(".bar").hidden = $("#waiting").hidden = true;
  if (dialog.open) dialog.close();
  $("#done").hidden = false;
  $("#done h1").textContent = action === "pick" ? data.words.sent : data.words.more;
  $("#done p").textContent = action === "pick" ? data.words.sentText : data.words.moreText;
  $("#done h1").focus();
}
$(".bar form").addEventListener("submit", (event) => { event.preventDefault(); void send("pick"); });
$("#others").onclick = () => void send("others");

let failures = 0;
async function look() {
  try {
    const state = await (await fetch("status?page", { cache: "no-store" })).json();
    failures = 0;
    if (state.round !== data.round) return location.reload();
    draw(state.files);
    if (state.answered && !isSent) finish(state.answered);
  } catch {
    if (++failures === 3 && !isSent) message.textContent = data.words.lost;
  }
  setTimeout(look, isSent ? 3000 : 1500);
}
point();
void look();`;

const looks = ({ colors, type }: Choice) => {
  const swatches = colors.length > 0 ? `<span class="swatches" aria-hidden="true">${colors.map((color) => `<i style="background:${color}"></i>`).join("")}</span>` : "";
  return swatches || type ? `<div class="look">${swatches}${type ? `<span>${escape(type)}</span>` : ""}</div>` : "";
};

/** The page on which people choose between directions. One file, nothing to load except the previews. */
export function choosePage(choices: Choices, round: number, nonce: string): string {
  const words: Words = { ...WORDS[choices.language as keyof typeof WORDS], ...choices.words };
  const say = (name: keyof Words) => escape(words[name]);
  const start = choices.choices.find(({ suggested }) => suggested) ?? choices.choices[0]!;
  const card = (choice: Choice, index: number) => `<label class="card">
        <div class="view" data-id="${choice.id}"><span class="wait">${say("drawing")}</span></div>
        <div class="name"><input type="radio" name="choice" value="${choice.id}" aria-label="${index + 1}. ${escape(choice.name)}"${choice === start ? " checked" : ""}><h2>${escape(choice.name)}</h2>${choice.suggested ? `<span class="tag">${say("suggested")}</span>` : ""}<button type="button" data-open="${choice.id}" aria-label="${say("open")}: ${escape(choice.name)}">${say("open")}</button></div>
        <p>${escape(choice.idea)}</p>${choice.risk ? `\n        <p class="quiet">${say("risk")}: ${escape(choice.risk)}</p>` : ""}
        ${looks(choice)}
      </label>`;
  const every = choices.choices;
  const data = {
    round,
    words,
    order: every.map(({ id }) => id),
    previews: Object.fromEntries(every.map(({ id, preview }) => [id, preview.split("/").map(encodeURIComponent).join("/")])),
    names: Object.fromEntries(every.map(({ id, name }) => [id, name])),
    ideas: Object.fromEntries(every.map(({ id, idea }) => [id, idea])),
  };
  return `<!doctype html>
<html lang="${escape(choices.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(choices.title)}</title>
<style nonce="${nonce}">${iuiThemeCss({ accent: "#f04e23" })}${STYLE}</style>
</head>
<body>
  <header class="wide top">
    <span class="mark"><svg width="34" height="28" viewBox="0 0 60 50" aria-hidden="true"><path d="M7 31C15 31 18 45 29 45C40 45 43 31 51 31"/><circle cx="29" cy="25" r="10"/></svg>impactful-ui</span>
    <span class="quiet" id="waiting">${say("waiting")}</span>
  </header>
  <main class="wide">
    <div id="round">
      <div class="intro"><h1>${escape(choices.title)}</h1><p>${choices.question ? escape(choices.question) : say("lead")}</p></div>
      <div class="ruler" aria-hidden="true"><div class="head"><b>1</b></div></div>
      <div class="cards" role="radiogroup" aria-label="${escape(choices.title)}" style="--count:${every.length}">
      ${every.map(card).join("\n      ")}
      </div>${choices.familiar ? `
      <label class="familiar"><span class="name"><input type="radio" name="choice" value="familiar"><h2>${say("familiar")}: ${escape(choices.familiar.name)}</h2></span><p>${escape(choices.familiar.idea)}</p></label>` : ""}
    </div>
    <div class="done" id="done" hidden><h1 tabindex="-1"></h1><p></p></div>
  </main>
  <div class="bar"><form class="wide">
    <input type="text" id="note" maxlength="2000" autocomplete="off" aria-label="${say("note")}" placeholder="${say("note")}">
    <button type="button" id="others">${say("others")}</button>
    <button class="go" id="build">${say("build")}</button>
    <p id="message" role="status"></p>
  </form></div>
  <dialog aria-labelledby="big-name">
    <div class="tools"><h2 id="big-name"></h2>
      <div class="pair" role="group" aria-label="${say("width")}"><button type="button" data-width="desktop" aria-pressed="true">${say("desktop")}</button><button type="button" data-width="phone" aria-pressed="false">${say("phone")}</button></div>
      <button type="button" id="replay">${say("replay")}</button>
      <button type="button" id="close">${say("close")}</button></div>
    <div class="stage"></div>
    <div class="foot"><p id="big-idea"></p><button type="button" id="previous">${say("previous")}</button><button type="button" id="next">${say("next")}</button><button type="button" class="go" id="pick">${say("pick")}</button></div>
  </dialog>
  <script type="application/json" id="data">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>
  <script type="module" nonce="${nonce}">${SCRIPT}</script>
</body>
</html>
`;
}
