/** Runs inside the page that is looked at. Plain script, kept as text so that every way of running it works. */
export const CHECK_SCRIPT = `
globalThis.__iuiCheck ??= (() => {
  const describe = (element) => {
    const label = (element.getAttribute("aria-label") || element.labels?.[0]?.innerText || element.innerText || element.value || element.getAttribute("title") || "").trim().replace(/\\s+/g, " ").slice(0, 50);
    return element.tagName.toLowerCase() + (element.id ? "#" + element.id : "") + (label ? ' "' + label + '"' : "");
  };
  const path = (element) => {
    const parts = [];
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) parts.unshift(at.tagName.toLowerCase() + ":nth-child(" + ([...at.parentElement.children].indexOf(at) + 1) + ")");
    return parts.join(" > ");
  };
  const alpha = (element) => { let all = 1; for (let at = element; at; at = at.parentElement) all *= Number(getComputedStyle(at).opacity); return all; };
  const isSeen = (element) => element.checkVisibility({ visibilityProperty: true }) && !element.closest("[inert]") && element.getBoundingClientRect().width > 0;

  // Clipboards ask for permission, which nobody can give here.
  let copies = 0;
  if (navigator.clipboard) for (const name of ["write", "writeText"]) navigator.clipboard[name] = async () => void copies++;
  // Closing, printing and asking would stop everything.
  window.print = window.close = () => void copies++;

  const CONTROLS = "button, summary, input, select, [role=button], [role=tab], [role=switch], [role=checkbox], [role=menuitem], [role=option]";
  const isOn = (element) => (element.type === "radio" && element.checked) || ["aria-selected", "aria-current"].some((name) => (element.getAttribute(name) ?? "false") !== "false") || (element.getAttribute("aria-pressed") === "true" && [...(element.parentElement?.children ?? [])].some((other) => other !== element && other.getAttribute("aria-pressed") === "false"));
  const controls = () => [...document.querySelectorAll(CONTROLS)].filter((element) => !element.disabled && element.getAttribute("aria-disabled") !== "true" && !element.parentElement?.closest("button, summary") && isSeen(element)
    && (element.tagName !== "INPUT" || ["checkbox", "radio", "button", "submit", "reset"].includes(element.type)) && element.tagName !== "SELECT")
    .map((element) => ({ path: path(element), name: describe(element), isOn: isOn(element) }));

  const NAMES = ["aria-selected", "aria-pressed", "aria-expanded", "aria-label", "aria-checked", "aria-valuenow", "aria-current", "hidden", "open", "inert", "class", "d", "style", "src", "width", "height", "transform", "fill", "value"];
  const state = () => {
    const all = [location.href, scrollX + " " + scrollY, copies, document.activeElement === document.body ? "" : "focus " + path(document.activeElement)];
    for (const element of document.querySelectorAll("*")) {
      let text = element.tagName;
      for (const { name, value } of element.attributes) if (NAMES.includes(name) || name.startsWith("data-")) text += "|" + name + "=" + value;
      for (const node of element.childNodes) if (node.nodeType === 3) text += "|" + node.data;
      if ("checked" in element) text += "|" + element.checked;
      if ("value" in element && typeof element.value === "string") text += "|" + element.value;
      all.push(text);
    }
    return all;
  };
  let before = [], moving = new Set(), target;
  const aim = (where) => {
    target = document.querySelector(where);
    if (!target || !isSeen(target)) return { missing: true };
    target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = target.getBoundingClientRect();
    // A control that is hidden behind its own label is reached through the label.
    const spots = [box, ...[...(target.labels ?? [])].map((label) => label.getBoundingClientRect())].filter(({ width, height }) => width > 1 && height > 1);
    let hit;
    for (const spot of spots) {
      const x = Math.min(innerWidth - 2, Math.max(1, spot.left + spot.width / 2)), y = Math.min(innerHeight - 2, Math.max(1, spot.top + spot.height / 2));
      hit = document.elementFromPoint(x, y);
      if (hit && (target === hit || target.contains(hit) || hit.closest("label")?.control === target)) {
        const label = hit.closest("label")?.getBoundingClientRect() ?? box;
        return { x, y, width: Math.max(box.width, label.width), height: Math.max(box.height, label.height) };
      }
    }
    return { covered: hit ? describe(hit) : "nothing", isMoving: !!target.getAnimations({ subtree: false }).length };
  };
  const note = () => { before = state(); moving = new Set(); };
  const settle = () => { const now = state(); now.forEach((text, i) => { if (text !== before[i]) moving.add(i); }); if (now.length !== before.length) moving.add("length"); before = now; };
  const changed = () => {
    const now = state();
    if (now.length !== before.length && !moving.has("length")) return true;
    // Focus on the control itself is what every click does.
    if (now[3] !== before[3] && document.activeElement !== target) return true;
    return now.some((text, i) => i !== 3 && text !== before[i] && !moving.has(i));
  };

  const texts = () => {
    const found = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
    while (walker.nextNode()) {
      const node = walker.currentNode, element = node.parentElement;
      if (!node.data.trim() || !element || ["SCRIPT", "STYLE", "NOSCRIPT", "OPTION", "TITLE"].includes(element.tagName) || (element.tagName === "DETAILS" && !element.open) || !element.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) continue;
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) if (box.width > 3 && box.height > 3) found.push({ element, box, text: node.data.trim().replace(/\\s+/g, " ").slice(0, 40) });
    }
    return found;
  };
  /** What clips an element, so that text cut off by a slider or a hidden helper is not taken for seen text. */
  const isInside = (element, x, y) => {
    for (let at = element; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX === "visible" && style.clipPath === "none") continue;
      const box = at.getBoundingClientRect();
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
    }
    return true;
  };
  const isFixed = (element) => { for (let at = element; at; at = at.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(at).position)) return true; return false; };
  const isSolid = (element) => { const color = getComputedStyle(element).backgroundColor; return getComputedStyle(element).backgroundImage !== "none" || !/^rgba\\(.*, 0?\\.?\\d*\\)$|^transparent$|\\/ 0?\\.?\\d*\\)$/.test(color); };

  /** Pieces of text that lie on each other in the part that is on the screen now. */
  const overlaps = () => {
    const seen = texts().filter(({ element, box }) => box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth && !isFixed(element) && alpha(element) > 0.2);
    const found = [];
    for (let i = 0; i < seen.length && found.length < 20; i++) for (let j = i + 1; j < seen.length; j++) {
      const [a, b] = [seen[i], seen[j]];
      if (a.element === b.element || a.element.contains(b.element) || b.element.contains(a.element)) continue;
      // Lines are taller than their letters.
      const [ah, bh] = [a.box.height * 0.22, b.box.height * 0.22];
      const left = Math.max(a.box.left, b.box.left), right = Math.min(a.box.right, b.box.right), top = Math.max(a.box.top + ah, b.box.top + bh), bottom = Math.min(a.box.bottom - ah, b.box.bottom - bh);
      if (right - left < 4 || bottom - top < 3) continue;
      const x = (left + right) / 2, y = (top + bottom) / 2;
      if (!isInside(a.element, x, y) || !isInside(b.element, x, y)) continue;
      const stack = document.elementsFromPoint(x, y), [ai, bi] = [stack.findIndex((one) => one === a.element || a.element.contains(one)), stack.findIndex((one) => one === b.element || b.element.contains(one))];
      // One of them is behind something solid, such as an open menu.
      if (ai >= 0 && bi >= 0 && stack.slice(Math.min(ai, bi), Math.max(ai, bi)).some(isSolid)) continue;
      found.push({ key: path(a.element) + path(b.element), text: '"' + a.text + '" and "' + b.text + '"' });
    }
    return found;
  };

  const still = () => {
    const found = [], wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (wide > 1) {
      const limit = document.documentElement.clientWidth + 1;
      const culprit = [...document.body.querySelectorAll("*")].filter((element) => element.getBoundingClientRect().right + scrollX > limit && isInside(element, limit + 1, element.getBoundingClientRect().top + 1)).at(-1);
      found.push({ rule: "page-too-wide", text: "scrolls sideways by " + wide + "px" + (culprit ? ", because of " + describe(culprit) : "") });
    }
    const cut = new Set();
    for (const { element, text } of texts()) {
      if (cut.has(element)) continue;
      const style = getComputedStyle(element);
      if (!["hidden", "clip"].includes(style.overflowX) || style.textOverflow === "ellipsis" || element.clientWidth < 8 || element.clientHeight < 8) continue;
      if (element.scrollWidth <= element.clientWidth + 2) continue;
      cut.add(element);
      found.push({ rule: "text-cut-off", text: '"' + text + '" in ' + describe(element) });
    }
    for (const link of document.querySelectorAll('a[href^="#"]')) {
      const name = decodeURIComponent(link.getAttribute("href").slice(1));
      if (name && name !== "top" && !name.startsWith("/") && !name.startsWith("!") && !document.getElementById(name) && !document.getElementsByName(name).length && isSeen(link)) found.push({ rule: "link-leads-nowhere", text: describe(link) + " points to #" + name });
    }
    for (const image of document.images) if (image.complete && image.currentSrc && !image.naturalWidth && isSeen(image)) found.push({ rule: "image-missing", text: (image.alt || "image") + ", " + image.currentSrc.slice(0, 120) });
    return found;
  };

  /** Colours of text and what lies directly behind it, where that is certain. */
  const inks = () => {
    const found = new Map();
    for (const { element, text } of texts()) {
      const style = getComputedStyle(element);
      if (alpha(element) < 0.99 || style.webkitTextFillColor !== style.color || element.closest(":disabled, [aria-disabled=true], [aria-hidden=true], svg")) continue;
      let ground, at = element;
      for (; at; at = at.parentElement) {
        const own = getComputedStyle(at);
        if (own.backgroundImage !== "none" || own.backdropFilter !== "none" || own.mixBlendMode !== "normal" || (at !== element && /absolute|fixed/.test(own.position) && !isSolid(at))) break;
        if (own.backgroundColor !== "rgba(0, 0, 0, 0)" && own.backgroundColor !== "transparent") { ground = isSolid(at) ? own.backgroundColor : undefined; break; }
      }
      if (!at) ground = matchMedia("(prefers-color-scheme: dark)").matches && /dark/.test(getComputedStyle(document.documentElement).colorScheme) ? undefined : "rgb(255, 255, 255)";
      if (!ground) continue;
      // Something else may lie between, such as a picture that is placed there.
      const box = element.getBoundingClientRect(), x = box.left + Math.min(box.width / 2, 20), y = box.top + box.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const stack = document.elementsFromPoint(x, y), from = stack.indexOf(element), to = at ? stack.indexOf(at) : stack.length;
      if (from < 0 || to < from || stack.slice(from + 1, to).some((one) => !one.contains(element) || /^(IMG|VIDEO|CANVAS|SVG)$/i.test(one.tagName))) continue;
      found.set(style.color + ground + style.fontSize + style.fontWeight, { ink: style.color, ground, size: parseFloat(style.fontSize), weight: Number(style.fontWeight), text });
    }
    return [...found.values()];
  };

  const pixels = async (data) => {
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const draw = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
    draw.drawImage(picture, 0, 0);
    return draw.getImageData(0, 0, picture.width, picture.height);
  };
  /** Whether two pictures differ by more than the soft edge of a line. */
  const differ = async (one, other) => {
    const [{ data: a }, { data: b }] = await Promise.all([pixels(one), pixels(other)]);
    if (a.length !== b.length) return true;
    let count = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 48 && ++count > 40) return true;
    return false;
  };
  /** Share of a picture that has any detail, leaving out the edges at the top and bottom. */
  const detail = async (data) => {
    const { data: bytes, width, height } = await pixels(data);
    let edges = 0, all = 0;
    for (let y = Math.floor(height * 0.1); y < height * 0.9 - 1; y++) for (let x = 0; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      all++;
      if ([4, width * 4].some((step) => Math.abs(bytes[i] - bytes[i + step]) + Math.abs(bytes[i + 1] - bytes[i + step + 1]) + Math.abs(bytes[i + 2] - bytes[i + step + 2]) > 24)) edges++;
    }
    return edges / all;
  };
  return { controls, aim, note, settle, changed, still, overlaps, inks, detail, differ };
})();
1;`;
