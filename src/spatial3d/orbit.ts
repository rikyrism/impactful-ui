import { iuiClamp, iuiToRadians } from "../core/math.ts";
import { iuiOwn } from "../core/scope.ts";
import { type IuiMoverOptions, IuiMover } from "../physics/mover.ts";
import { IuiVelocityTracker } from "../physics/velocity.ts";
import type { IuiCamera } from "./camera.ts";
import type { IuiVec3 } from "./vector3.ts";

export interface IuiOrbitOptions extends Pick<IuiMoverOptions, "scheduler"> {
  yaw?: number;
  pitch?: number;
  distance?: number;
  /** Limits in degrees. Straight up and down are left out, since the view would flip there. */
  pitchRange?: readonly [number, number];
  distanceRange?: readonly [number, number];
  /** Degrees per px of dragging. */
  speed?: number;
  inertia?: boolean;
}

/** Moves a camera around its target, by code or by dragging. */
export class IuiOrbit {
  readonly camera: IuiCamera;
  readonly yaw: IuiMover;
  readonly pitch: IuiMover;
  readonly distance: IuiMover;
  #options: { pitchRange: readonly [number, number]; distanceRange: readonly [number, number]; speed: number; inertia: boolean };
  #touches = new Map<number, { x: number; y: number }>();
  #speeds = { yaw: new IuiVelocityTracker(), pitch: new IuiVelocityTracker() };
  #stops: (() => void)[] = [];

  #forget: () => void;

  constructor(camera: IuiCamera, options: IuiOrbitOptions = {}) {
    this.camera = camera;
    const [dx, dy, dz] = [camera.x - camera.targetX, camera.y - camera.targetY, camera.z - camera.targetZ];
    const distance = options.distance ?? (Math.hypot(dx, dy, dz) || camera.perspective);
    const [low, high] = options.pitchRange ?? [-89, 89];
    this.#options = {
      pitchRange: [iuiClamp(low, -89.9, 89.9), iuiClamp(high, -89.9, 89.9)],
      distanceRange: options.distanceRange ?? [distance / 2, distance * 2],
      speed: options.speed ?? 0.3,
      inertia: options.inertia ?? true,
    };
    const mover = options.scheduler ? { scheduler: options.scheduler } : {};
    this.yaw = new IuiMover(options.yaw ?? (Math.atan2(dx, dz) * 180) / Math.PI, mover);
    this.pitch = new IuiMover(this.#pitch(options.pitch ?? (Math.atan2(-dy, Math.hypot(dx, dz)) * 180) / Math.PI), mover);
    this.distance = new IuiMover(this.#reach(distance), mover);
    for (const part of [this.yaw, this.pitch, this.distance]) this.#stops.push(part.onChange(() => this.#place()));
    this.#place();
    this.#forget = iuiOwn(() => this.dispose());
  }

  /** Begins or continues a gesture with one finger or the mouse. Two fingers zoom. */
  press(id: number, x: number, y: number, time: number): void {
    this.#touches.set(id, { x, y });
    this.yaw.stop();
    this.pitch.stop();
    this.#restart(time);
  }

  move(id: number, x: number, y: number, time: number): void {
    const last = this.#touches.get(id);
    if (!last) return;
    if (this.#touches.size === 1) {
      const { speed } = this.#options;
      this.yaw.jump(this.yaw.value - (x - last.x) * speed);
      this.pitch.jump(this.#pitch(this.pitch.value + (y - last.y) * speed));
      this.#speeds.yaw.add(time, this.yaw.value);
      this.#speeds.pitch.add(time, this.pitch.value);
      this.#touches.set(id, { x, y });
      return;
    }
    const before = this.#spread();
    this.#touches.set(id, { x, y });
    const after = this.#spread();
    if (before > 0 && after > 0) this.distance.jump(this.#reach((this.distance.value * before) / after));
  }

  release(id: number, time: number): void {
    if (!this.#touches.delete(id)) return;
    if (this.#touches.size > 0) {
      this.#restart(time);
      return;
    }
    if (!this.#options.inertia) return;
    const [min, max] = this.#options.pitchRange;
    this.yaw.release({ velocity: this.#speeds.yaw.velocity(time) });
    this.pitch.release({ velocity: this.#speeds.pitch.velocity(time), bounds: { min, max } });
  }

  /** Zooms by a factor. Above one moves closer. */
  zoomBy(factor: number): void {
    if (!(factor > 0) || !Number.isFinite(factor)) return;
    this.distance.glide(this.#reach(this.distance.target / factor));
  }

  /** Listens to pointers, wheel and arrow keys on an element. */
  bind(element: HTMLElement | SVGElement, options: { wheel?: boolean } = {}): () => void {
    const reduced = () => element.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const listeners: Record<string, (event: never) => void> = {
      pointerdown: (event: PointerEvent) => {
        if (event.button !== 0) return;
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          // The pointer is already gone; its cancel event follows.
        }
        this.press(event.pointerId, event.clientX, event.clientY, event.timeStamp);
      },
      pointermove: (event: PointerEvent) => this.move(event.pointerId, event.clientX, event.clientY, event.timeStamp),
      pointerup: (event: PointerEvent) => {
        this.release(event.pointerId, event.timeStamp);
        if (reduced()) this.stop();
      },
      pointercancel: (event: PointerEvent) => this.release(event.pointerId, Infinity),
      keydown: (event: KeyboardEvent) => {
        const step = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[event.key];
        if (!step) return;
        event.preventDefault();
        this.yaw.jump(this.yaw.value + step[0]!);
        this.pitch.jump(this.#pitch(this.pitch.value + step[1]!));
      },
      ...(options.wheel
        ? {
            wheel: (event: WheelEvent) => {
              event.preventDefault();
              const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
              this.zoomBy(Math.exp((-event.deltaY * lines) / 600));
            },
          }
        : {}),
    };
    const touchAction = element.style.touchAction;
    element.style.touchAction = "none";
    for (const [type, run] of Object.entries(listeners)) element.addEventListener(type, run as EventListener, { passive: false });
    const stop = () => {
      element.style.touchAction = touchAction;
      for (const [type, run] of Object.entries(listeners)) element.removeEventListener(type, run as EventListener);
    };
    this.#stops.push(stop);
    return stop;
  }

  stop(): void {
    for (const part of [this.yaw, this.pitch, this.distance]) part.stop();
  }

  dispose(): void {
    this.#forget();
    for (const stop of this.#stops.splice(0)) stop();
    for (const part of [this.yaw, this.pitch, this.distance]) part.dispose();
  }

  #pitch(value: number): number {
    return iuiClamp(value, ...this.#options.pitchRange);
  }

  #reach(value: number): number {
    return iuiClamp(value, ...this.#options.distanceRange);
  }

  #spread(): number {
    const [a, b] = [...this.#touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  #restart(time: number): void {
    this.#speeds.yaw.reset();
    this.#speeds.pitch.reset();
    this.#speeds.yaw.add(time, this.yaw.value);
    this.#speeds.pitch.add(time, this.pitch.value);
  }

  #place(): void {
    const { target } = this.camera;
    const [yaw, pitch] = [iuiToRadians(this.yaw.value), iuiToRadians(iuiClamp(this.pitch.value, -89.9, 89.9))];
    const reach = Math.max(1e-3, this.distance.value);
    const eye: IuiVec3 = {
      x: target.x + Math.sin(yaw) * Math.cos(pitch) * reach,
      y: target.y - Math.sin(pitch) * reach,
      z: target.z + Math.cos(yaw) * Math.cos(pitch) * reach,
    };
    this.camera.x = eye.x;
    this.camera.y = eye.y;
    this.camera.z = eye.z;
  }
}
