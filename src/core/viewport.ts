import { iuiClamp } from "./math.ts";
import type { IuiBox, IuiPoint } from "./matrix.ts";

/** What part of something large is seen: `x` and `y` move it on the screen, `zoom` enlarges it. */
export interface IuiViewport {
  x: number;
  y: number;
  zoom: number;
}

/** Zooms while the content under a screen position stays where it is. */
export function iuiZoomAt(view: IuiViewport, at: IuiPoint, zoom: number): IuiViewport {
  const share = zoom / view.zoom;
  return { x: at.x - (at.x - view.x) * share, y: at.y - (at.y - view.y) * share, zoom };
}

/** Place in the content that is seen at a screen position. */
export function iuiFromScreen(view: IuiViewport, at: IuiPoint): IuiPoint {
  return { x: (at.x - view.x) / view.zoom, y: (at.y - view.y) / view.zoom };
}

export function iuiToScreen(view: IuiViewport, at: IuiPoint): IuiPoint {
  return { x: at.x * view.zoom + view.x, y: at.y * view.zoom + view.y };
}

/**
 * Moves a view just so far that its content fills the frame. Content smaller than the
 * frame is centred.
 */
export function iuiKeepInside(view: IuiViewport, content: IuiBox, frame: { width: number; height: number }): IuiViewport {
  const axis = (move: number, start: number, length: number, room: number) => {
    const [from, size] = [start * view.zoom, length * view.zoom];
    return size <= room ? (room - size) / 2 - from : iuiClamp(move, room - size - from, 0 - from);
  };
  return { x: axis(view.x, content.x, content.width, frame.width), y: axis(view.y, content.y, content.height, frame.height), zoom: view.zoom };
}

/** Shows a box as large as possible, with `padding` screen units around it. */
export function iuiFitView(content: IuiBox, frame: { width: number; height: number }, padding = 0): IuiViewport {
  const room = (length: number) => Math.max(1, length - 2 * padding);
  const zoom = Math.min(content.width > 0 ? room(frame.width) / content.width : Infinity, content.height > 0 ? room(frame.height) / content.height : Infinity);
  const clean = Number.isFinite(zoom) ? zoom : 1;
  return {
    x: frame.width / 2 - (content.x + content.width / 2) * clean,
    y: frame.height / 2 - (content.y + content.height / 2) * clean,
    zoom: clean,
  };
}

/** The way between two views. Zooming runs evenly to the eye, and one place never moves on the way. */
export function iuiMixViews(from: IuiViewport, to: IuiViewport): (t: number) => IuiViewport {
  const ratio = to.zoom / from.zoom;
  return (t) => {
    if (t === 0) return { ...from };
    if (t === 1) return { ...to };
    const zoom = from.zoom * ratio ** t;
    const share = Math.abs(ratio - 1) < 1e-6 ? t : (zoom - from.zoom) / (to.zoom - from.zoom);
    return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share, zoom };
  };
}
