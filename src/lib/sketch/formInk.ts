import type { Position } from '../geo';
import { DEFAULT_FLOOR_HEIGHT_M, DEFAULT_STOREYS, defaultSuggestions, type Suggestions } from './mass';
import type { Snap } from './state';

/** Pixels from the centre of the map, so a resize or a turned iPad keeps the strokes in place. */
export interface InkPoint {
  x: number;
  y: number;
}

/** The strokes only make sense from the angle they were drawn at. */
export interface HeldView {
  center: Position;
  zoom: number;
  bearing: number;
  pitch: number;
}

export interface DrawnForm {
  ring: Position[];
  /** Null when only a flat outline has been drawn so far. */
  heightM: number | null;
  snap?: Snap;
}

export interface FormInk {
  strokes: InkPoint[][];
  undone: InkPoint[][];
  view: HeldView;
  /** True until the newest strokes have been read. `form` is then still the previous reading. */
  reading: boolean;
  form: DrawnForm | null;
}

/** Whole storeys that add up to the drawn height, to the nearest 0.1 m a floor. */
export function formSuggestions(heightM: number | null, flatStoreys?: number): Suggestions {
  const base = defaultSuggestions(flatStoreys);
  if (heightM === null) return base;
  const storeys = Math.max(1, Math.round(heightM / DEFAULT_FLOOR_HEIGHT_M));
  return { ...base, drawn: true, storeys, floorHeightM: Math.round((heightM / storeys) * 10) / 10 };
}

export function formStatus({ strokes, reading, form }: FormInk, flatStoreys: number = DEFAULT_STOREYS): string {
  if (strokes.length === 0) return 'Nothing drawn. Draw a line on the lot to start.';
  if (reading) return 'Reading your sketch…';
  if (!form) return "Can't read a building from these lines yet. Keep drawing, or undo the last line.";
  if (form.heightM === null) return `Reads as a flat outline. Draw the upright edges to give it a height, or build it at ${flatStoreys} storeys.`;
  const { storeys, floorHeightM } = formSuggestions(form.heightM);
  return `Reads as ${(storeys * floorHeightM).toFixed(1)} m high, ${storeys} ${storeys === 1 ? 'storey' : 'storeys'}. Build it, or keep drawing.`;
}
