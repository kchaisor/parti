// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { BOX_COLOURS, BOX_STYLE } from '../theme';
import { hideUpright, showUpright, UPRIGHT_HEIGHT_TESTID, UPRIGHT_STROKE_TESTID } from './boxOverlay';

const fakeMap = () => {
  const container = document.createElement('div');
  return { container, getCanvasContainer: () => container };
};
const stroke = [{ x: 100, y: 300 }, { x: 102, y: 250 }, { x: 104, y: 200 }];
const svgOf = (m: ReturnType<typeof fakeMap>) => m.container.querySelector(`[data-testid="${UPRIGHT_STROKE_TESTID}"]`) as SVGSVGElement | null;
const pillOf = (m: ReturnType<typeof fakeMap>) => m.container.querySelector(`[data-testid="${UPRIGHT_HEIGHT_TESTID}"]`) as HTMLElement | null;

describe('upright stroke overlay', () => {
  it('draws the stroke in screen space as a click-through SVG on the canvas container, in theme colours', () => {
    const map = fakeMap();
    showUpright(map as never, stroke, 12);
    const svg = svgOf(map)!;
    expect(svg.style.pointerEvents).toBe('none');
    const [casing, line] = [...svg.querySelectorAll('polyline')];
    expect(line.getAttribute('points')).toBe('100,300 102,250 104,200');
    expect(casing.getAttribute('points')).toBe(line.getAttribute('points'));
    expect(line.getAttribute('stroke')).toBe(BOX_COLOURS.uprightLine);
    expect(casing.getAttribute('stroke')).toBe(BOX_COLOURS.uprightCasing);
    expect(Number(casing.getAttribute('stroke-width'))).toBeGreaterThan(Number(line.getAttribute('stroke-width')));
  });

  it('shows the live height in the shared pill style next to the top of the stroke', () => {
    const map = fakeMap();
    showUpright(map as never, stroke, 12);
    const pill = pillOf(map)!;
    expect(pill.textContent).toBe('12.0 m · 4 storeys');
    expect(pill.style.pointerEvents).toBe('none');
    expect(pill.style.padding).toBe('2px 6px');
    expect(pill.style.borderRadius).toBe('999px');
    expect(pill.style.fontSize).toBe('11px');
    expect(pill.style.transform).toContain(`translate(${104 + BOX_STYLE.heightPillOffsetPx.x}px, ${200 + BOX_STYLE.heightPillOffsetPx.y}px)`);
    expect(pill.style.transform).toContain('translateY(-100%)');
  });

  it('updates in place on every move rather than stacking elements', () => {
    const map = fakeMap();
    showUpright(map as never, stroke, 12);
    showUpright(map as never, [...stroke, { x: 106, y: 150 }], 15.25);
    expect(map.container.querySelectorAll(`[data-testid="${UPRIGHT_STROKE_TESTID}"]`)).toHaveLength(1);
    expect(map.container.querySelectorAll(`[data-testid="${UPRIGHT_HEIGHT_TESTID}"]`)).toHaveLength(1);
    expect(pillOf(map)!.textContent).toBe('15.5 m · 5 storeys');
  });

  it('hides the pill while the height cannot be read, and the stroke stays', () => {
    const map = fakeMap();
    showUpright(map as never, stroke, null);
    expect(pillOf(map)!.style.display).toBe('none');
    expect(svgOf(map)).not.toBeNull();
  });

  it('removes both on pen-up or cancel, and can be shown again', () => {
    const map = fakeMap();
    showUpright(map as never, stroke, 12);
    hideUpright(map as never);
    expect(map.container.children).toHaveLength(0);
    hideUpright(map as never);
    showUpright(map as never, stroke, 3);
    expect(map.container.children).toHaveLength(2);
  });
});
