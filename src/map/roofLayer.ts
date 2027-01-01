import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Position } from '../lib/geo';
import { localProjector } from '../lib/sketch/projection';
import { facingOf } from '../lib/sketch/roofs';
import { SHADOW_COLOURS, SHADOW_STYLE } from '../theme';
import { riseShare } from './massRise';

export const ROOF_LAYER = 'roofs';

/** A point on the building, in metres above the map's own zero, which is the ground in the middle of the lot. */
export interface Point3 {
  at: Position;
  z: number;
}
export interface RoofFace {
  /** Flat and convex. */
  points: Point3[];
  colour: string;
  still?: boolean;
  /** Part of a storey, not a roof. Lit more evenly, so the colours of the rooms still read in the shade. */
  even?: boolean;
  /** The level it rises from. Left out, 0. */
  footM?: number;
}
export interface RoofLine {
  ends: [Point3, Point3];
  colour: string;
  widthPx: number;
  still?: boolean;
  footM?: number;
}
export interface RoofDrawing {
  /** Roofs are off or floors are cut away, so shade worked out for the whole building would hang in the air. */
  open?: boolean;
  faces: RoofFace[];
  lines: RoofLine[];
}

/** Lines are pulled this share of the way to the eye, so the face they lie on doesn't cover them. */
const NEARER = 0.004;
/** Light from the north-west and above: east, north, up. */
const LIGHT = [-0.45, 0.35, 0.82];
const DARKEST = 0.62;
const EVEN_DARKEST = 0.84;

const mercator = ([lng, lat]: Position): [number, number] => [(lng + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)];
const EARTH_M = 2 * Math.PI * 6371008.8;
const metresToMercator = (lat: number) => 1 / (EARTH_M * Math.cos((lat * Math.PI) / 180));

type Vec = [number, number, number];
const channels = (hex: string): Vec => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec;

const FACE_FLOATS = 8;
const LINE_FLOATS = 13;

/** Everything as triangles, placed from one corner so the numbers stay small enough for the graphics card. */
export function roofBuffers({ faces, lines }: RoofDrawing, lit = true): { origin: [number, number]; faces: Float32Array<ArrayBuffer>; lines: Float32Array<ArrayBuffer> } | null {
  const first = faces[0]?.points[0] ?? lines[0]?.ends[0];
  if (!first) return null;
  const origin = mercator(first.at);
  const perM = metresToMercator(first.at[1]);
  const place = ({ at, z }: Point3): Vec => {
    const [x, y] = mercator(at);
    return [x - origin[0], y - origin[1], z * perM];
  };
  const faceData = faces.flatMap(({ points, colour, still, even, footM = 0 }) => {
    const placed = points.map(place);
    // Mercator runs south, so turn it back to get a normal that points up.
    const n = facingOf(placed.map(([x, y, z]) => [x / perM, -y / perM, z / perM]));
    const darkest = even ? EVEN_DARKEST : DARKEST;
    const light = darkest + (1 - darkest) * Math.max(0, n.reduce((sum, v, i) => sum + v * LIGHT[i], 0));
    const tint = channels(colour).map((c) => (lit ? c * light : c));
    return placed.slice(2).flatMap((p, i) => [placed[0], placed[i + 1], p].flatMap((v) => [...v, ...tint, still ? 1 : 0, footM * perM]));
  });
  const lineData = lines.flatMap(({ ends, colour, widthPx, still, footM = 0 }) => {
    const [a, b] = ends.map(place);
    const corner = (from: Vec, to: Vec, side: number) => [...from, ...to, ...channels(colour), widthPx, side, still ? 1 : 0, footM * perM];
    // The side is as seen from each end, so it swaps over.
    const [p, q, r, s] = [corner(a, b, 1), corner(a, b, -1), corner(b, a, -1), corner(b, a, 1)];
    return [p, q, r, q, s, r].flat();
  });
  return { origin, faces: new Float32Array(faceData), lines: new Float32Array(lineData) };
}

const LIFT = `
uniform mat4 u_matrix;
uniform float u_rise;
vec4 place(vec3 p, float still, float foot) { return u_matrix * vec4(p.xy, foot + (p.z - foot) * mix(u_rise, 1.0, still), 1.0); }`;
const FACE_VERTEX = `#version 300 es
in vec3 a_pos; in vec3 a_colour; in float a_still; in float a_foot;
out vec3 v_colour;${LIFT}
void main() { v_colour = a_colour; gl_Position = place(a_pos, a_still, a_foot); }`;
const FACE_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v_colour; out vec4 colour;
void main() { colour = vec4(v_colour, 1.0); }`;
const SHADE_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v_colour; uniform float u_opacity; out vec4 colour;
void main() { colour = vec4(v_colour * u_opacity, u_opacity); }`;
const LINE_VERTEX = `#version 300 es
in vec3 a_pos; in vec3 a_other; in vec3 a_colour; in float a_width; in float a_side; in float a_still; in float a_foot;
uniform vec2 u_size; uniform float u_nearer;
out vec3 v_colour; out float v_off; out float v_half;${LIFT}
void main() {
  vec4 here = place(a_pos, a_still, a_foot);
  vec4 there = place(a_other, a_still, a_foot);
  vec2 way = (there.xy / max(there.w, 1e-6) - here.xy / max(here.w, 1e-6)) * u_size;
  way = length(way) > 1e-4 ? normalize(way) : vec2(1.0, 0.0);
  float reach = a_width * 0.5 + 0.75;
  vec2 off = (vec2(-way.y, way.x) * a_side * reach - way * a_width * 0.4) * 2.0 / u_size;
  v_colour = a_colour; v_off = a_side * reach; v_half = a_width * 0.5;
  gl_Position = here + vec4(off * here.w, -u_nearer, 0.0);
}`;
const LINE_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 v_colour; in float v_off; in float v_half; out vec4 colour;
void main() {
  float a = clamp(v_half + 0.5 - abs(v_off), 0.0, 1.0);
  if (a <= 0.0) discard;
  colour = vec4(v_colour * a, a);
}`;

function programOf(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Roofs can't be drawn: ${gl.getProgramInfoLog(program)}`);
  return program;
}

interface Mesh {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
}

function meshOf(gl: WebGL2RenderingContext, program: WebGLProgram, layout: [name: string, size: number][], floats: number): Mesh {
  const [vao, buffer] = [gl.createVertexArray(), gl.createBuffer()];
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let at = 0;
  for (const [name, size] of layout) {
    const place = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, size, gl.FLOAT, false, floats * 4, at * 4);
    at += size;
  }
  gl.bindVertexArray(null);
  return { program, vao, buffer, count: 0 };
}

interface Drawn {
  data: ReturnType<typeof roofBuffers>;
  fresh: boolean;
  open?: boolean;
}
/** For each map, what every layer of this kind draws. */
const drawings = new WeakMap<object, Map<string, Drawn>>();
function drawingsOn(map: object): Map<string, Drawn> {
  const all = drawings.get(map) ?? new Map<string, Drawn>();
  drawings.set(map, all);
  return all;
}
const shades = new WeakMap<object, Drawn>();

/** Shade lies this far off the face under it, and is pulled a little nearer the eye, so the two don't flicker. */
const SHADE_OFF_M = 0.03;
/** Flat roofs are drawn with a skin, which the shade has to clear. */
const SHADE_OVER_M = 0.13;

/** One see-through patch, as a face in the shadow's colour. */
export function shadeFace({ points, still, footM }: Omit<RoofFace, 'colour'>): RoofFace {
  const { project, unproject } = localProjector(points[0].at);
  const n = facingOf(points.map(({ at, z }) => [...project(at), z]));
  const off = (p: Point3): Point3 => {
    const [x, y] = project(p.at);
    return { at: unproject([x + n[0] * SHADE_OFF_M, y + n[1] * SHADE_OFF_M]), z: p.z + n[2] * SHADE_OVER_M };
  };
  return { points: points.map(off), still, footM, colour: SHADOW_COLOURS.shadow };
}

/** The map matrix, moved to start from `origin`. Worked out in full precision before it goes to the graphics card. */
export function matrixFrom(m: ArrayLike<number>, [x, y]: [number, number]): Float32Array<ArrayBuffer> {
  const out = Float32Array.from(m);
  for (let i = 0; i < 4; i++) out[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i];
  return out;
}

/** Sloped roofs and the edges of every roof, sharing the map's depth so whatever stands in front covers them. */
function roofLayer(map: MapLibreMap, hidden: () => boolean, id: string): CustomLayerInterface {
  let faces: Mesh | null = null;
  let lines: Mesh | null = null;
  let shade: Mesh | null = null;
  const upload = (gl: WebGL2RenderingContext, mesh: Mesh, data: Float32Array<ArrayBuffer>, floats: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    mesh.count = data.length / floats;
  };
  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(_map, gl) {
      faces = meshOf(gl, programOf(gl, FACE_VERTEX, FACE_FRAGMENT), [['a_pos', 3], ['a_colour', 3], ['a_still', 1], ['a_foot', 1]], FACE_FLOATS);
      lines = meshOf(gl, programOf(gl, LINE_VERTEX, LINE_FRAGMENT), [['a_pos', 3], ['a_other', 3], ['a_colour', 3], ['a_width', 1], ['a_side', 1], ['a_still', 1], ['a_foot', 1]], LINE_FLOATS);
      shade = meshOf(gl, programOf(gl, FACE_VERTEX, SHADE_FRAGMENT), [['a_pos', 3], ['a_colour', 3], ['a_still', 1], ['a_foot', 1]], FACE_FLOATS);
      for (const drawn of [drawingsOn(map).get(id), shades.get(map)]) if (drawn) drawn.fresh = true;
    },
    onRemove(_map, gl) {
      for (const mesh of [faces, lines, shade]) {
        if (!mesh) continue;
        gl.deleteBuffer(mesh.buffer);
        gl.deleteVertexArray(mesh.vao);
        gl.deleteProgram(mesh.program);
      }
      faces = lines = shade = null;
    },
    render(gl, { defaultProjectionData, nearZ, farZ }: CustomRenderMethodInput) {
      const drawn = drawingsOn(map).get(id);
      if (!drawn?.data || !faces || !lines || !shade || hidden()) return;
      // Only the buildings have shade, not the trees.
      const cast = drawn.open || id !== ROOF_LAYER ? undefined : shades.get(map);
      if (drawn.fresh) {
        upload(gl, faces, drawn.data.faces, FACE_FLOATS);
        upload(gl, lines, drawn.data.lines, LINE_FLOATS);
        drawn.fresh = false;
      }
      if (cast?.fresh) {
        upload(gl, shade, cast.data?.faces ?? new Float32Array(), FACE_FLOATS);
        cast.fresh = false;
      }
      gl.disable(gl.CULL_FACE);
      for (const [mesh, data] of [[faces, drawn.data], [shade, cast?.data], [lines, drawn.data]] as const) {
        if (!mesh.count || !data) continue;
        gl.useProgram(mesh.program);
        gl.uniformMatrix4fv(gl.getUniformLocation(mesh.program, 'u_matrix'), false, matrixFrom(defaultProjectionData.mainMatrix as ArrayLike<number>, data.origin));
        gl.uniform1f(gl.getUniformLocation(mesh.program, 'u_rise'), riseShare(map));
        if (mesh === lines) {
          const { clientWidth, clientHeight } = map.getCanvas();
          gl.uniform2f(gl.getUniformLocation(mesh.program, 'u_size'), clientWidth, clientHeight);
          gl.uniform1f(gl.getUniformLocation(mesh.program, 'u_nearer'), (NEARER * 2 * farZ * nearZ) / (farZ - nearZ));
          // Their soft sides would hide what is drawn next to them.
          gl.depthMask(false);
        }
        if (mesh === shade) {
          gl.uniform1f(gl.getUniformLocation(mesh.program, 'u_opacity'), SHADOW_STYLE.opacity);
          gl.depthMask(false);
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(-1, -4);
        }
        gl.bindVertexArray(mesh.vao);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
        if (mesh === shade) {
          gl.disable(gl.POLYGON_OFFSET_FILL);
          gl.depthMask(true);
        }
      }
      gl.bindVertexArray(null);
    },
  };
}

/** Over the building and under the marks for editing it. */
export function addRoofLayer(map: MapLibreMap, hidden: () => boolean, beforeId?: string, id = ROOF_LAYER): void {
  if (map.getLayer(id)) return;
  map.addLayer(roofLayer(map, hidden, id), beforeId);
}

export function setRoofs(map: MapLibreMap, drawing: RoofDrawing, id = ROOF_LAYER): void {
  drawingsOn(map).set(id, { data: roofBuffers(drawing), fresh: true, open: drawing.open });
  map.triggerRepaint?.();
}

/** The shade on walls and roofs. An empty list takes it away. */
export function setShade(map: MapLibreMap, patches: Omit<RoofFace, 'colour'>[]): void {
  if (!patches.length && !shades.has(map)) return;
  if (patches.length) shades.set(map, { data: roofBuffers({ faces: patches.map(shadeFace), lines: [] }, false), fresh: true });
  else shades.delete(map);
  map.triggerRepaint?.();
}
