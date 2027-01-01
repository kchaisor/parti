/**
 * For every source drawn flat on the ground. MapLibre stops cutting a source into smaller tiles at zoom 18 unless told
 * otherwise, and past that it forgets to redraw changed data on shaped ground. This is deeper than the map can zoom.
 */
export const DRAPED = { type: 'geojson', maxzoom: 22 } as const;
