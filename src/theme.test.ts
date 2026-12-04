import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blendOver, contrastRatio, WCAG_AA_TEXT } from './lib/contrast';
import { CLOSE_BUTTON, EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE, MASS_COLOURS, MASS_STYLE, PARCEL_COLOURS, PARCEL_STYLE, SKETCH_COLOURS, SKETCH_STYLE } from './theme';

const WHITE = '#FFFFFF';

describe('contrast helper', () => {
  it('matches known WCAG values', () => {
    expect(contrastRatio('#000000', WHITE)).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, WHITE)).toBeCloseTo(1, 5);
    expect(contrastRatio('#777777', WHITE)).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 5);
  });

  it('blends a tint over a background', () => {
    expect(blendOver('#000000', WHITE, 0.5)).toBe('#808080');
    expect(blendOver('#ff0000', WHITE, 0)).toBe('#ffffff');
    expect(blendOver('#ff0000', WHITE, 1)).toBe('#ff0000');
  });
});

describe('label text contrast (WCAG AA 4.5:1)', () => {
  it('the label ink against the white halo', () => {
    expect(contrastRatio(SKETCH_COLOURS.labelText, SKETCH_COLOURS.labelHalo)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
  });

  it('the snap pill text reads on the pill background', () => {
    expect(contrastRatio(SKETCH_COLOURS.snapPillText, SKETCH_COLOURS.snapPillBackground)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
    expect(SKETCH_COLOURS.snapPillBackground).toBe(SKETCH_COLOURS.guide);
  });

  it('the halo is white and at least 2px wide', () => {
    expect(SKETCH_COLOURS.labelHalo.toLowerCase()).toBe('#ffffff');
    expect(SKETCH_STYLE.labelHaloWidth).toBeGreaterThanOrEqual(2);
  });

  it('the live label uses the same ink as every other edge label now the live stroke is the outline red', () => {
    expect(SKETCH_COLOURS.live).toBe(SKETCH_COLOURS.line);
    expect(SKETCH_COLOURS).not.toHaveProperty('liveLabelText');
  });

  it('text also reads without the halo over white, the tints over white and the mass tones', () => {
    const tints = [
      blendOver(PARCEL_COLOURS.selectedFill, WHITE, PARCEL_STYLE.selectedOpacity),
      blendOver(PARCEL_COLOURS.hoverFill, WHITE, PARCEL_STYLE.hoverOpacity),
      blendOver(SKETCH_COLOURS.fill, blendOver(PARCEL_COLOURS.selectedFill, WHITE, PARCEL_STYLE.selectedOpacity), SKETCH_STYLE.fillOpacity),
      MASS_COLOURS.toneA,
      MASS_COLOURS.toneB,
    ];
    for (const bg of tints) {
      expect(contrastRatio(SKETCH_COLOURS.labelText, bg)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
    }
  });
});

describe('tints', () => {
  it('selected parcel is a light tint with a strong 3px dark outline', () => {
    expect(PARCEL_STYLE.selectedOpacity).toBeGreaterThanOrEqual(0.12);
    expect(PARCEL_STYLE.selectedOpacity).toBeLessThanOrEqual(0.18);
    expect(PARCEL_STYLE.selectedLineWidth).toBe(3);
    expect(contrastRatio(PARCEL_COLOURS.selectedLine, WHITE)).toBeGreaterThanOrEqual(7);
  });

  it('hover is at most 0.2 and not heavier than the selection', () => {
    expect(PARCEL_STYLE.hoverOpacity).toBeLessThanOrEqual(0.2);
    expect(PARCEL_STYLE.hoverOpacity).toBeLessThanOrEqual(PARCEL_STYLE.selectedOpacity);
    expect(PARCEL_STYLE.hoverOpacity).toBeGreaterThan(PARCEL_STYLE.idleOpacity);
    expect(PARCEL_COLOURS.hoverFill).not.toBe(PARCEL_COLOURS.selectedFill);
  });

  it('idle parcels draw nothing, so stacked strata lots cannot compound into a heavy tint', () => {
    expect(PARCEL_STYLE.idleOpacity).toBe(0);
  });

  it('sketch fill is a light tint', () => {
    expect(SKETCH_STYLE.fillOpacity).toBeGreaterThanOrEqual(0.12);
    expect(SKETCH_STYLE.fillOpacity).toBeLessThanOrEqual(0.18);
  });

  it('uses the agreed outline, live and guide tokens', () => {
    expect(SKETCH_COLOURS.line).toBe('#C62828');
    expect(SKETCH_STYLE.lineWidth).toBe(2);
    expect(SKETCH_COLOURS.live).toBe('#C62828');
    expect(SKETCH_STYLE).toMatchObject({ liveWidth: 2, liveDash: [2, 1.5], liveCasingWidth: 4, liveCasingOpacity: 0.9 });
    expect(SKETCH_COLOURS.guide).toBe('#6D28D9');
    expect(SKETCH_STYLE).toMatchObject({ guideWidth: 1.5, guideDash: [3, 2], guideOpacity: 1, guideCasingWidth: 3.5, guideCasingOpacity: 0.8 });
    expect(SKETCH_STYLE.confirmedFillOpacity).toBe(0);
  });

  it('snap pill tokens: white 11px semibold on the guide purple, 2px 6px, fully rounded', () => {
    expect(SKETCH_COLOURS.snapPillText).toBe('#FFFFFF');
    expect(SKETCH_STYLE).toMatchObject({ snapPillTextPx: 11, snapPillWeight: 600, snapPillPadding: '2px 6px', snapPillRadius: '999px' });
  });

  it('sketch line, live line and guide stand out against the selected tint over white', () => {
    const ground = blendOver(PARCEL_COLOURS.selectedFill, WHITE, PARCEL_STYLE.selectedOpacity);
    for (const c of [SKETCH_COLOURS.line, SKETCH_COLOURS.live, SKETCH_COLOURS.guide]) expect(contrastRatio(c, ground)).toBeGreaterThanOrEqual(3);
  });
});

describe('mass colours', () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  it('are the agreed light cool greys, and the alternate tone is darker', () => {
    expect(MASS_COLOURS).toEqual({ toneA: '#D5D9DE', toneB: '#BCC3CB' });
    for (const hex of [MASS_COLOURS.toneA, MASS_COLOURS.toneB]) {
      const [r, g, b] = channels(hex);
      expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(0xb0);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(0x1a);
      expect(b).toBeGreaterThanOrEqual(r);
    }
    expect(contrastRatio(MASS_COLOURS.toneA, WHITE)).toBeLessThan(contrastRatio(MASS_COLOURS.toneB, WHITE));
    expect(contrastRatio(MASS_COLOURS.toneA, MASS_COLOURS.toneB)).toBeGreaterThan(1.1);
  });

  it('read as solid blocks with a vertical gradient', () => {
    expect(MASS_STYLE.opacity).toBe(0.9);
    expect(MASS_STYLE.verticalGradient).toBe(true);
  });
});

describe('Close outline button tokens', () => {
  it('are declared in theme.ts and mirrored by the :root variables in styles.css', () => {
    const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
    expect(CLOSE_BUTTON).toEqual({ enabledBackground: '#1A73E8', enabledText: '#FFFFFF', disabledBackground: '#EEF1F4', disabledText: '#8A939E' });
    const vars: [string, string][] = [
      ['--close-enabled-bg', CLOSE_BUTTON.enabledBackground],
      ['--close-enabled-text', CLOSE_BUTTON.enabledText],
      ['--close-disabled-bg', CLOSE_BUTTON.disabledBackground],
      ['--close-disabled-text', CLOSE_BUTTON.disabledText],
    ];
    for (const [name, value] of vars) expect(css).toContain(`${name}: ${value};`);
  });
});

describe('colour literals live in theme.ts only', () => {
  const dir = join(__dirname, 'map');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.includes('.test.')).map((f) => join(dir, f));

  it('finds the map modules', () => {
    expect(files.length).toBeGreaterThan(4);
  });

  it('no hex or rgb colour literal in src/map/*.ts or useSketch.ts', () => {
    const hits = [...files, join(__dirname, 'useSketch.ts')].flatMap((f) =>
      (readFileSync(f, 'utf8').match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? []).map((m) => `${f}: ${m}`),
    );
    expect(hits).toEqual([]);
  });
});

describe('edge highlight tokens', () => {
  const tones = [EDGE_HIGHLIGHT_COLOURS.hover, EDGE_HIGHLIGHT_COLOURS.selected, EDGE_HIGHLIGHT_COLOURS.clamped];
  const NON_TEXT = 3;

  it('every tone reads against the white casing and both mass tones (WCAG non-text 3:1)', () => {
    for (const c of tones) {
      expect(contrastRatio(c, EDGE_HIGHLIGHT_COLOURS.casing)).toBeGreaterThanOrEqual(NON_TEXT);
      expect(contrastRatio(c, MASS_COLOURS.toneA)).toBeGreaterThanOrEqual(NON_TEXT);
      expect(contrastRatio(c, MASS_COLOURS.toneB)).toBeGreaterThanOrEqual(NON_TEXT);
    }
  });

  it('the three tones are distinct and none reuses the outline or guide colour', () => {
    expect(new Set(tones).size).toBe(3);
    for (const c of tones) {
      expect(c).not.toBe(SKETCH_COLOURS.line);
      expect(c).not.toBe(SKETCH_COLOURS.guide);
    }
  });

  it('is a thin 3px line over a wider white casing', () => {
    expect(EDGE_HIGHLIGHT_COLOURS.casing.toLowerCase()).toBe('#ffffff');
    expect(EDGE_HIGHLIGHT_STYLE.lineWidth).toBe(3);
    expect(EDGE_HIGHLIGHT_STYLE.casingWidth).toBeGreaterThan(EDGE_HIGHLIGHT_STYLE.lineWidth);
    expect(EDGE_HIGHLIGHT_STYLE.casingOpacity).toBe(1);
  });
});
