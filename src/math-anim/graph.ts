import { IuiError } from "../core/errors.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { IuiRandom } from "../core/random.ts";

export interface IuiGraphData {
  nodes: readonly string[];
  /** Pairs of node names, from and to. */
  edges: readonly (readonly [string, string])[];
}

export type IuiPlacement = Map<string, IuiPoint>;

function validate({ nodes, edges }: IuiGraphData): void {
  const known = new Set(nodes);
  if (known.size !== nodes.length) throw new IuiError("invalid-argument", "node names must differ from each other");
  for (const [from, to] of edges) {
    if (!known.has(from) || !known.has(to)) throw new IuiError("invalid-argument", `the edge ${from} → ${to} leads to an unknown node`);
  }
}

export function iuiCircleLayout(nodes: readonly string[], radius: number): IuiPlacement {
  return new Map(
    nodes.map((name, i) => {
      const angle = (i / nodes.length) * 2 * Math.PI - Math.PI / 2;
      return [name, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }];
    }),
  );
}

export interface IuiLayerOptions {
  /** Distance between neighbours in one layer. */
  gap?: number;
  /** Distance between layers. */
  layerGap?: number;
  direction?: "down" | "right";
}

const turned = (placement: IuiPlacement, direction: "down" | "right"): IuiPlacement =>
  direction === "down" ? placement : new Map([...placement].map(([name, { x, y }]) => [name, { x: y, y: x }]));

/** Family tree: parents centred over their children, subtrees as close as they fit. */
export function iuiTreeLayout(data: IuiGraphData, root: string, options: IuiLayerOptions = {}): IuiPlacement {
  validate(data);
  const { gap = 60, layerGap = 80, direction = "down" } = options;
  const children = new Map<string, string[]>();
  for (const [from, to] of data.edges) children.set(from, [...(children.get(from) ?? []), to]);
  if (!data.nodes.includes(root)) throw new IuiError("invalid-argument", `the root "${root}" is not among the nodes`);
  // Listed from the root on without recursion, so that a long chain does not run out of stack.
  const depths = new Map([[root, 0]]);
  for (const name of depths.keys()) {
    for (const child of children.get(name) ?? []) {
      if (depths.has(child)) throw new IuiError("cycle", `"${child}" is reached twice, so this is not a tree`);
      depths.set(child, depths.get(name)! + 1);
    }
  }
  /** Leftmost and rightmost place per layer, the deepest one first, all moved by `shift`. */
  interface Outline {
    shift: number;
    rows: [number, number][];
  }
  const outlines = new Map<string, Outline>();
  /** Distance of every node from its parent. */
  const offsets = new Map([[root, 0]]);
  for (const name of [...depths.keys()].reverse()) {
    const own = children.get(name) ?? [];
    let whole: Outline = { shift: 0, rows: [] };
    for (const [i, child] of own.entries()) {
      const part = outlines.get(child)!;
      outlines.delete(child);
      if (i === 0) {
        whole = part;
        offsets.set(child, 0);
        continue;
      }
      let shift = -Infinity;
      const shared = Math.min(whole.rows.length, part.rows.length);
      for (let k = 1; k <= shared; k++) shift = Math.max(shift, whole.rows.at(-k)![1] + whole.shift + gap - part.rows.at(-k)![0] - part.shift);
      offsets.set(child, shift);
      const [longer, shorter] = whole.rows.length >= part.rows.length ? [whole, part] : [part, whole];
      const [into, from] = [longer.shift + (longer === part ? shift : 0), shorter.shift + (shorter === part ? shift : 0)];
      for (let k = 1; k <= shared; k++) {
        const [a, b] = [longer.rows.at(-k)!, shorter.rows.at(-k)!];
        longer.rows[longer.rows.length - k] = [Math.min(a[0], b[0] + from - into), Math.max(a[1], b[1] + from - into)];
      }
      whole = { shift: into, rows: longer.rows };
    }
    const middle = own.length > 0 ? offsets.get(own[own.length - 1]!)! / 2 : 0;
    for (const child of own) offsets.set(child, offsets.get(child)! - middle);
    whole.shift -= middle;
    whole.rows.push([-whole.shift, -whole.shift]);
    outlines.set(name, whole);
  }
  const spots = new Map([[root, { x: 0, depth: 0 }]]);
  for (const name of depths.keys()) {
    for (const child of children.get(name) ?? []) spots.set(child, { x: spots.get(name)!.x + offsets.get(child)!, depth: depths.get(child)! });
  }
  return turned(new Map([...spots].map(([name, { x, depth }]) => [name, { x, y: depth * layerGap }])), direction);
}

/** Layers for processes and dependencies: every edge leads onward, loops are allowed. */
export function iuiLayeredLayout(data: IuiGraphData, options: IuiLayerOptions = {}): IuiPlacement {
  validate(data);
  const { gap = 60, layerGap = 80, direction = "down" } = options;
  // Edges that would close a loop are ignored while layers are chosen.
  const next = new Map(data.nodes.map((name): [string, string[]] => [name, []]));
  for (const [from, to] of data.edges) if (from !== to) next.get(from)!.push(to);
  const state = new Map<string, "open" | "done">();
  const order: string[] = [];
  const forward: [string, string][] = [];
  for (const start of data.nodes) {
    if (state.has(start)) continue;
    const stack: { name: string; at: number }[] = [{ name: start, at: 0 }];
    state.set(start, "open");
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const to = next.get(top.name)![top.at++];
      if (to === undefined) {
        state.set(top.name, "done");
        order.unshift(top.name);
        stack.pop();
      } else if (state.get(to) !== "open") {
        forward.push([top.name, to]);
        if (!state.has(to)) {
          state.set(to, "open");
          stack.push({ name: to, at: 0 });
        }
      }
    }
  }
  const layer = new Map(data.nodes.map((name): [string, number] => [name, 0]));
  for (const name of order) for (const [from, to] of forward) if (from === name) layer.set(to, Math.max(layer.get(to)!, layer.get(name)! + 1));
  const layers: string[][] = [];
  for (const name of data.nodes) (layers[layer.get(name)!] ??= []).push(name);
  // Going back and forth, every node moves toward the middle of its neighbours, which undoes most crossings.
  const neighbours = (name: string, side: 0 | 1) => forward.filter((edge) => edge[1 - side] === name).map((edge) => edge[side]!);
  const crossings = () => {
    const at = new Map(layers.flatMap((names) => names.map((name, i): [string, number] => [name, i])));
    let count = 0;
    forward.forEach(([a, b], i) => {
      for (const [c, d] of forward.slice(i + 1)) {
        if (layer.get(a) !== layer.get(c) || layer.get(b) !== layer.get(d)) continue;
        if ((at.get(a)! - at.get(c)!) * (at.get(b)! - at.get(d)!) < 0) count++;
      }
    });
    return count;
  };
  let best = { count: crossings(), layers: layers.map((names) => [...names]) };
  for (let round = 0; round < 8 && best.count > 0; round++) {
    const side = (round % 2) as 0 | 1;
    const indexes = layers.map((_, i) => i);
    for (const i of side === 0 ? indexes : indexes.reverse()) {
      const place = new Map(layers.flatMap((names) => names.map((name, k): [string, number] => [name, k / Math.max(1, names.length - 1)])));
      const pull = (name: string) => {
        const near = neighbours(name, side);
        return near.length === 0 ? place.get(name)! : near.reduce((sum, other) => sum + place.get(other)!, 0) / near.length;
      };
      const pulls = new Map(layers[i]!.map((name) => [name, pull(name)]));
      layers[i]!.sort((a, b) => pulls.get(a)! - pulls.get(b)!);
    }
    const count = crossings();
    if (count < best.count) best = { count, layers: layers.map((names) => [...names]) };
  }
  const result: IuiPlacement = new Map();
  best.layers.forEach((names, depth) => {
    names.forEach((name, i) => result.set(name, { x: (i - (names.length - 1) / 2) * gap, y: depth * layerGap }));
  });
  return turned(result, direction);
}

/** Springs between linked nodes and distance between all others. Same seed, same picture. */
export function iuiSpringLayout(data: IuiGraphData, options: { distance?: number; rounds?: number; seed?: number | string } = {}): IuiPlacement {
  validate(data);
  const { distance = 80, rounds = 300, seed = 1 } = options;
  const random = new IuiRandom(seed);
  const reach = distance * Math.sqrt(data.nodes.length);
  const spots = data.nodes.map(() => ({ x: random.range(-0.5, 0.5) * reach, y: random.range(-0.5, 0.5) * reach }));
  const index = new Map(data.nodes.map((name, i) => [name, i]));
  const links = data.edges.map(([from, to]) => [index.get(from)!, index.get(to)!] as const).filter(([a, b]) => a !== b);
  for (let round = 0; round < rounds; round++) {
    const moves = spots.map(() => ({ x: 0, y: 0 }));
    const push = (a: number, b: number, force: (gap: number) => number) => {
      const [dx, dy] = [spots[a]!.x - spots[b]!.x, spots[a]!.y - spots[b]!.y];
      const gap = Math.max(1e-3, Math.hypot(dx, dy));
      const strength = force(gap) / gap;
      moves[a]!.x += dx * strength;
      moves[a]!.y += dy * strength;
      moves[b]!.x -= dx * strength;
      moves[b]!.y -= dy * strength;
    };
    for (let a = 0; a < spots.length; a++) for (let b = a + 1; b < spots.length; b++) push(a, b, (gap) => (distance * distance) / gap);
    for (const [a, b] of links) push(a, b, (gap) => (-gap * gap) / distance);
    // A weak pull to the middle keeps separate parts from drifting apart.
    const limit = distance * 0.5 * (1 - round / rounds) + 0.01;
    spots.forEach((spot, i) => {
      const move = { x: moves[i]!.x - spot.x * 0.05, y: moves[i]!.y - spot.y * 0.05 };
      const length = Math.hypot(move.x, move.y) || 1;
      spot.x += (move.x / length) * Math.min(length, limit);
      spot.y += (move.y / length) * Math.min(length, limit);
    });
  }
  const [cx, cy] = [spots.reduce((sum, { x }) => sum + x, 0) / (spots.length || 1), spots.reduce((sum, { y }) => sum + y, 0) / (spots.length || 1)];
  return new Map(data.nodes.map((name, i) => [name, { x: spots[i]!.x - cx, y: spots[i]!.y - cy }]));
}
