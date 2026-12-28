import { IuiError } from "../core/errors.ts";
import { IuiRandom } from "../core/random.ts";
import { iuiCurrentScope } from "../core/scope.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { iuiGraphemes } from "../scene2d/text.ts";
import { type IuiEaseInput, iuiResolveEase } from "../timeline/easing.ts";
import { iuiAssertDuration } from "../timeline/keyframes.ts";
import { type IuiPlaybackOptions, IuiTimeline, type IuiTimelineOptions } from "../timeline/timeline.ts";

/** Text that changes over time. What it says depends on nothing but the time, so it can be replayed, reversed and exported. */
export interface IuiTextScript {
  /** Length in ms. */
  readonly duration: number;
  /** What people should end up reading. */
  readonly final: string;
  at(time: number): string;
  /** Whether the text cursor is shown. Left out for effects without one. */
  caret?(time: number): boolean;
}

/** Letters to fill in while a text is still unreadable. */
export const IUI_NOISE = {
  latin: "abcdefghijklmnopqrstuvwxyz",
  capitals: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "#%&$@*+=<>/\\?!",
  blocks: "░▒▓█▄▀",
} as const;

export interface IuiScrambleOptions {
  /** Text to begin with. Nothing by default. */
  from?: string;
  /** Time in ms until everything is readable. Worked out from the length when left out. */
  duration?: number;
  /** Name of a set or your own letters. By default every letter is replaced by one of its own kind. */
  noise?: keyof typeof IUI_NOISE | (string & {});
  /** Which letters become readable first. */
  order?: "start" | "end" | "center" | "random";
  /** How long each letter flickers before it settles, in ms. */
  settle?: number;
  /** New letters per second. */
  rate?: number;
  ease?: IuiEaseInput;
  seed?: number | string;
}

const kindOf = (letter: string): string =>
  /\p{Lu}/u.test(letter) ? IUI_NOISE.capitals : /\p{N}/u.test(letter) ? IUI_NOISE.digits : /\p{L}/u.test(letter) ? IUI_NOISE.latin : IUI_NOISE.symbols;

/** Letters flicker and settle one after the other until the text can be read. Spaces stay, so words keep their shape. */
export function iuiScramble(text: string, options: IuiScrambleOptions = {}): IuiTextScript {
  const { from = "", noise, order = "start", settle = 260, rate = 24, seed = 1 } = options;
  const [target, source] = [iuiGraphemes(text), iuiGraphemes(from)];
  const count = Math.max(target.length, source.length);
  const duration = iuiAssertDuration(options.duration ?? Math.min(2400, settle + 320 + count * 28), "duration");
  if (!(rate > 0)) throw new IuiError("invalid-argument", "rate must be above zero");
  const ease = iuiResolveEase(options.ease ?? "linear");
  const own = noise === undefined ? null : iuiGraphemes(noise in IUI_NOISE ? IUI_NOISE[noise as keyof typeof IUI_NOISE] : noise);
  if (own?.length === 0) throw new IuiError("invalid-argument", "noise needs at least one letter");
  const random = new IuiRandom(seed);
  const places = Array.from({ length: count }, (_, i) => i);
  const middle = (count - 1) / 2;
  const turn = order === "random" ? random.shuffle(places) : [...places].sort((a, b) => (order === "end" ? b - a : order === "center" ? Math.abs(a - middle) - Math.abs(b - middle) : a - b));
  const flicker = Math.min(iuiAssertDuration(settle, "settle"), duration);
  const settled: number[] = [];
  turn.forEach((place, i) => (settled[place] = flicker + (count > 1 ? i / (count - 1) : 1) * (duration - flicker)));
  return {
    duration,
    final: text,
    at(time) {
      // Clocks round, so the end counts a moment early.
      if (time >= duration - 1e-3) return text;
      if (time <= 0) return from;
      const now = Math.min(1, Math.max(0, ease(time / duration))) * duration;
      const tick = Math.floor((time * rate) / 1000);
      return places
        .map((i) => {
          const wanted = target[i] ?? "";
          if (now >= settled[i]!) return wanted;
          if (now < settled[i]! - flicker) return source[i] ?? "";
          if (/^\s*$/.test(wanted)) return wanted;
          const letters = own ?? iuiGraphemes(kindOf(wanted));
          return letters[Math.floor(random.fork(`${i}:${tick}`).next() * letters.length)]!;
        })
        .join("");
    },
  };
}

export interface IuiTypingOptions {
  /** Letters per second. */
  speed?: number;
  /** Letters per second while deleting. */
  eraseSpeed?: number;
  /** Pause after a finished text, before the next one, in ms. */
  hold?: number;
  /** How uneven the rhythm is, 0 for a machine and 1 for a nervous hand. */
  unevenness?: number;
  /** Erases the last text as well, which suits endless loops. */
  eraseLast?: boolean;
  /** Deletes only as far as two texts differ. Default true. */
  keepCommon?: boolean;
  seed?: number | string;
}

/** Types a text, or several one after the other with the former deleted first. */
export function iuiTyping(texts: string | readonly string[], options: IuiTypingOptions = {}): IuiTextScript {
  const { speed = 18, eraseSpeed = 40, hold = 1400, unevenness = 0.5, eraseLast = false, keepCommon = true, seed = 1 } = options;
  if (!(speed > 0 && eraseSpeed > 0)) throw new IuiError("invalid-argument", "speed must be above zero");
  const list = typeof texts === "string" ? [texts] : [...texts];
  const random = new IuiRandom(seed);
  const moments: { at: number; text: string }[] = [{ at: 0, text: "" }];
  const rests: { from: number; to: number }[] = [];
  let clock = 0;
  let shown: string[] = [];
  const show = (letters: string[], pause: number) => {
    clock += pause;
    shown = letters;
    moments.push({ at: clock, text: letters.join("") });
  };
  const eraseTo = (length: number) => {
    while (shown.length > length) show(shown.slice(0, -1), 1000 / eraseSpeed);
  };
  list.forEach((text, i) => {
    const letters = iuiGraphemes(text);
    let common = 0;
    while (keepCommon && common < letters.length && letters[common] === shown[common]) common++;
    eraseTo(common);
    for (let n = shown.length; n < letters.length; n++) {
      // People take a breath after a sentence and hesitate a little before a new word.
      const before = letters[n - 1] ?? "";
      const breath = 1 + (/[.!?…]/.test(before) ? 5 : /[,;:]/.test(before) ? 2.5 : /\s/.test(before) ? 0.6 : 0) * Math.min(1, unevenness * 2);
      show(letters.slice(0, n + 1), (1000 / speed) * breath * Math.max(0.15, 1 + random.range(-0.9, 0.9) * unevenness));
    }
    const isLast = i === list.length - 1;
    if (isLast && !eraseLast) return;
    rests.push({ from: clock, to: clock + hold });
    clock += hold;
    if (isLast) eraseTo(0);
  });
  const duration = Math.ceil(clock);
  return {
    duration,
    final: list[list.length - 1] ?? "",
    at(time) {
      let [low, high] = [0, moments.length];
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (moments[middle]!.at <= time + 1e-6) low = middle;
        else high = middle;
      }
      return moments[low]!.text;
    },
    // Steady while typing, blinking while nothing happens.
    caret(time) {
      const rest = rests.find(({ from, to }) => time >= from && time < to);
      const idle = rest ? time - rest.from : time >= duration ? time - duration : 0;
      return idle % 1060 < 530;
    },
  };
}

export interface IuiPlayTextOptions extends IuiPlaybackOptions, Pick<IuiTimelineOptions, "scheduler"> {
  /** Sign shown as the text cursor. An empty text leaves it out. */
  caret?: string;
  /** Keeps the cursor when the text is finished. */
  keepCaret?: boolean;
  autoplay?: boolean;
}

/**
 * Plays a text script in an element. People who use a screen reader hear the final text once
 * and nothing of the flicker. Taking the timeline back returns the original content. To place
 * it in another timeline, hand it to `add()`.
 */
export function iuiPlayText(element: HTMLElement, script: IuiTextScript, options: IuiPlayTextOptions = {}): IuiTimeline {
  const { caret = "|", keepCaret = false, autoplay = true, ...playback } = options;
  const page = element.ownerDocument;
  let stage: { original: Node[]; text: Text; caret: HTMLElement | null } | null = null;
  let shown: number | null = null;
  const set = (time: number | null) => {
    if (time === null) {
      if (stage) element.replaceChildren(...stage.original);
      stage = null;
      shown = null;
      return;
    }
    if (!stage) {
      const spoken = page.createElement("span");
      spoken.textContent = script.final;
      Object.assign(spoken.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" });
      const visual = page.createElement("span");
      visual.setAttribute("aria-hidden", "true");
      const text = page.createTextNode("");
      visual.append(text);
      let sign: HTMLElement | null = null;
      if (script.caret && caret) {
        sign = page.createElement("span");
        sign.dataset.iuiCaret = "";
        sign.textContent = caret;
        // Takes no room, so that a centred line does not move when it goes.
        Object.assign(sign.style, { display: "inline-block", width: "0", whiteSpace: "nowrap", userSelect: "none" });
        visual.append(sign);
      }
      stage = { original: [...element.childNodes], text, caret: sign };
      element.replaceChildren(spoken, visual);
    }
    shown = time;
    const next = script.at(time);
    if (stage.text.data !== next) stage.text.data = next;
    if (stage.caret) stage.caret.style.visibility = script.caret!(time) && (keepCaret || time < script.duration - 1e-3) ? "" : "hidden";
  };
  const target = {
    get time() {
      return shown as number;
    },
    set time(value: number | null) {
      set(value);
    },
  };
  const timeline = new IuiTimeline(playback).to(target, { time: [0, script.duration] }, { duration: script.duration, ease: "linear" });
  if (iuiCurrentScope()?.isDisposed) return timeline;
  // Flickering letters are motion too. Without them the text is simply there.
  if (!iuiMotionGuard.plan("move").run) return timeline.finish();
  return autoplay ? timeline.play() : timeline;
}
