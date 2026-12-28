import { type IuiColor, iuiParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { iuiClamp, iuiLerp } from "../core/math.ts";
import { iuiDefineProps } from "../core/props.ts";
import { IuiRandom } from "../core/random.ts";
import { IuiSpaceNode, type IuiSpaceNodeOptions } from "./node.ts";
import { type IuiVec3, iuiVec3Add, iuiVec3Cross, iuiVec3Normalize, iuiVec3Scale } from "./vector3.ts";

/** One value, or a range from which each particle gets its own. */
export type IuiSpan = number | readonly [number, number];

export interface IuiSprayOptions {
  /** Particles per second. */
  rate?: number;
  /** Particles that all start at time zero, on top of the steady ones. */
  burst?: number;
  /** Milliseconds after which no new ones come. */
  duration?: number;
  /** How long each one lasts, in ms. */
  life?: IuiSpan;
  /** Start speed in units per second. */
  speed?: IuiSpan;
  direction?: IuiVec3;
  /** Largest angle in degrees by which one may leave the direction. 180 goes everywhere. */
  spread?: number;
  /** Change of speed in units per second, every second. */
  gravity?: IuiVec3;
  /** Share of the speed that air takes away per second. */
  drag?: number;
  /** Size of the box around the origin in which they start. */
  area?: IuiVec3;
  /** Diameter at the start and at the end. */
  size?: readonly [number, number];
  opacity?: readonly [number, number];
  /** Colours to pick from. */
  colors?: readonly string[];
  /** The same seed always gives the same particles. */
  seed?: number | string;
}

export interface IuiParticle extends IuiVec3 {
  readonly index: number;
  /** Progress of its life, 0 to 1. */
  readonly age: number;
  readonly size: number;
  readonly opacity: number;
  readonly color: string;
}

/** Everything about a particle that never changes. */
interface Birth {
  born: number;
  life: number;
  from: IuiVec3;
  velocity: IuiVec3;
  color: string;
}

const MOST = 100_000;

/**
 * Gives all particles that are alive at a time in ms. Any time can be asked for in any order,
 * so particles can be scrubbed, reversed and exported frame by frame.
 */
export function iuiSpray(options: IuiSprayOptions = {}): (time: number) => IuiParticle[] {
  const { rate = 0, burst = 0, duration = Infinity, life = [800, 1600], speed = [40, 120], spread = 25, drag = 0, seed = 1 } = options;
  const { direction = { x: 0, y: -1, z: 0 }, gravity = { x: 0, y: 0, z: 0 }, area = { x: 0, y: 0, z: 0 }, size = [6, 0], opacity = [1, 0], colors = ["#f59e0b"] } = options;
  const [least, most] = typeof life === "number" ? [life, life] : life;
  if (!(rate >= 0 && burst >= 0 && Number.isInteger(burst) && Number.isFinite(rate))) throw new IuiError("invalid-argument", "a spray needs a rate and a whole burst of zero or more");
  if (!(least > 0 && most >= least && Number.isFinite(most))) throw new IuiError("invalid-argument", "particles need a life above zero");
  if (burst + (rate * Math.min(most, duration)) / 1000 > MOST) throw new IuiError("invalid-argument", `a spray keeps at most ${MOST} particles alive`);
  if (colors.length === 0) throw new IuiError("invalid-argument", "a spray needs at least one color");
  const ahead = iuiVec3Normalize(direction, { x: 0, y: -1, z: 0 });
  const side = iuiVec3Normalize(iuiVec3Cross(ahead, Math.abs(ahead.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }));
  const other = iuiVec3Cross(ahead, side);
  const widest = Math.cos((iuiClamp(spread, 0, 180) * Math.PI) / 180);
  let births = new Map<number, Birth>();

  const birth = (index: number): Birth => {
    const random = new IuiRandom(`${seed}:${index}`);
    const within = (span: IuiSpan) => (typeof span === "number" ? span : random.range(span[0], span[1]));
    // Even over the cap of a ball, not crowded in its middle.
    const cos = random.range(widest, 1);
    const [sin, turn] = [Math.sqrt(Math.max(0, 1 - cos * cos)), random.range(0, 2 * Math.PI)];
    const way = iuiVec3Add(iuiVec3Scale(ahead, cos), iuiVec3Add(iuiVec3Scale(side, sin * Math.cos(turn)), iuiVec3Scale(other, sin * Math.sin(turn))));
    return {
      born: index < burst ? 0 : ((index - burst) * 1000) / rate,
      life: within(life),
      velocity: iuiVec3Scale(way, within(speed)),
      from: { x: random.range(-0.5, 0.5) * area.x, y: random.range(-0.5, 0.5) * area.y, z: random.range(-0.5, 0.5) * area.z },
      color: colors[random.int(0, colors.length - 1)]!,
    };
  };

  return (time) => {
    const alive: IuiParticle[] = [];
    const kept = new Map<number, Birth>();
    const show = (index: number) => {
      const known = births.get(index) ?? birth(index);
      const elapsed = time - known.born;
      if (elapsed < 0 || elapsed >= known.life) return;
      kept.set(index, known);
      const t = elapsed / 1000;
      const age = elapsed / known.life;
      // How far start speed and gravity have carried it against the air.
      const slowed = drag > 1e-6 ? (1 - Math.exp(-drag * t)) / drag : t;
      const fallen = drag > 1e-6 ? (t - slowed) / drag : (t * t) / 2;
      const { from, velocity } = known;
      alive.push({
        index,
        age,
        x: from.x + velocity.x * slowed + gravity.x * fallen,
        y: from.y + velocity.y * slowed + gravity.y * fallen,
        z: from.z + velocity.z * slowed + gravity.z * fallen,
        size: Math.max(0, iuiLerp(size[0], size[1], age)),
        opacity: iuiClamp(iuiLerp(opacity[0], opacity[1], age), 0, 1),
        color: known.color,
      });
    };
    if (time >= 0) {
      if (time < most) for (let i = 0; i < burst; i++) show(i);
      if (rate > 0) {
        const first = Math.max(0, Math.floor(((time - most) * rate) / 1000));
        // Those that start at `duration` itself are not born any more.
        const last = Math.min(Math.floor((time * rate) / 1000), Math.ceil((duration * rate) / 1000) - 1);
        for (let i = first; i <= last; i++) show(burst + i);
      }
    }
    births = kept;
    return alive;
  };
}

/** Cloud of dots, such as sparks, snow or dust. Animate `time`, in ms, to bring it to life. */
export class IuiParticles extends IuiSpaceNode {
  declare spray: IuiSprayOptions;
  declare time: number;
  #make: ((time: number) => IuiParticle[]) | null = null;

  constructor(options: IuiSpaceNodeOptions & { spray?: IuiSprayOptions; time?: number } = {}) {
    super();
    this.assign(options);
  }

  override changed(impact: "place" | "shape" | "paint" = "shape"): void {
    if (impact === "shape" && #make in this) this.#make = null;
    super.changed(impact);
  }

  /** All that can be seen now, in the coordinates of this node. */
  get particles(): readonly IuiParticle[] {
    return (this.#make ??= iuiSpray(this.spray))(this.time);
  }
}
iuiDefineProps(IuiParticles, "shape", { spray: Object.freeze({}) as IuiSprayOptions });
iuiDefineProps(IuiParticles, "paint", { time: 0 });

const parsed = new Map<string, IuiColor>();

/** Colours come from a short list but are needed for every particle. */
export function particleColor(text: string): IuiColor {
  let color = parsed.get(text);
  if (!color) {
    if (parsed.size > 500) parsed.clear();
    parsed.set(text, (color = iuiParseColor(text)));
  }
  return color;
}
