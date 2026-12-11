import type { Position } from '../geo';
import { ringEdgeLengthM } from './edgeLabels';
import { DEFAULT_FLOOR_HEIGHT_M, totalHeightM } from './mass';
import { localProjector, type Metres } from './projection';
import { tenthOfMetre } from './snapRing';
import { rationalise, type SnapKind } from './rationalise';
import { simplifyStroke } from './simplify';
import {
  BOX_AUTO_CONFIDENCE_FRACTION,
  BOX_MAX_HEIGHT_M,
  BOX_MIN_CONFIDENCE_FRACTION,
  BOX_MIN_HEIGHT_M,
  BOX_MIN_PITCH_DEG,
  BOX_UPRIGHT_CORNER_PX,
  BOX_UPRIGHT_MAX_ANGLE_DEG,
  BOX_UPRIGHT_MAX_BOW_FRACTION,
  BOX_UPRIGHT_MIN_PX,
  RECTANGLE_ANGLE_EPSILON_DEG,
  RECTANGLE_SIDE_EPSILON_FRACTION,
} from './tolerances';

export interface ScreenPx {
  x: number;
  y: number;
}

export interface PenSample {
  screen: ScreenPx;
  ground: Position | null;
}

export type PenStroke = PenSample[];

export interface BoxCamera {
  ground: Position;
  altitudeM: number;
}

export interface BoxView {
  camera: BoxCamera;
  project: (p: Position) => ScreenPx;
  pitchDeg: number;
}

export type BoxCue = 'footprint' | 'corner' | 'vertical' | 'straight';

export type BoxRejectReason =
  | 'not-tilted'
  | 'no-camera'
  | 'footprint-not-four-corners'
  | 'upright-too-short'
  | 'upright-far-from-corner'
  | 'upright-not-vertical'
  | 'upright-not-straight'
  | 'above-horizon'
  | 'height-out-of-range';

export interface BoxRead {
  kind: 'box';
  ring: Position[];
  snap: SnapKind | 'none';
  corner: number;
  widthM: number;
  lengthM: number;
  heightM: number;
  confidence: number;
  cues: Record<BoxCue, number>;
}

export interface NotBox {
  kind: 'notBox';
  reason: BoxRejectReason;
}

export type BoxRecognition = BoxRead | NotBox;

export type BoxVerdict = 'accept' | 'ask' | 'reject';

const DEG = 180 / Math.PI;
const RAY_EPSILON_M = 1e-6;
const REFERENCE_HEIGHT_M = 10;
const FOOTPRINT_CUE = { rectangle: 1, squared: 0.85, none: 0.6 } as const;

export function heightFromUpright(base: Position, topGround: Position, camera: BoxCamera): number | null {
  const { project } = localProjector(camera.ground);
  const [px, py] = project(base);
  const [tx, ty] = project(topGround);
  const r = Math.hypot(px, py);
  if (r < RAY_EPSILON_M) return null;
  const d = ((tx - px) * px + (ty - py) * py) / r;
  if (!(d > 0)) return null;
  const h = (camera.altitudeM * d) / (r + d);
  return Number.isFinite(h) ? h : null;
}

const dist = (a: ScreenPx, b: ScreenPx) => Math.hypot(a.x - b.x, a.y - b.y);

function nearestCorner(ring: Position[], at: ScreenPx, project: BoxView['project']): { index: number; px: number } {
  let best = { index: 0, px: Infinity };
  ring.forEach((c, index) => {
    const px = dist(project(c), at);
    if (px < best.px) best = { index, px };
  });
  return best;
}

function isRectangle(ring: Position[]): boolean {
  if (ring.length !== 4) return false;
  const { project } = localProjector(ring[0]);
  const pts = ring.map(project);
  const edge = (i: number): Metres => [pts[(i + 1) % 4][0] - pts[i][0], pts[(i + 1) % 4][1] - pts[i][1]];
  const len = [0, 1, 2, 3].map((i) => Math.hypot(...edge(i)));
  if (len.some((l) => l === 0)) return false;
  const sides = Math.abs(len[0] - len[2]) <= RECTANGLE_SIDE_EPSILON_FRACTION * len[0] && Math.abs(len[1] - len[3]) <= RECTANGLE_SIDE_EPSILON_FRACTION * len[1];
  const square = [0, 1, 2, 3].every((i) => {
    const a = edge(i);
    const b = edge((i + 1) % 4);
    return Math.abs(Math.asin((a[0] * b[1] - a[1] * b[0]) / (len[i] * len[(i + 1) % 4])) * DEG) >= 90 - RECTANGLE_ANGLE_EPSILON_DEG;
  });
  return sides && square;
}

export function expectedUprightDirection(corner: Position, view: BoxView): ScreenPx | null {
  const { camera } = view;
  const { project, unproject } = localProjector(camera.ground);
  const [px, py] = project(corner);
  const h = Math.min(REFERENCE_HEIGHT_M, camera.altitudeM / 2);
  const k = camera.altitudeM / (camera.altitudeM - h);
  const lifted = view.project(unproject([px * k, py * k]));
  const base = view.project(corner);
  const dx = lifted.x - base.x;
  const dy = lifted.y - base.y;
  return Math.hypot(dx, dy) > 0 ? { x: dx, y: dy } : null;
}

function maxBow(stroke: PenStroke, a: ScreenPx, b: ScreenPx): number {
  const chord = dist(a, b);
  return stroke.reduce((m, s) => Math.max(m, Math.abs((b.x - a.x) * (s.screen.y - a.y) - (b.y - a.y) * (s.screen.x - a.x)) / chord), 0);
}

const reject = (reason: BoxRejectReason): NotBox => ({ kind: 'notBox', reason });

export function recogniseBox(ground: PenStroke, upright: PenStroke, view: BoxView): BoxRecognition {
  if (view.pitchDeg < BOX_MIN_PITCH_DEG) return reject('not-tilted');

  const loop = ground.flatMap((s) => (s.ground ? [s.ground] : []));
  const simplified = simplifyStroke(loop);
  if (!simplified) return reject('footprint-not-four-corners');
  const snapped = rationalise(simplified);
  const ring = snapped.ring;
  if (ring.length !== 4) return reject('footprint-not-four-corners');
  const snap = snapped.kind === 'none' && isRectangle(ring) ? 'rectangle' : snapped.kind;

  if (upright.length < 2) return reject('upright-too-short');
  const first = upright[0];
  const last = upright[upright.length - 1];
  const chord = dist(first.screen, last.screen);
  if (chord < BOX_UPRIGHT_MIN_PX) return reject('upright-too-short');

  const atFirst = nearestCorner(ring, first.screen, view.project);
  const atLast = nearestCorner(ring, last.screen, view.project);
  const [base, top, near] = atFirst.px <= atLast.px ? [first, last, atFirst] : [last, first, atLast];
  if (near.px > BOX_UPRIGHT_CORNER_PX) return reject('upright-far-from-corner');

  const bow = maxBow(upright, base.screen, top.screen) / chord;
  if (bow > BOX_UPRIGHT_MAX_BOW_FRACTION) return reject('upright-not-straight');

  const corner = ring[near.index];
  const expected = expectedUprightDirection(corner, view);
  if (!expected) return reject('upright-not-vertical');
  const dx = top.screen.x - base.screen.x;
  const dy = top.screen.y - base.screen.y;
  const angle = Math.abs(Math.atan2(expected.x * dy - expected.y * dx, expected.x * dx + expected.y * dy)) * DEG;
  if (angle > BOX_UPRIGHT_MAX_ANGLE_DEG) return reject('upright-not-vertical');

  if (!top.ground) return reject('above-horizon');
  const heightM = heightFromUpright(corner, top.ground, view.camera);
  if (heightM === null || heightM < BOX_MIN_HEIGHT_M || heightM > BOX_MAX_HEIGHT_M) return reject('height-out-of-range');

  const cues = {
    footprint: FOOTPRINT_CUE[snap],
    corner: 1 - near.px / BOX_UPRIGHT_CORNER_PX,
    vertical: 1 - angle / BOX_UPRIGHT_MAX_ANGLE_DEG,
    straight: 1 - bow / BOX_UPRIGHT_MAX_BOW_FRACTION,
  };
  const { project } = localProjector(ring[0]);
  const [p0, p1, p2] = ring.map(project);
  return {
    kind: 'box',
    ring,
    snap,
    corner: near.index,
    widthM: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]),
    lengthM: Math.hypot(p2[0] - p1[0], p2[1] - p1[1]),
    heightM,
    confidence: cues.footprint * cues.corner * cues.vertical * cues.straight,
    cues,
  };
}

export function liveBoxHeight(footprint: Position[], upright: PenStroke, view: BoxView): number | null {
  if (upright.length < 2) return null;
  const near = nearestCorner(footprint, upright[0].screen, view.project);
  const top = upright[upright.length - 1].ground;
  if (near.px > BOX_UPRIGHT_CORNER_PX || !top) return null;
  return heightFromUpright(footprint[near.index], top, view.camera);
}

export interface LiveBoxMass {
  rings: Position[][];
  storeys: number;
  floorHeightM: number;
}

export function liveBoxMass(footprint: Position[], heightM: number | null, floorHeightM: number = DEFAULT_FLOOR_HEIGHT_M): LiveBoxMass | null {
  if (heightM === null || heightM < BOX_MIN_HEIGHT_M || heightM > BOX_MAX_HEIGHT_M || footprint.length < 3) return null;
  return { rings: [footprint], ...boxStoreys(heightM, floorHeightM) };
}

export function boxVerdict(r: BoxRecognition): BoxVerdict {
  if (r.kind === 'notBox' || r.confidence < BOX_MIN_CONFIDENCE_FRACTION) return 'reject';
  return r.confidence < BOX_AUTO_CONFIDENCE_FRACTION ? 'ask' : 'accept';
}

export function boxStoreys(heightM: number, floorHeightM: number): { storeys: number; floorHeightM: number } {
  const n = Math.round(heightM / floorHeightM);
  const storeys = Number.isFinite(n) ? Math.max(1, n) : 1;
  return { storeys, floorHeightM: Math.round((heightM / storeys) * 10) / 10 };
}

export interface BoxDimensions {
  widthM: number;
  lengthM: number;
  storeys: number;
  floorHeightM: number;
  heightM: number;
}

const tenth = tenthOfMetre;

export function boxDimensions(ring: Position[], heightM: number, floorHeightM: number): BoxDimensions {
  const snapped = boxStoreys(heightM, floorHeightM);
  return {
    widthM: tenth(ringEdgeLengthM(ring, 0)),
    lengthM: tenth(ringEdgeLengthM(ring, 1)),
    ...snapped,
    heightM: tenth(totalHeightM(snapped.storeys, snapped.floorHeightM)),
  };
}

export function formatBoxPrompt(r: Pick<BoxDimensions, 'widthM' | 'lengthM' | 'heightM'>): string {
  return `Box, ${r.widthM.toFixed(1)} \u00d7 ${r.lengthM.toFixed(1)} \u00d7 ${r.heightM.toFixed(1)} m?`;
}

export function formatUprightPill(heightM: number, floorHeightM: number = DEFAULT_FLOOR_HEIGHT_M): string {
  const { storeys, floorHeightM: floor } = boxStoreys(heightM, floorHeightM);
  return `${tenth(totalHeightM(storeys, floor)).toFixed(1)} m \u00b7 ${storeys} ${storeys === 1 ? 'storey' : 'storeys'}`;
}

const RETRYABLE_REASONS: readonly BoxRejectReason[] = [
  'upright-too-short',
  'upright-far-from-corner',
  'upright-not-vertical',
  'upright-not-straight',
  'above-horizon',
  'height-out-of-range',
];

export const boxRetryable = (r: BoxRecognition): boolean => r.kind === 'box' || RETRYABLE_REASONS.includes(r.reason);

const REJECT_NOTICE: Record<BoxRejectReason, string> = {
  'not-tilted': 'Tilt the map to draw a box.',
  'no-camera': 'The map camera could not be read, so the height was not read.',
  'footprint-not-four-corners': 'the first stroke must go round four ground corners',
  'upright-too-short': 'the upright stroke was too short',
  'upright-far-from-corner': 'the upright stroke must start at a corner',
  'upright-not-vertical': 'the upright stroke must go straight up',
  'upright-not-straight': 'the upright stroke must be a straight line',
  'above-horizon': 'the top of the upright stroke is above the horizon',
  'height-out-of-range': 'the height was out of range',
};

export function boxRejectNotice(reason: BoxRejectReason): string {
  const text = REJECT_NOTICE[reason];
  return reason === 'not-tilted' || reason === 'no-camera' ? text : `Not read as a box: ${text}.`;
}
