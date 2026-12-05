import type { Position } from '../geo';
import type { SnapKind } from './rationalise';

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
