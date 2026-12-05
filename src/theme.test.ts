import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blendOver, contrastRatio, WCAG_AA_TEXT } from './lib/contrast';
import { CLOSE_BUTTON, EDGE_HIGHLIGHT_COLOURS, EDGE_HIGHLIGHT_STYLE, MASS_COLOURS, MASS_STYLE, NOTICE_COLOURS, NOTICE_STYLE, PARCEL_COLOURS, PARCEL_STYLE, SKETCH_COLOURS, SKETCH_STYLE } from './theme';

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

describe('notice tokens', () => {
  it('are declared in theme.ts and mirrored by the :root variables', () => {
    const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
    expect(NOTICE_COLOURS).toEqual({ text: '#1B2430', background: '#FFF4E5', bar: '#B26A00' });
    expect(NOTICE_STYLE).toEqual({ textPx: 13, barWidthPx: 3, padding: '8px 12px', gapPx: 8 });
    const vars: [string, string][] = [
      ['--notice-text', NOTICE_COLOURS.text],
      ['--notice-bg', NOTICE_COLOURS.background],
      ['--notice-bar', NOTICE_COLOURS.bar],
      ['--notice-text-size', `${NOTICE_STYLE.textPx}px`],
      ['--notice-bar-width', `${NOTICE_STYLE.barWidthPx}px`],
      ['--notice-padding', NOTICE_STYLE.padding],
      ['--notice-gap', `${NOTICE_STYLE.gapPx}px`],
    ];
    for (const [name, value] of vars) expect(css).toContain(`${name}: ${value};`);
  });

  it('the notice text reads on its background', () => {
    expect(contrastRatio(NOTICE_COLOURS.text, NOTICE_COLOURS.background)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
  });
});

describe('disabled buttons share one style', () => {
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));

  it('every :disabled rule sets the disabled tokens and no opacity', () => {
    const disabled = rules.filter((r) => r.selector.includes(':disabled'));
    expect(disabled.length).toBeGreaterThan(0);
    for (const r of disabled) {
      expect(r.body).toContain('background: var(--close-disabled-bg)');
      expect(r.body).toContain('color: var(--close-disabled-text)');
      expect(r.body).not.toContain('opacity');
    }
  });

  it('covers the plain, footer primary and in-panel primary buttons', () => {
    const selectors = rules.filter((r) => r.selector.includes(':disabled')).map((r) => r.selector).join(',');
    for (const s of ['.panel button:disabled', '.panel-actions button.primary:disabled', '.panel .sketch .row button.primary:disabled']) expect(selectors).toContain(s);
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
  const NON_TEXT = 3;
  const E = EDGE_HIGHLIGHT_COLOURS;
  const S = EDGE_HIGHLIGHT_STYLE;

  it('uses the agreed colours', () => {
    expect(E).toMatchObject({ hover: '#1A73E8', selected: '#1A73E8', clamped: '#B3261E', casing: '#FFFFFF', handleFill: '#FFFFFF', handleBorder: '#1A73E8', vertexHandleFill: '#FFFFFF', vertexHandleBorder: '#1A73E8', deltaPillBackground: '#1A73E8', boundaryPillBackground: '#B3261E', pillText: '#FFFFFF' });
    expect(SKETCH_COLOURS.confirmedLine).toBe('#5B6573');
  });

  it('uses the agreed widths, opacity, handle and pill metrics', () => {
    expect(S).toMatchObject({ hoverWidth: 3, hoverOpacity: 0.5, selectedWidth: 4, clampedWidth: 4, casingWidth: 8, handleDiameterPx: 10, handleBorderPx: 2, vertexHandleSizePx: 10, vertexHandleBorderPx: 2, pillPadding: '2px 6px', pillRadius: '999px', pillTextPx: 11, pillWeight: 600 });
    expect(S.casingWidth - S.selectedWidth).toBe(2 * 2);
  });

  it('pins the hinge cue, at-boundary and dim-corner tokens', () => {
    expect(E).toMatchObject({ hingePivotFill: '#1A73E8', hingeArcStroke: '#1A73E8' });
    expect(S).toMatchObject({ atBoundaryOffsetPx: 12, hingePivotDiameterPx: 8, hingeArcWidthPx: 1, hingeArcOpacity: 0.5, vertexHandleDimOpacity: 0.6 });
    expect(S.hingeArcMinRadiusPx).toBeGreaterThan(S.vertexHandleSizePx);
  });

  it('the selected and clamped strokes read against the white casing; clamped also against both mass tones', () => {
    for (const c of [E.selected, E.clamped]) expect(contrastRatio(c, E.casing)).toBeGreaterThanOrEqual(NON_TEXT);
    for (const bg of [MASS_COLOURS.toneA, MASS_COLOURS.toneB]) expect(contrastRatio(E.clamped, bg)).toBeGreaterThanOrEqual(NON_TEXT);
  });

  it('pill text reads on both pill backgrounds', () => {
    for (const bg of [E.deltaPillBackground, E.boundaryPillBackground]) expect(contrastRatio(E.pillText, bg)).toBeGreaterThanOrEqual(WCAG_AA_TEXT);
  });

  it('purple is reserved for the guide and the snap pill: nothing in the highlight family is purple', () => {
    const purple = SKETCH_COLOURS.guide.toLowerCase();
    expect(purple).toBe('#6d28d9');
    expect(SKETCH_COLOURS.snapPillBackground.toLowerCase()).toBe(purple);
    for (const c of Object.values(E)) expect(c.toLowerCase()).not.toBe(purple);
    const owners = [PARCEL_COLOURS, SKETCH_COLOURS, MASS_COLOURS, E, CLOSE_BUTTON].flatMap((o) => Object.entries(o).filter(([, v]) => v.toLowerCase() === purple).map(([k]) => k));
    expect(owners.sort()).toEqual(['guide', 'snapPillBackground']);
  });

  it('hover, selected and clamped are not the outline, confirmed outline or guide colour', () => {
    for (const c of [E.hover, E.selected, E.clamped]) for (const other of [SKETCH_COLOURS.line, SKETCH_COLOURS.confirmedLine, SKETCH_COLOURS.guide]) expect(c).not.toBe(other);
  });

  it('every colour literal in src comes from one place: theme.ts, and the CSS root variables', () => {
    const files = (d: string): string[] => readdirSync(join(__dirname, d), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    const offenders = files('.')
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && !f.endsWith('theme.ts'))
      .filter((f) => /#[0-9a-fA-F]{6}\b|\brgba?\(/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
