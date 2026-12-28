import { IuiError } from "../core/errors.ts";
import { iuiWrap } from "../core/math.ts";
import { type IuiMatrix, iuiMatrixInvert, iuiMatrixMultiply } from "../core/matrix.ts";
import { IuiPath } from "../vector/path.ts";
import { type IuiOrigin, type IuiTargetAdapter, type IuiTargets, iuiAdapterFor, iuiCollectTargets } from "./target.ts";

export interface IuiAlongOptions {
  /** Turns the target into the direction of travel. A number adds that many degrees. */
  turn?: boolean | number;
  /** Moves the target sideways from the line, to the right of the direction of travel. */
  offset?: number;
  /** Distance between several targets, as a share of the length. */
  spread?: number;
  /** What happens beyond the ends. Closed lines start over by themselves. */
  beyond?: "stay" | "wrap";
}

/** Stand-in for a target. Animate its `progress` from 0 to 1. */
export interface IuiTraveller {
  progress: number;
  /** What is being moved. */
  readonly target: object;
}

/**
 * Lets targets travel along a line: page elements, scene nodes or plain objects with `x` and
 * `y`. Returns stand-ins to animate: `timeline.to(iuiAlong(".dot", path), { progress: [0, 1] })`.
 * The line is given as path data, as an outline, or as a shape in an SVG on the page, in which
 * case page elements follow it where it is seen.
 */
export function iuiAlong(targets: IuiTargets, path: IuiPath | string | SVGGeometryElement, options: IuiAlongOptions = {}): IuiTraveller[] {
  const { turn = false, offset = 0, spread = 0, beyond } = options;
  const line = path instanceof IuiPath ? path : typeof path === "string" ? IuiPath.parse(path) : outlineOf(path);
  if (line.isEmpty) throw new IuiError("invalid-argument", "there is no line to follow");
  const wraps = beyond === "wrap" || (beyond === undefined && line.subpaths.length === 1 && line.subpaths[0]!.closed);
  const shape = path instanceof IuiPath || typeof path === "string" ? null : path;
  return iuiCollectTargets(targets).map((target, index): IuiTraveller => {
    const adapter = iuiAdapterFor(target);
    // Scene nodes call it a rotation, page elements know `rotate`.
    const angleKey = "rotation" in target ? "rotation" : "rotate";
    const keys = turn === false ? ["x", "y"] : ["x", "y", angleKey];
    let own: IuiPath | null = null;
    let origins: IuiOrigin[] = [];
    let progress: number | null = null;
    const place = (value: number) => {
      if (origins.length === 0) {
        own = shape && isPageElement(target) ? line.transform(betweenBoxes(shape, target)) : line;
        origins = keys.map((key) => adapter.capture(target, key));
      }
      progress = value;
      const at = value - index * spread;
      const spot = own!.at(wraps && (at < 0 || at > 1) ? iuiWrap(at, 0, 1) : Math.min(1, Math.max(0, at)));
      const heading = (spot.angle * Math.PI) / 180;
      write(adapter, target, "x", spot.x - Math.sin(heading) * offset);
      write(adapter, target, "y", spot.y + Math.cos(heading) * offset);
      if (turn !== false) write(adapter, target, angleKey, spot.angle + (turn === true ? 0 : turn));
      adapter.flush?.(target);
    };
    return {
      target,
      get progress() {
        return progress as number;
      },
      set progress(value: number | null) {
        if (value === null) {
          for (const origin of origins.reverse()) origin.restore();
          origins = [];
          progress = null;
        } else place(value);
      },
    } as IuiTraveller;
  });
}

function write(adapter: IuiTargetAdapter, target: object, key: string, value: number): void {
  adapter.write(target, key, adapter.prepare?.(target, key, value) ?? value);
}

const isPageElement = (target: object): target is HTMLElement => (target as Partial<Node>).nodeType === 1 && !("ownerSVGElement" in target);

/** Any basic shape as a line. Browsers know the length and the places on it. */
function outlineOf(shape: SVGGeometryElement): IuiPath {
  const data = shape.getAttribute("d");
  if (data !== null) return IuiPath.parse(data);
  const length = shape.getTotalLength?.() ?? 0;
  if (!(length > 0)) return new IuiPath();
  const count = Math.min(400, Math.max(8, Math.ceil(length / 4)));
  const places = Array.from({ length: count + 1 }, (_, i) => shape.getPointAtLength((length * i) / count));
  const closed = Math.hypot(places[0]!.x - places[count]!.x, places[0]!.y - places[count]!.y) < 1e-3;
  return IuiPath.parse(`M${places.map(({ x, y }) => `${x} ${y}`).join("L")}${closed ? "Z" : ""}`);
}

/** From the space of a drawing to the distance an element has to be moved so that its middle lies there. */
function betweenBoxes(shape: SVGGeometryElement, element: HTMLElement): IuiMatrix {
  const seen = shape.getScreenCTM();
  if (!seen) return [1, 0, 0, 1, 0, 0];
  const { transform, transition } = element.style;
  Object.assign(element.style, { transform: "none", transition: "none" });
  const box = element.getBoundingClientRect();
  element.style.transform = transform;
  element.style.transition = transition;
  const place: IuiMatrix = [seen.a, seen.b, seen.c, seen.d, seen.e - box.left - box.width / 2, seen.f - box.top - box.height / 2];
  // Distances inside a scaled parent count in its own units.
  const scale = element.offsetWidth > 0 ? box.width / element.offsetWidth : 1;
  return iuiMatrixMultiply(iuiMatrixInvert([scale || 1, 0, 0, scale || 1, 0, 0])!, place);
}
