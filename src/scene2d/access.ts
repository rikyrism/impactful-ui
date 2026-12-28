import type { IuiContext2D } from "./canvas.ts";
import { IuiGroup, type IuiNode } from "./node.ts";
import type { IuiStage } from "./stage.ts";
import { iuiAriaAttributes } from "./svg.ts";

/** Every visible node with a label, in the order in which it is painted. */
export function iuiDescribedNodes(root: IuiGroup): IuiNode[] {
  return root.children.flatMap((child) => {
    if (!child.visible || child.opacity <= 0) return [];
    const own = child.label === "" ? [] : [child];
    return child instanceof IuiGroup ? [...own, ...iuiDescribedNodes(child)] : own;
  });
}

/** Keys that press a button, except where the node has already used them. */
function press(stage: IuiStage, node: IuiNode, event: KeyboardEvent): void {
  stage.pointer.send("key", node, event);
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if ((event.key !== "Enter" && event.key !== " ") || event.repeat || !node.listens("click")) return;
  // Space would scroll the page.
  event.preventDefault();
  stage.pointer.send("click", node, event);
}

/**
 * Gives a canvas a counterpart that can be read aloud and reached by keyboard: one element per
 * labelled node inside the canvas element, where browsers look for such a thing.
 */
export function mirrorCanvas(stage: IuiStage, canvas: HTMLCanvasElement, label: string | undefined): { sync(): void; paintFocus(context: IuiContext2D, scale: number): void } {
  const page = canvas.ownerDocument;
  const mirrors = new Map<IuiNode, HTMLElement>();
  let focused: IuiNode | null = null;
  const add = (node: IuiNode) => {
    const element = page.createElement("div");
    element.addEventListener("focus", () => {
      focused = node;
      stage.pointer.send("focus", node);
      stage.changed("paint");
    });
    element.addEventListener("blur", () => {
      if (focused === node) focused = null;
      stage.pointer.send("blur", node);
      stage.changed("paint");
    });
    element.addEventListener("keydown", (event) => press(stage, node, event));
    // Screen readers press by clicking.
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      stage.pointer.send("click", node, event);
    });
    mirrors.set(node, element);
    return element;
  };
  return {
    sync() {
      const nodes = iuiDescribedNodes(stage);
      const kept = new Set(nodes);
      for (const [node, element] of mirrors) {
        if (kept.has(node)) continue;
        mirrors.delete(node);
        element.remove();
      }
      nodes.forEach((node, i) => {
        const element = mirrors.get(node) ?? add(node);
        const access = node.access!;
        const wanted: Record<string, string> = { role: access.role, "aria-label": access.label, ...iuiAriaAttributes(access), ...(access.focusable ? { tabindex: "0" } : {}) };
        for (const name of element.getAttributeNames()) if (!(name in wanted)) element.removeAttribute(name);
        for (const [name, value] of Object.entries(wanted)) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
        if (canvas.children[i] !== element) canvas.insertBefore(element, canvas.children[i] ?? null);
      });
      if (nodes.length > 0) canvas.setAttribute("role", "group");
      else if (label) canvas.setAttribute("role", "img");
      else canvas.removeAttribute("role");
    },
    paintFocus(context, scale) {
      const box = focused && mirrors.get(focused)?.matches(":focus-visible") ? focused.worldBounds() : null;
      if (!box) return;
      context.save();
      context.scale(scale, scale);
      const [thin, room] = [2, 4];
      // Two lines, so that one of them stands out on any background.
      for (const [color, reach] of [["#fff", room + thin], ["#1d4ed8", room]] as const) {
        context.strokeStyle = color;
        context.lineWidth = thin;
        context.setLineDash([]);
        context.strokeRect(box.x - reach, box.y - reach, box.width + 2 * reach, box.height + 2 * reach);
      }
      context.restore();
    },
  };
}

/** Passes the keyboard on from the elements of a live SVG to the nodes they show. */
export function listenToSvg(stage: IuiStage, element: SVGSVGElement, nodeOf: (key: string) => IuiNode | undefined): () => void {
  const find = (event: Event) => nodeOf((event.target as Element).closest?.("[data-iui-node]")?.getAttribute("data-iui-node") ?? "");
  const listeners: Record<string, (event: never) => void> = {
    focusin(event: FocusEvent) {
      const node = find(event);
      if (node) stage.pointer.send("focus", node, event);
    },
    focusout(event: FocusEvent) {
      const node = find(event);
      if (node) stage.pointer.send("blur", node, event);
    },
    keydown(event: KeyboardEvent) {
      const node = find(event);
      if (node) press(stage, node, event);
    },
    click(event: MouseEvent) {
      // Real clicks come in as pointer events; only screen readers and scripts click without a place.
      const node = event.detail === 0 ? find(event) : undefined;
      if (node) stage.pointer.send("click", node, event);
    },
  };
  for (const [type, run] of Object.entries(listeners)) element.addEventListener(type, run as EventListener);
  return () => {
    for (const [type, run] of Object.entries(listeners)) element.removeEventListener(type, run as EventListener);
  };
}
