import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { localProjector } from '../lib/sketch/projection';
import { BASEMAP_COLOURS, THEME_CHANGE_MS, type MapTheme } from '../theme';
import { channels, matrixFrom, mercator, metresToMercator, programOf } from './roofLayer';

export const SPREAD_LAYER = 'theme-spread';
/** The soft edge, as a share of how far the new colours have spread. */
const EDGE_SHARE = 0.12;

const VERTEX = `#version 300 es
uniform mat4 u_now; uniform mat4 u_then; uniform float u_size;
in vec2 a_corner; out highp vec2 v_ground; out highp vec4 v_then;
void main() {
  v_ground = a_corner * u_size;
  v_then = u_then * vec4(v_ground, 0.0, 1.0);
  gl_Position = u_now * vec4(v_ground, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_picture; uniform vec3 u_ground; uniform float u_inner; uniform float u_outer;
in highp vec2 v_ground; in highp vec4 v_then; out vec4 colour;
void main() {
  float a = smoothstep(u_inner, u_outer, length(v_ground));
  if (a <= 0.0) discard;
  vec2 at = v_then.xy / v_then.w * 0.5 + 0.5;
  vec2 inset = min(at, 1.0 - at);
  float seen = v_then.w > 0.0 ? smoothstep(0.0, 0.04, min(inset.x, inset.y)) : 0.0;
  colour = vec4(mix(u_ground, texture(u_picture, clamp(at, 0.0, 1.0)).rgb, seen) * a, a);
}`;

/** How far the new colours have spread, in metres, when they must cover `reachM` by the end. Slow at first, so the start can be seen. */
export const spreadRadiusM = (reachM: number, share: number): number => (reachM / (1 - EDGE_SHARE)) * Math.min(1, Math.max(0, share)) ** 2;

/** How far it is from a point to the furthest ground on screen. */
export function reachFrom(at: Position, corners: Position[]): number {
  const { project } = localProjector(at);
  return Math.max(...corners.map((c) => Math.hypot(...project(c))));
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
    const reach = reachFrom(spread.at, seen);
    const outer = spreadRadiusM(reach, share);
    const perM = metresToMercator(spread.at[1]);
    const at = (name: string) => gl.getUniformLocation(program, name);
    gl.useProgram(program);
    gl.uniformMatrix4fv(at('u_now'), false, matrixFrom(matrix, mercator(spread.at)));
    gl.uniformMatrix4fv(at('u_then'), false, spread.then);
    gl.uniform1f(at('u_size'), reach * 1.5 * perM);
    gl.uniform1f(at('u_inner'), outer * (1 - EDGE_SHARE) * perM);
    gl.uniform1f(at('u_outer'), Math.max(outer, 0.01) * perM);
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
