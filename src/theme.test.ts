import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blendOver, contrastRatio, WCAG_AA_TEXT } from './lib/contrast';
import { MASS_COLOURS, MASS_STYLE, PARCEL_COLOURS, PARCEL_STYLE, SKETCH_COLOURS, SKETCH_STYLE } from './theme';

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
  it.each([
    ['labelText', SKETCH_COLOURS.labelText],
    ['liveLabelText', SKETCH_COLOURS.liveLabelText],
    ['snapMarkText', SKETCH_COLOURS.snapMarkText],
  ])('%s against the white halo', (_name, colour) => {
    expect(contrastRatio(colour, SKETCH_COLOURS.labelHalo)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
  });

  it('the halo is white and at least 2px wide', () => {
    expect(SKETCH_COLOURS.labelHalo.toLowerCase()).toBe('#ffffff');
    expect(SKETCH_STYLE.labelHaloWidth).toBeGreaterThanOrEqual(2);
  });

  it('the old live orange would have failed, so it is not used for text', () => {
    expect(contrastRatio('#e67700', WHITE)).toBeLessThan(WCAG_AA_TEXT);
    expect(SKETCH_COLOURS.liveLabelText).not.toBe(SKETCH_COLOURS.live);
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
      for (const text of [SKETCH_COLOURS.labelText, SKETCH_COLOURS.liveLabelText, SKETCH_COLOURS.snapMarkText]) {
        expect(contrastRatio(text, bg)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
      }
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

  it('sketch line, live line and guide stand out against the selected tint over white', () => {
    const ground = blendOver(PARCEL_COLOURS.selectedFill, WHITE, PARCEL_STYLE.selectedOpacity);
    for (const c of [SKETCH_COLOURS.line, SKETCH_COLOURS.live, SKETCH_COLOURS.guide]) expect(contrastRatio(c, ground)).toBeGreaterThanOrEqual(3);
  });
});

describe('mass colours', () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  it('are light, neutral (no blue or red cast), and the alternate tone is darker', () => {
    for (const hex of [MASS_COLOURS.toneA, MASS_COLOURS.toneB]) {
      const [r, g, b] = channels(hex);
      expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(0xc0);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(0x1a);
      expect(b).toBeLessThanOrEqual(r);
    }
    expect(contrastRatio(MASS_COLOURS.toneA, WHITE)).toBeLessThan(contrastRatio(MASS_COLOURS.toneB, WHITE));
    expect(contrastRatio(MASS_COLOURS.toneA, MASS_COLOURS.toneB)).toBeGreaterThan(1.1);
  });

  it('read as solid blocks', () => {
    expect(MASS_STYLE.opacity).toBeGreaterThanOrEqual(0.9);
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
