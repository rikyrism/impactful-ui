import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { iuiOwn } from "../core/scope.ts";
import { PictureStore } from "../scene2d/pictures.ts";
import { type IuiImageSource, iuiIsBlank } from "../scene2d/surface.ts";
import type { IuiCamera } from "./camera.ts";
import type { IuiGeometry } from "./geometry.ts";
import { IUI_IDENTITY4, iuiMatrix4Multiply } from "./matrix4.ts";
import { IuiMesh, type IuiSpaceGroup, IuiSpaceLine } from "./node.ts";
import { type IuiParticle, IuiParticles, particleColor } from "./particles.ts";
import { type IuiSpaceHit, iuiPickSpace } from "./pick.ts";
import { SpacePointer } from "./space-pointer.ts";
import { IuiSwarm, type IuiSwarmMember } from "./swarm.ts";
import { determinant, iuiTriangles } from "./triangles.ts";
import { type IuiVec3, iuiVec3Normalize } from "./vector3.ts";

const COLORS = `
vec3 decode(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}`;

const SOLID_VERTEX = `
attribute vec3 place;
attribute vec3 normal;
attribute vec2 spot;
attribute vec4 rowX;
attribute vec4 rowY;
attribute vec4 rowZ;
attribute vec4 tint;
attribute float fade;
uniform mat4 lens;
uniform mat4 world;
uniform vec3 light;
uniform float ambient;
uniform float lit;
varying float front;
varying float back;
varying float flip;
varying vec2 at;
varying vec4 color;
varying float alpha;
void main() {
  mat4 own = mat4(rowX.x, rowY.x, rowZ.x, 0.0, rowX.y, rowY.y, rowZ.y, 0.0, rowX.z, rowY.z, rowZ.z, 0.0, rowX.w, rowY.w, rowZ.w, 1.0);
  mat4 placed = world * own;
  gl_Position = lens * placed * vec4(place, 1.0);
  vec3 a = placed[0].xyz;
  vec3 b = placed[1].xyz;
  vec3 c = placed[2].xyz;
  // Directions stay true even when a placement stretches or mirrors.
  flip = dot(a, cross(b, c)) < 0.0 ? -1.0 : 1.0;
  vec3 facing = normalize((cross(b, c) * normal.x + cross(c, a) * normal.y + cross(a, b) * normal.z) * flip);
  float angle = dot(facing, light);
  front = mix(1.0, ambient + (1.0 - ambient) * max(0.0, angle), lit);
  back = mix(1.0, ambient + (1.0 - ambient) * max(0.0, -angle), lit);
  at = spot;
  color = tint;
  alpha = fade;
}`;

const SOLID_FRAGMENT = `
precision highp float;
uniform sampler2D texture;
uniform float textured;
uniform float solid;
varying float front;
varying float back;
varying float flip;
varying vec2 at;
varying vec4 color;
varying float alpha;
${COLORS}
void main() {
  bool facing = gl_FrontFacing == (flip > 0.0);
  if (solid > 0.5 && !facing) discard;
  vec4 paint = vec4(color.rgb * color.a, color.a);
  if (textured > 0.5) {
    vec4 picture = texture2D(texture, at);
    paint = picture + paint * (1.0 - picture.a);
  }
  if (paint.a <= 0.0) discard;
  vec3 shade = min(vec3(1.0), decode(paint.rgb / paint.a) * (facing ? front : back));
  gl_FragColor = vec4(encode(shade), 1.0) * paint.a * alpha;
}`;

const DOT_VERTEX = `
attribute vec3 place;
attribute float size;
attribute vec4 tint;
uniform mat4 lens;
uniform float reach;
uniform float even;
varying vec4 color;
varying float width;
void main() {
  gl_Position = lens * vec4(place, 1.0);
  width = size * reach / mix(gl_Position.w, 1.0, even);
  gl_PointSize = width + 1.0;
  color = tint;
}`;

const DOT_FRAGMENT = `
precision highp float;
varying vec4 color;
varying float width;
void main() {
  float away = length(gl_PointCoord - 0.5) * (width + 1.0);
  float cover = clamp(width * 0.5 - away + 0.5, 0.0, 1.0) * min(1.0, width * width);
  if (cover <= 0.0) discard;
  gl_FragColor = vec4(color.rgb, 1.0) * color.a * cover;
}`;

/** Ways to draw many copies at once: built in, or added to the older version. */
interface Copies {
  divide(slot: number, by: number): void;
  draw(mode: number, count: number, copies: number): void;
}

interface Program {
  program: WebGLProgram;
  uniform(name: string): WebGLUniformLocation | null;
  slot(name: string): number;
}

type Context = WebGLRenderingContext | WebGL2RenderingContext;

interface Picture {
  texture: WebGLTexture;
  /** Whether it has to be read again, as for a video. */
  live: boolean;
}

interface Uploaded {
  buffer: WebGLBuffer;
  count: number;
}

/**
 * Draws solids, swarms, particles and lines with the graphics card. Handles faces that cut through each
 * other and large models, using the same camera and light as the other outputs.
 */
export class IuiWebglSpace {
  readonly canvas: HTMLCanvasElement;
  readonly world: IuiSpaceGroup;
  readonly camera: IuiCamera;
  light: IuiVec3 = { x: -0.4, y: -0.8, z: 1 };
  ambient = 0.35;
  #gl: Context;
  #copies: Copies | null;
  #solids: Program | null = null;
  #dots: Program | null = null;
  #stream: WebGLBuffer | null = null;
  #textures = new Map<object, Picture>();
  #pictures: PictureStore;
  #meshes = new Map<IuiGeometry | readonly IuiVec3[], Uploaded>();
  #gone = false;
  #stops: (() => void)[] = [];

  #forget: () => void;

  constructor(canvas: HTMLCanvasElement, world: IuiSpaceGroup, camera: IuiCamera) {
    const wish = { alpha: true, premultipliedAlpha: true, antialias: true };
    const gl = (canvas.getContext("webgl2", wish) ?? canvas.getContext("webgl", wish)) as Context | null;
    if (!gl) throw new IuiError("unsupported", "WebGL is not available; draw the same world with IuiSpaceView instead");
    this.canvas = canvas;
    this.world = world;
    this.camera = camera;
    this.#gl = gl;
    this.#copies = copiesOf(gl);
    this.#pictures = new PictureStore(() => {
      if (!this.#gone) this.render();
    }, true);
    this.#listen();
    const lost = (event: Event) => event.preventDefault();
    const restored = () => {
      this.#meshes.clear();
      this.#textures.clear();
      this.#solids = this.#dots = this.#stream = null;
      this.#copies = copiesOf(gl);
      this.render();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    this.#stops.push(
      () => canvas.removeEventListener("webglcontextlost", lost),
      () => canvas.removeEventListener("webglcontextrestored", restored),
    );
    this.#forget = iuiOwn(() => this.dispose());
  }

  static isSupported(document: Document | undefined = globalThis.document): boolean {
    const context = document?.createElement("canvas").getContext("webgl");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return context != null;
  }

  /** Draws one picture at the present size of the canvas element. */
  render(): void {
    const gl = this.#gl;
    if (gl.isContextLost()) return;
    const { canvas, camera } = this;
    const ratio = iuiClamp(canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1, 1, 3);
    const [width, height] = [canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height];
    const [pixelWidth, pixelHeight] = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))];
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      // Without a size from CSS, the element would grow with its pixels, and again next time.
      if (Math.abs(canvas.clientWidth - width) > 1 && canvas.clientWidth > 0) canvas.style.width = `${width}px`;
      if (Math.abs(canvas.clientHeight - height) > 1 && canvas.clientHeight > 0) canvas.style.height = `${height}px`;
    }
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const lens = iuiMatrix4Multiply(iuiLensMatrix(camera, width, height), camera.viewMatrix);
    const used = new Set<object>();
    const calls: { layer: number; solid: boolean; depth: number; run: () => void }[] = [];
    this.world.walk((node, world, opacity, layer) => {
      const depth = -iuiMatrix4Multiply(camera.viewMatrix, world)[14]!;
      if (node instanceof IuiMesh) {
        const { geometry, fill } = node;
        const texture = node.texture && geometry.spots ? this.#picture(node.texture, used) : null;
        const members = node instanceof IuiSwarm ? node.members.filter((member) => member.opacity > 0) : ALONE;
        if (geometry.faces.length === 0 || members.length === 0 || !(fill || texture || members.some((member) => member.fill))) return;
        used.add(geometry);
        // Whether a picture has clear parts is not known, but a solid fill below it settles the matter.
        const solid = opacity >= 1 && members.every((member) => member.opacity >= 1 && particleColor(member.fill ?? fill ?? "transparent").a >= 1);
        calls.push({ layer, solid, depth, run: () => this.#drawSolid(node, geometry, gl.TRIANGLES, { lens, world, opacity, fill, texture, members, solid }) });
      } else if (node instanceof IuiSpaceLine && node.points.length > 1) {
        used.add(node.points);
        const solid = opacity >= 1 && particleColor(node.stroke).a >= 1;
        calls.push({ layer, solid, depth, run: () => this.#drawSolid(null, node.points, gl.LINE_STRIP, { lens, world, opacity, fill: node.stroke, texture: null, members: ALONE, solid }) });
      } else if (node instanceof IuiParticles) {
        const { particles } = node;
        if (particles.length > 0) calls.push({ layer, solid: false, depth, run: () => this.#drawDots(particles, lens, world, opacity, ratio) });
      }
    });
    // Solid things first, then see-through ones from far to near.
    calls.sort((a, b) => a.layer - b.layer || Number(b.solid) - Number(a.solid) || (a.solid ? a.depth - b.depth : b.depth - a.depth));
    let layer: number | undefined;
    for (const call of calls) {
      if (layer !== undefined && call.layer !== layer) {
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
      }
      ({ layer } = call);
      gl.depthMask(call.solid);
      if (call.solid) gl.disable(gl.BLEND);
      else gl.enable(gl.BLEND);
      call.run();
    }
    for (const [source, { buffer }] of this.#meshes) {
      if (used.has(source)) continue;
      gl.deleteBuffer(buffer);
      this.#meshes.delete(source);
    }
    for (const [source, { texture }] of this.#textures) {
      if (used.has(source)) continue;
      gl.deleteTexture(texture);
      this.#textures.delete(source);
    }
  }

  /** What is seen at a place given in px from the top left of the canvas element. */
  pick({ x, y }: IuiPoint): IuiSpaceHit | null {
    const { canvas } = this;
    const [width, height] = [canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height];
    if (x < 0 || y < 0 || x > width || y > height) return null;
    return iuiPickSpace(this.world, this.camera, { x: x - width / 2, y: y - height / 2 }, { sprites: false });
  }

  /** Settles once all pictures given by address are there, or have failed to come. */
  async loaded(): Promise<void> {
    this.render();
    await this.#pictures.settled();
  }

  #listen(): void {
    const { canvas } = this;
    const pointer = new SpacePointer(this.world, this.camera, false);
    const names = { pointermove: "move", pointerdown: "down", pointerup: "up", pointerleave: "leave", pointercancel: "cancel" } as const;
    for (const [name, type] of Object.entries(names)) {
      const run = (event: Event) => {
        const { clientX, clientY } = event as PointerEvent;
        const box = canvas.getBoundingClientRect();
        // The element may be shown enlarged by CSS.
        const [sx, sy] = [(canvas.clientWidth || box.width) / (box.width || 1), (canvas.clientHeight || box.height) / (box.height || 1)];
        pointer.handle(type, { x: (clientX - box.left - box.width / 2) * sx, y: (clientY - box.top - box.height / 2) * sy }, event);
      };
      canvas.addEventListener(name, run);
      this.#stops.push(() => canvas.removeEventListener(name, run));
    }
  }

  #drawSolid(
    node: IuiMesh | null,
    source: IuiGeometry | readonly IuiVec3[],
    mode: number,
    look: { lens: readonly number[]; world: readonly number[]; opacity: number; fill: string | null; texture: WebGLTexture | null; members: readonly IuiSwarmMember[]; solid: boolean },
  ): void {
    const gl = this.#gl;
    const { program, uniform, slot } = (this.#solids ??= this.#compile(SOLID_VERTEX, SOLID_FRAGMENT));
    const { lens, world, opacity, fill, texture, solid } = look;
    gl.useProgram(program);
    const { buffer, count } = this.#upload(source);
    const stop = this.#attributes(slot, buffer, 32, { place: [3, 0], normal: [3, 12], spot: [2, 24] });
    const { x, y, z } = iuiVec3Normalize(this.light);
    gl.uniform3f(uniform("light"), x, y, z);
    gl.uniform1f(uniform("ambient"), this.ambient);
    gl.uniformMatrix4fv(uniform("lens"), false, lens as number[]);
    gl.uniformMatrix4fv(uniform("world"), false, world as number[]);
    gl.uniform1f(uniform("lit"), node?.lit ? 1 : 0);
    gl.uniform1f(uniform("textured"), texture ? 1 : 0);
    if (texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(uniform("texture"), 0);
    }
    const closed = "faces" in source && source.solid;
    const sign = determinant(world) < 0 ? -1 : 1;
    const flips = look.members.map(({ matrix }) => (determinant(matrix) < 0 ? -sign : sign));
    const alike = flips.every((flip) => flip === flips[0]);
    // The y axis points up on the graphics card, which turns our winding round.
    gl.frontFace(gl.CW);
    if (closed && alike) gl.enable(gl.CULL_FACE);
    else gl.disable(gl.CULL_FACE);
    gl.cullFace(flips[0]! > 0 ? gl.BACK : gl.FRONT);
    gl.uniform1f(uniform("solid"), closed && !alike ? 1 : 0);

    let { members } = look;
    if (!solid && members.length > 1) {
      const seen = iuiMatrix4Multiply(this.camera.viewMatrix, world);
      const depth = ({ matrix: m }: IuiSwarmMember) => seen[2]! * m[12]! + seen[6]! * m[13]! + seen[10]! * m[14]!;
      members = members.map((member) => ({ member, z: depth(member) })).sort((a, b) => a.z - b.z).map(({ member }) => member);
    }
    const data = new Float32Array(members.length * MEMBER);
    members.forEach(({ matrix: m, opacity: own, fill: color }, i) => {
      const { r, g, b, a } = particleColor(color ?? fill ?? "transparent");
      data.set([m[0]!, m[4]!, m[8]!, m[12]!, m[1]!, m[5]!, m[9]!, m[13]!, m[2]!, m[6]!, m[10]!, m[14]!, r, g, b, a, own * opacity], i * MEMBER);
    });
    const parts = { rowX: [4, 0], rowY: [4, 16], rowZ: [4, 32], tint: [4, 48], fade: [1, 64] } as const;
    if (this.#copies && members.length > 1) {
      const done = this.#attributes(slot, this.#send(data), MEMBER * 4, parts, 1);
      this.#copies.draw(mode, count, members.length);
      done();
    } else {
      for (let i = 0; i < members.length; i++) {
        for (const [name, [size, offset]] of Object.entries(parts)) {
          const values = data.subarray(i * MEMBER + offset / 4, i * MEMBER + offset / 4 + size);
          if (size === 4) gl.vertexAttrib4fv(slot(name), values);
          else gl.vertexAttrib1fv(slot(name), values);
        }
        gl.drawArrays(mode, 0, count);
      }
    }
    stop();
  }

  #drawDots(particles: readonly IuiParticle[], lens: readonly number[], world: readonly number[], opacity: number, ratio: number): void {
    const gl = this.#gl;
    const { camera } = this;
    const { program, uniform, slot } = (this.#dots ??= this.#compile(DOT_VERTEX, DOT_FRAGMENT));
    gl.useProgram(program);
    const seen = iuiMatrix4Multiply(camera.viewMatrix, world);
    const depth = ({ x, y, z }: IuiParticle) => seen[2]! * x + seen[6]! * y + seen[10]! * z;
    const grow = Math.cbrt(Math.abs(determinant(world)));
    const data = new Float32Array(particles.length * 8);
    particles
      .map((particle) => ({ particle, z: depth(particle) }))
      .sort((a, b) => a.z - b.z)
      .forEach(({ particle }, i) => {
        const { r, g, b, a } = particleColor(particle.color);
        data.set([particle.x, particle.y, particle.z, particle.size * grow, r, g, b, a * particle.opacity * opacity], i * 8);
      });
    const stop = this.#attributes(slot, this.#send(data), 32, { place: [3, 0], size: [1, 12], tint: [4, 16] });
    gl.uniformMatrix4fv(uniform("lens"), false, iuiMatrix4Multiply(lens, world) as number[]);
    gl.uniform1f(uniform("reach"), (camera.flat ? 1 : camera.perspective) * camera.zoom * ratio);
    gl.uniform1f(uniform("even"), camera.flat ? 1 : 0);
    gl.drawArrays(gl.POINTS, 0, particles.length);
    stop();
  }

  /** Reads attributes from a buffer until the returned function is called. */
  #attributes(slot: Program["slot"], buffer: WebGLBuffer, stride: number, parts: Record<string, readonly [size: number, offset: number]>, per = 0): () => void {
    const gl = this.#gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const slots = Object.entries(parts).flatMap(([name, [size, offset]]) => {
      const at = slot(name);
      if (at < 0) return [];
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset);
      if (per > 0) this.#copies?.divide(at, per);
      return [at];
    });
    return () => {
      for (const at of slots) {
        gl.disableVertexAttribArray(at);
        if (per > 0) this.#copies?.divide(at, 0);
      }
    };
  }

  /** Hands over data that changes from picture to picture. */
  #send(data: Float32Array<ArrayBuffer>): WebGLBuffer {
    const gl = this.#gl;
    this.#stream ??= gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#stream);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    return this.#stream;
  }

  /** The picture on the graphics card, or `null` as long as it is loading. */
  #picture(given: IuiImageSource, used: Set<object>): WebGLTexture | null {
    const source = typeof given === "string" ? this.#pictures.get(given) : given;
    if (!source || iuiIsBlank(source)) return null;
    used.add(source);
    const gl = this.#gl;
    let known = this.#textures.get(source);
    if (known && !known.live) return known.texture;
    const live = "getContext" in source || "videoWidth" in source;
    if (!known) this.#textures.set(source, (known = { texture: gl.createTexture(), live }));
    gl.bindTexture(gl.TEXTURE_2D, known.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if ("videoWidth" in source && source.readyState < 2) {
      // No frame has arrived yet.
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    } else if ("data" in source && source.data instanceof Uint8ClampedArray) {
      const { width, height, data } = source;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(data));
    } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // The older version makes smaller copies only of pictures whose sides are powers of two.
    const smooth = "drawArraysInstanced" in gl;
    if (smooth) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return known.texture;
  }

  dispose(): void {
    this.#gone = true;
    this.#forget();
    for (const stop of this.#stops.splice(0)) stop();
    for (const { buffer } of this.#meshes.values()) this.#gl.deleteBuffer(buffer);
    this.#meshes.clear();
    for (const { texture } of this.#textures.values()) this.#gl.deleteTexture(texture);
    this.#textures.clear();
    for (const made of [this.#solids, this.#dots]) if (made) this.#gl.deleteProgram(made.program);
    if (this.#stream) this.#gl.deleteBuffer(this.#stream);
    this.#solids = this.#dots = this.#stream = null;
  }

  #upload(source: IuiGeometry | readonly IuiVec3[]): Uploaded {
    let uploaded = this.#meshes.get(source);
    if (uploaded) return uploaded;
    const gl = this.#gl;
    const data = "faces" in source ? iuiTriangles(source) : new Float32Array(source.flatMap(({ x, y, z }) => [x, y, z, 0, 0, 1, 0, 0]));
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    uploaded = { buffer, count: data.length / 8 };
    this.#meshes.set(source, uploaded);
    return uploaded;
  }

  #compile(vertex: string, fragment: string): Program {
    const gl = this.#gl;
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new IuiError("unsupported", `the graphics card refused the drawing program: ${gl.getProgramInfoLog(program) ?? "no reason given"}`);
    }
    const uniforms = new Map<string, WebGLUniformLocation | null>();
    const slots = new Map<string, number>();
    return {
      program,
      uniform(name) {
        if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name));
        return uniforms.get(name)!;
      },
      slot(name) {
        if (!slots.has(name)) slots.set(name, gl.getAttribLocation(program, name));
        return slots.get(name)!;
      },
    };
  }
}

/** Numbers per member of a swarm. */
const MEMBER = 17;
const ALONE: readonly IuiSwarmMember[] = [{ matrix: IUI_IDENTITY4, opacity: 1, fill: null }];

function copiesOf(gl: Context): Copies | null {
  if ("drawArraysInstanced" in gl) {
    return { divide: (slot, by) => gl.vertexAttribDivisor(slot, by), draw: (mode, count, copies) => gl.drawArraysInstanced(mode, 0, count, copies) };
  }
  const extra = gl.getExtension("ANGLE_instanced_arrays");
  return extra && { divide: (slot, by) => extra.vertexAttribDivisorANGLE(slot, by), draw: (mode, count, copies) => extra.drawArraysInstancedANGLE(mode, 0, count, copies) };
}

/** Maps what the camera sees to the cube a graphics card works in, with y pointing up. */
export function iuiLensMatrix(camera: IuiCamera, width: number, height: number): number[] {
  const [sx, sy] = [(2 * camera.zoom) / width, (-2 * camera.zoom) / height];
  if (camera.flat) {
    const reach = 1e5;
    return [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, -1 / reach, 0, 0, 0, 0, 1];
  }
  const { perspective, near } = camera;
  const far = Math.max(perspective * 100, near * 1000);
  return [sx * perspective, 0, 0, 0, 0, sy * perspective, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}
