import { iuiParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import { iuiOwn } from "../core/scope.ts";
import type { IuiCamera } from "./camera.ts";
import type { IuiGeometry } from "./geometry.ts";
import { iuiMatrix4Multiply } from "./matrix4.ts";
import { IuiMesh, type IuiSpaceGroup, IuiSpaceLine } from "./node.ts";
import { type IuiVec3, iuiVec3Normalize } from "./vector3.ts";
import { determinant, faceNormal, normalMatrix } from "./view.ts";

const VERTEX = `
attribute vec3 place;
attribute vec3 normal;
uniform mat4 lens;
uniform mat3 turn;
uniform vec3 light;
uniform float ambient;
uniform float lit;
varying float front;
varying float back;
void main() {
  gl_Position = lens * vec4(place, 1.0);
  vec3 facing = normalize(turn * normal);
  float angle = dot(facing, light);
  front = mix(1.0, ambient + (1.0 - ambient) * max(0.0, angle), lit);
  back = mix(1.0, ambient + (1.0 - ambient) * max(0.0, -angle), lit);
}`;

const FRAGMENT = `
precision highp float;
uniform vec4 color;
uniform float flip;
varying float front;
varying float back;
vec3 decode(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  bool facing = gl_FrontFacing == (flip > 0.0);
  vec3 shade = min(vec3(1.0), decode(color.rgb) * (facing ? front : back));
  gl_FragColor = vec4(encode(shade) * color.a, color.a);
}`;

interface Uploaded {
  buffer: WebGLBuffer;
  count: number;
}

/**
 * Draws meshes and lines with the graphics card. Handles faces that cut through each
 * other and large models, using the same camera and light as the other outputs.
 */
export class IuiWebglSpace {
  readonly canvas: HTMLCanvasElement;
  readonly world: IuiSpaceGroup;
  readonly camera: IuiCamera;
  light: IuiVec3 = { x: -0.4, y: -0.8, z: 1 };
  ambient = 0.35;
  #gl: WebGLRenderingContext;
  #program: WebGLProgram | null = null;
  #meshes = new Map<IuiGeometry | readonly IuiVec3[], Uploaded>();
  #stops: (() => void)[] = [];

  #forget: () => void;

  constructor(canvas: HTMLCanvasElement, world: IuiSpaceGroup, camera: IuiCamera) {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) throw new IuiError("unsupported", "WebGL is not available; draw the same world with IuiSpaceView instead");
    this.canvas = canvas;
    this.world = world;
    this.camera = camera;
    this.#gl = gl;
    const lost = (event: Event) => event.preventDefault();
    const restored = () => {
      this.#meshes.clear();
      this.#program = null;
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
    const program = (this.#program ??= this.#compile());
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const { x, y, z } = iuiVec3Normalize(this.light);
    gl.uniform3f(uniform("light"), x, y, z);
    gl.uniform1f(uniform("ambient"), this.ambient);

    const lens = iuiMatrix4Multiply(iuiLensMatrix(camera, width, height), camera.viewMatrix);
    const used = new Set<object>();
    const calls: { layer: number; solid: boolean; depth: number; run: () => void }[] = [];
    this.world.walk((node, world, opacity, layer) => {
      const paint = (source: IuiGeometry | readonly IuiVec3[], color: string, mode: number, lit: boolean, solid: boolean) => {
        used.add(source);
        const { r, g, b, a } = iuiParseColor(color);
        const alpha = a * opacity;
        const seen = iuiMatrix4Multiply(camera.viewMatrix, world);
        calls.push({
          layer,
          solid: alpha >= 1,
          depth: -seen[14]!,
          run: () => {
            const { buffer, count } = this.#upload(source);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            for (const [name, offset] of [["place", 0], ["normal", 12]] as const) {
              const slot = gl.getAttribLocation(program, name);
              gl.enableVertexAttribArray(slot);
              gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, 24, offset);
            }
            const flip = determinant(world) < 0 ? -1 : 1;
            gl.uniformMatrix4fv(uniform("lens"), false, iuiMatrix4Multiply(lens, world) as number[]);
            gl.uniformMatrix3fv(uniform("turn"), false, normalMatrix(world));
            gl.uniform4f(uniform("color"), r, g, b, alpha);
            gl.uniform1f(uniform("lit"), lit ? 1 : 0);
            gl.uniform1f(uniform("flip"), flip);
            // The y axis points up on the graphics card, which turns our winding round.
            gl.frontFace(gl.CW);
            if (solid) gl.enable(gl.CULL_FACE);
            else gl.disable(gl.CULL_FACE);
            gl.cullFace(flip > 0 ? gl.BACK : gl.FRONT);
            gl.drawArrays(mode, 0, count);
          },
        });
      };
      if (node instanceof IuiMesh && node.fill && node.geometry.faces.length > 0) {
        paint(node.geometry, node.fill, gl.TRIANGLES, node.lit, node.geometry.solid);
      } else if (node instanceof IuiSpaceLine && node.points.length > 1) paint(node.points, node.stroke, gl.LINE_STRIP, false, false);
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
  }

  dispose(): void {
    this.#forget();
    for (const stop of this.#stops.splice(0)) stop();
    for (const { buffer } of this.#meshes.values()) this.#gl.deleteBuffer(buffer);
    this.#meshes.clear();
    if (this.#program) this.#gl.deleteProgram(this.#program);
    this.#program = null;
  }

  #upload(source: IuiGeometry | readonly IuiVec3[]): Uploaded {
    let uploaded = this.#meshes.get(source);
    if (uploaded) return uploaded;
    const gl = this.#gl;
    const data = "faces" in source ? iuiTriangles(source) : new Float32Array(source.flatMap(({ x, y, z }) => [x, y, z, 0, 0, 1]));
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    uploaded = { buffer, count: data.length / 6 };
    this.#meshes.set(source, uploaded);
    return uploaded;
  }

  #compile(): WebGLProgram {
    const gl = this.#gl;
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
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
    return program;
  }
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

/** Six numbers per corner: place and direction of the face. Faces may be any outline without holes. */
export function iuiTriangles({ points, faces }: IuiGeometry): Float32Array {
  const data: number[] = [];
  for (const face of faces) {
    const corners = face.map((i) => points[i]!);
    const normal = faceNormal(corners, 1);
    for (const triangle of cutIntoTriangles(corners, normal)) {
      for (const i of triangle) {
        const { x, y, z } = corners[i]!;
        data.push(x, y, z, normal.x, normal.y, normal.z);
      }
    }
  }
  return new Float32Array(data);
}

/** Cuts off one corner after another. Works for outlines with dents, unlike a fan. */
function cutIntoTriangles(corners: readonly IuiVec3[], normal: IuiVec3): [number, number, number][] {
  if (corners.length === 3) return [[0, 1, 2]];
  // Seen along the strongest axis of its direction, the face becomes a plain 2d outline.
  const [ax, ay, az] = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)];
  const flat = corners.map(({ x, y, z }) =>
    az >= ax && az >= ay ? { u: x * Math.sign(normal.z), v: y } : ax >= ay ? { u: y * Math.sign(normal.x), v: z } : { u: z * Math.sign(normal.y), v: x },
  );
  const area = (a: number, b: number, c: number) =>
    (flat[b]!.u - flat[a]!.u) * (flat[c]!.v - flat[a]!.v) - (flat[c]!.u - flat[a]!.u) * (flat[b]!.v - flat[a]!.v);
  const left = corners.map((_, i) => i);
  const triangles: [number, number, number][] = [];
  while (left.length > 3) {
    const count = left.length;
    let cut = left.findIndex((b, i) => {
      const [a, c] = [left[(i + count - 1) % count]!, left[(i + 1) % count]!];
      if (area(a, b, c) <= 0) return false;
      return !left.some((p) => p !== a && p !== b && p !== c && area(a, b, p) >= 0 && area(b, c, p) >= 0 && area(c, a, p) >= 0);
    });
    // Outlines that touch or cross themselves have no clean corner; any cut keeps things going.
    if (cut < 0) cut = 0;
    triangles.push([left[(cut + count - 1) % count]!, left[cut]!, left[(cut + 1) % count]!]);
    left.splice(cut, 1);
  }
  triangles.push([left[0]!, left[1]!, left[2]!]);
  return triangles;
}
