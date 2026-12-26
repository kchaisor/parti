export const PARCEL_COLOURS = {
  line: '#5b6b7a',
  hoverFill: '#e8590c',
  selectedFill: '#1c7ed6',
  selectedLine: '#0a3a6b',
};

export const PARCEL_STYLE = {
  selectedOpacity: 0.16,
  hoverOpacity: 0.14,
  idleOpacity: 0,
  selectedLineWidth: 3,
  lineWidth: 1,
};

export const SKETCH_COLOURS = {
  line: '#C62828',
  confirmedLine: '#5B6573',
  casing: '#FFFFFF',
  fill: '#C62828',
  live: '#C62828',
  vertex: '#FFFFFF',
  vertexStroke: '#C62828',
  guide: '#6D28D9',
  labelText: '#1B2430',
  labelHalo: '#FFFFFF',
  snapPillBackground: '#6D28D9',
  snapPillText: '#FFFFFF',
};

export const SKETCH_STYLE = {
  fillOpacity: 0.14,
  confirmedFillOpacity: 0,
  lineWidth: 2,
  casingWidth: 7,
  liveWidth: 2,
  liveCasingWidth: 4,
  liveCasingOpacity: 0.9,
  liveDash: [2, 1.5],
  vertexRadius: 5,
  vertexStrokeWidth: 2.5,
  guideWidth: 1.5,
  guideOpacity: 1,
  guideDash: [3, 2],
  guideCasingWidth: 3.5,
  guideCasingOpacity: 0.8,
  labelHaloWidth: 2,
  flippedLabelHaloWidth: 1.5,
  labelHaloBlur: 0.5,
  snapPillPadding: '2px 6px',
  snapPillRadius: '999px',
  snapPillTextPx: 11,
  snapPillWeight: 600,
  snapPillOffsetPx: { x: 10, y: -8 },
};

export const MASS_COLOURS = {
  toneA: '#D5D9DE',
  toneB: '#BCC3CB',
};

export const ROOF_COLOUR = '#E4E6E3';

/** The block picked for a height change, one tint per storey tone. */
export const MASS_SELECTED_COLOURS = { toneA: '#A9CBF2', toneB: '#8DB8EA' };

/** Homes by size, two tints each so neighbours and storeys read apart. */
export const HOME_COLOURS = {
  studio: ['#E8B49C', '#DDA389'],
  one: ['#F1D88F', '#E7CA78'],
  two: ['#AFD3A4', '#9CC591'],
  three: ['#94C6CB', '#80B5BB'],
} as const;
export const PREMISES_COLOURS = {
  shop: ['#BFA0A8', '#B3939C'],
  office: ['#A9B4DC', '#9AA6D2'],
  town2: ['#CDAE86', '#C1A178'],
  town3: ['#B99872', '#AD8C66'],
} as const;
export const PLAN_COLOURS = {
  corridor: ['#FFFDF5', '#F4EFE0'],
  core: ['#5E6A77', '#536070'],
  spare: ['#C9CED4', '#BCC2C9'],
  line: '#36414D',
  coreLine: '#FFFFFF',
  selected: '#1A73E8',
  text: '#1B2430',
  halo: '#FFFFFF',
} as const;

export const MASS_STYLE = {
  opacity: 0.9,
  verticalGradient: true,
  planPitchDeg: 1,
  planFillOpacity: 1,
};

export const EDGE_HIGHLIGHT_COLOURS = {
  hover: '#1A73E8',
  selected: '#1A73E8',
  clamped: '#B3261E',
  casing: '#FFFFFF',
  handleFill: '#FFFFFF',
  handleBorder: '#1A73E8',
  vertexHandleFill: '#FFFFFF',
  vertexHandleBorder: '#1A73E8',
  deltaPillBackground: '#1A73E8',
  boundaryPillBackground: '#B3261E',
  pillText: '#FFFFFF',
  hingePivotFill: '#1A73E8',
  hingeArcStroke: '#1A73E8',
};

export const AT_BOUNDARY_OFFSET_PX = 12;

export const EDGE_HIGHLIGHT_STYLE = {
  hoverWidth: 3,
  hoverOpacity: 0.5,
  selectedWidth: 4,
  clampedWidth: 4,
  lineOpacity: 1,
  casingWidth: 8,
  casingOpacity: 1,
  handleDiameterPx: 10,
  handleBorderPx: 2,
  vertexHandleSizePx: 10,
  vertexHandleBorderPx: 2,
  pillPadding: '2px 6px',
  pillRadius: '999px',
  pillTextPx: 11,
  pillWeight: 600,
  deltaPillOffsetPx: { x: 12, y: -8 },
  atBoundaryOffsetPx: AT_BOUNDARY_OFFSET_PX,
  hingePivotDiameterPx: 8,
  hingeArcWidthPx: 1,
  hingeArcOpacity: 0.5,
  hingeArcDash: '4 3',
  hingeArcMinRadiusPx: 24,
  vertexHandleDimOpacity: 0.6,
};

export const CLOSE_BUTTON = {
  enabledBackground: '#1A73E8',
  enabledText: '#FFFFFF',
  disabledBackground: '#EEF1F4',
  disabledText: '#8A939E',
};

export const SITE_COLOURS = { tree: '#2F7D4F', easement: '#B45309', contour: '#7A5C3E', halo: '#FFFFFF' };
export const SITE_STYLE = {
  treeOpacity: 0.12,
  largeTreeOpacity: 0.3,
  trunkRadius: 2.5,
  easementWidth: 2,
  easementDash: [3, 2],
  contourWidth: 1.25,
};

export const SHADOW_COLOURS = {
  shadow: '#1B2430',
  lot: '#1A73E8',
};

export const SHADOW_STYLE = {
  opacity: 0.38,
  lotLineWidth: 3,
};
