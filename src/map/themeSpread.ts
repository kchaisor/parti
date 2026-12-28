import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { localProjector } from '../lib/sketch/projection';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, type MapTheme } from '../theme';
import { channels, matrixFrom, mercator, metresToMercator, programOf } from './roofLayer';

export const SPREAD_LAYER = 'theme-spread';
/** The blocks the change is made of, on screen. */
const BLOCK_PX = 22;
/** How ragged the front is, as a share of how far the new colours have spread. */
const EDGE_SHARE = 0.4;
/** The blocks at the corners have their middles on screen, but not quite their far sides. */
const REACH_SLACK = 1.05;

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
uniform sampler2D u_picture; uniform vec3 u_ground; uniform float u_spread; uniform float u_edge;
uniform float u_block; uniform vec2 u_screen; uniform mat3 u_metres;
in highp vec4 v_then; out vec4 colour;
float chance(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void main() {
  // The whole block goes by the ground under its middle, plus its own luck.
  vec2 block = floor(gl_FragCoord.xy / u_block);
  vec3 ground = u_metres * vec3((block + 0.5) * u_block / u_screen * 2.0 - 1.0, 1.0);
  float away = length(ground.xy / ground.z);
  float turn = u_spread * (1.0 - u_edge * chance(block));
  if (away < turn * 0.9) discard;
  // Each one is half way for a moment before it changes.
  float a = away < turn ? 0.5 : 1.0;
  vec2 at = v_then.xy / v_then.w * 0.5 + 0.5;
  vec2 inset = min(at, 1.0 - at);
  float seen = v_then.w > 0.0 ? smoothstep(0.0, 0.04, min(inset.x, inset.y)) : 0.0;
  colour = vec4(mix(u_ground, texture(u_picture, clamp(at, 0.0, 1.0)).rgb, seen) * a, a);
}`;

/** How far the new colours have spread, in metres, when they must cover `reachM` by the end. Slow at first, so the start can be seen. */
export const spreadRadiusM = (reachM: number, share: number): number => (reachM / (0.9 * (1 - EDGE_SHARE))) * Math.min(1, Math.max(0, share)) ** 3;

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
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    for (const size of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, size, gl.LINEAR);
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
    const seen = ([[0, 0], [w, 0], [0, h], [w, h]] as [number, number][]).map((p) => this.map.unproject(p)).map((p): Position => [p.lng, p.lat]);
    const reach = reachFrom(spread.at, seen) * REACH_SLACK;
    const here = matrixFrom(matrix, mercator(spread.at));
    const perM = metresToMercator(spread.at[1]);
    const at = (name: string) => gl.getUniformLocation(program, name);
    gl.useProgram(program);
    gl.uniformMatrix4fv(at('u_now'), false, here);
    gl.uniformMatrix4fv(at('u_then'), false, spread.then);
    gl.uniform1f(at('u_size'), reach * 1.5 * perM);
    gl.uniform1f(at('u_spread'), spreadRadiusM(reach, share));
    gl.uniform1f(at('u_edge'), EDGE_SHARE);
    gl.uniform1f(at('u_block'), Math.round((BLOCK_PX * gl.drawingBufferWidth) / w));
    gl.uniform2f(at('u_screen'), gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniformMatrix3fv(at('u_metres'), false, screenToMetres(here, perM));
    gl.uniform3fv(at('u_ground'), channels(BASEMAP_COLOURS[spread.from].ground));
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
