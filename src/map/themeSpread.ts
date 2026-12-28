import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { localProjector } from '../lib/sketch/projection';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, type MapTheme } from '../theme';
import { channels, matrixFrom, mercator, metresToMercator, programOf } from './roofLayer';

export const SPREAD_LAYER = 'theme-spread';
/*
 * All as shares of the way from the lot to the furthest corner of the screen. Ahead of the front the old map breaks into
 * blocks. Behind it each block steps through plain tones to the new ground, then clears to show the new map.
 */
const AHEAD = 0.18;
const RAGGED = 0.3;
const BEHIND = 0.3;

/** The blocks get bigger with the screen, so they read as pixels on a phone and on a desktop. */
export const blockPx = (width: number, height: number): number => Math.max(26, Math.round(Math.min(width, height) / 20));

/** Where the front is. It starts just short of the lot and ends once the slowest block in the furthest corner has cleared. */
export const frontAt = (share: number): number => -AHEAD + (1 + AHEAD + RAGGED + BEHIND) * Math.min(1, Math.max(0, share));

const VERTEX = `#version 300 es
uniform mat4 u_now; uniform mat4 u_then; uniform float u_size;
in vec2 a_corner; out highp vec4 v_then;
void main() {
  vec4 ground = vec4(a_corner * u_size, 0.0, 1.0);
  v_then = u_then * ground;
  gl_Position = u_now * ground;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_picture; uniform vec3 u_old; uniform vec3 u_new; uniform mat4 u_then;
uniform float u_front; uniform float u_block; uniform vec2 u_lot; uniform float u_reach;
uniform vec2 u_screen; uniform mat3 u_metres; uniform float u_per_m;
in highp vec4 v_then; out vec4 colour;
float chance(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec3 before(vec4 then, float blur) {
  vec2 at = then.xy / then.w * 0.5 + 0.5;
  vec2 inset = min(at, 1.0 - at);
  float seen = then.w > 0.0 ? smoothstep(0.0, 0.04, min(inset.x, inset.y)) : 0.0;
  return mix(u_old, textureLod(u_picture, clamp(at, 0.0, 1.0), blur).rgb, seen);
}
void main() {
  vec2 block = floor(gl_FragCoord.xy / u_block);
  vec2 middle = (block + 0.5) * u_block;
  float luck = chance(block);
  float age = u_front - min(1.0, length(middle - u_lot) / u_reach) - ${RAGGED.toFixed(2)} * luck;
  if (age > ${BEHIND.toFixed(2)}) discard;
  if (age < -${AHEAD.toFixed(2)}) { colour = vec4(before(v_then, 0.0), 1.0); return; }
  vec3 ground = u_metres * vec3(middle / u_screen * 2.0 - 1.0, 1.0);
  vec3 old = before(u_then * vec4(ground.xy / ground.z * u_per_m, 0.0, 1.0), log2(u_block));
  float shade = chance(block + 57.0) - 0.5;
  if (age < 0.0) { colour = vec4(mix(old, u_new, 0.1 + 0.12 * shade), 1.0); return; }
  float step = min(3.0, floor(age / ${BEHIND.toFixed(2)} * 4.0) + 1.0) / 3.0;
  colour = vec4(mix(old, u_new, clamp(step + 0.22 * shade - 0.08, 0.0, 1.0)), 1.0);
}`;

/** How far it is from a point to the furthest ground on screen. */
export function reachFrom(at: Position, corners: Position[]): number {
  const { project } = localProjector(at);
  return Math.max(...corners.map((c) => Math.hypot(...project(c))));
}

/** Turns a place on screen, from -1 to 1 each way, into metres east and south of the origin of `m`. Column by column, for the graphics card. */
export function screenToMetres(m: ArrayLike<number>, perM: number): number[] {
  const [a, b, c, d, e, f, g, h, i] = [m[0] * perM, m[4] * perM, m[12], m[1] * perM, m[5] * perM, m[13], m[3] * perM, m[7] * perM, m[15]];
  const inverse = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d];
  // Only the ratios count, so there is no need to divide by the determinant, just to keep the numbers small.
  const most = Math.max(...inverse.map(Math.abs));
  return inverse.map((n) => n / most);
}

interface Spread {
  at: Position;
  from: MapTheme;
  /** Set by the first frame drawn after the colours change. */
  start?: number;
  then: Float32Array<ArrayBuffer>;
}

class SpreadLayer implements CustomLayerInterface {
  readonly id = SPREAD_LAYER;
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private readonly map: MapLibreMap;
  private wanted: { at: Position; from: MapTheme } | null = null;
  private spread: Spread | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private corners: WebGLBuffer | null = null;
  private picture: WebGLTexture | null = null;

  constructor(map: MapLibreMap) {
    this.map = map;
  }

  /** Keeps a picture of the ground as it looks now. False when it could not. */
  capture(at: Position, from: MapTheme): boolean {
    this.wanted = { at, from };
    this.map.redraw();
    const taken = this.wanted === null;
    this.wanted = null;
    return taken;
  }

  stop(): void {
    this.spread = null;
  }

  onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.program = programOf(gl, VERTEX, FRAGMENT);
    this.vao = gl.createVertexArray();
    this.corners = gl.createBuffer();
    this.picture = gl.createTexture();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(this.program, 'a_corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    gl.deleteProgram(this.program);
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.corners);
    gl.deleteTexture(this.picture);
    this.program = this.vao = this.corners = this.picture = null;
    this.spread = null;
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput): void {
    if (!this.program) return;
    const matrix = defaultProjectionData.mainMatrix as ArrayLike<number>;
    // Drawn first, so that a spread cut short is part of the picture for the next one.
    this.draw(gl, matrix);
    if (!this.wanted) return;
    const { at, from } = this.wanted;
    gl.bindTexture(gl.TEXTURE_2D, this.picture);
    gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, 0);
    // The smaller copies give each block the average of what it covers.
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.spread = { at, from, then: matrixFrom(matrix, mercator(at)) };
    this.wanted = null;
  }

  private draw(gl: WebGL2RenderingContext, matrix: ArrayLike<number>): void {
    const { spread, program } = this;
    if (!spread || !program) return;
    const now = performance.now();
    spread.start ??= now;
    const share = (now - spread.start) / THEME_CHANGE_MS;
    if (share >= 1) {
      this.spread = null;
      // Lets go of a picture the size of the screen.
      gl.bindTexture(gl.TEXTURE_2D, this.picture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      return;
    }
    const { clientWidth: w, clientHeight: h } = this.map.getCanvas();
    const corners: [number, number][] = [[0, 0], [w, 0], [0, h], [w, h]];
    const seen = corners.map((p) => this.map.unproject(p)).map((p): Position => [p.lng, p.lat]);
    const reach = reachFrom(spread.at, seen);
    const here = matrixFrom(matrix, mercator(spread.at));
    const perM = metresToMercator(spread.at[1]);
    const at = (name: string) => gl.getUniformLocation(program, name);
    gl.useProgram(program);
    gl.uniformMatrix4fv(at('u_now'), false, here);
    gl.uniformMatrix4fv(at('u_then'), false, spread.then);
    gl.uniform1f(at('u_size'), reach * 1.5 * perM);
    const ratio = gl.drawingBufferWidth / w;
    const lot = this.map.project(spread.at);
    gl.uniform1f(at('u_front'), frontAt(share));
    gl.uniform1f(at('u_block'), Math.round(blockPx(w, h) * ratio));
    gl.uniform2f(at('u_lot'), lot.x * ratio, (h - lot.y) * ratio);
    gl.uniform1f(at('u_reach'), Math.max(...corners.map(([x, y]) => Math.hypot(x - lot.x, y - lot.y))) * ratio);
    gl.uniform1f(at('u_per_m'), perM);
    gl.uniform2f(at('u_screen'), gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniformMatrix3fv(at('u_metres'), false, screenToMetres(here, perM));
    gl.uniform3fv(at('u_old'), channels(BASEMAP_COLOURS[spread.from].ground));
    gl.uniform3fv(at('u_new'), channels(BASEMAP_COLOURS[spread.from === 'dark' ? 'light' : 'dark'].ground));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.picture);
    gl.uniform1i(at('u_picture'), 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    this.map.triggerRepaint();
  }
}

const layers = new WeakMap<MapLibreMap, SpreadLayer>();

/** Above the lots and below the design. MapLibre drops it when a tablet takes the graphics away, so it is put back when needed. */
export function addSpreadLayer(map: MapLibreMap, beforeId?: string): SpreadLayer {
  const there = layers.get(map);
  if (there && map.getLayer(SPREAD_LAYER)) return there;
  const layer = new SpreadLayer(map);
  map.addLayer(layer, beforeId);
  layers.set(map, layer);
  return layer;
}
