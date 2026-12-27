import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');

describe('overlay cards stay opaque over the map', () => {
  it('does not give the card surface an alpha channel or blend mode', () => {
    expect(css).not.toMatch(/--surface:\s*#[0-9a-fA-F]{8}\b/);
    expect(css).not.toMatch(/mix-blend-mode/);
    const cardRule = css.slice(css.indexOf('.topbar, .panel, .status, .credit'), css.indexOf('.topbar {'));
    expect(cardRule).toMatch(/background:\s*var\(--surface\);/);
    expect([...css.matchAll(/--surface:\s*([^;]+);/g)].map((m) => m[1])).toEqual(['#ffffff', '#1d232a']);
    expect(cardRule).toMatch(/opacity:\s*1;/);
  });

  it('right-aligns measure values in tabular nums with at least 24px from the label', () => {
    expect(css).toMatch(/dl\[data-testid='measure'\]\s*\{[^}]*column-gap:\s*24px;/s);
    expect(css).toMatch(/dl\[data-testid='measure'\] dd\s*\{[^}]*text-align:\s*right;[^}]*font-variant-numeric:\s*tabular-nums;/s);
  });

  it('right-aligns footprint values in tabular nums with at least 24px from the label', () => {
    expect(css).toMatch(/dl\[data-testid='footprint'\]\s*\{[^}]*column-gap:\s*24px;/s);
    expect(css).toMatch(/dl\[data-testid='footprint'\] dd\s*\{[^}]*text-align:\s*right;[^}]*font-variant-numeric:\s*tabular-nums;/s);
  });

  it('lays the mass out as a 3-column row of tabular stats', () => {
    expect(css).toMatch(/dl\[data-testid='mass'\]\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*1fr\);/s);
    expect(css).toMatch(/dl\[data-testid='mass'\] dd\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/s);
  });

  it('keeps the Confirm and other sketch buttons at least 44px tall', () => {
    expect(css).toMatch(/\.panel-actions button[^}]*min-height:\s*44px;/s);
  });

  it('keeps the panel clear of the credit bar by at least 16px', () => {
    // panel top is 124px; reserve 64px for the credit card and 16px clearance
    expect(css).toMatch(/\.panel\s*\{[^}]*max-height:\s*calc\(100% - 204px\);/s);
    expect(css).toMatch(/\.panel-body\s*\{[^}]*overflow-y:\s*auto;/s);
  });

  it('puts Confirm, Redraw and Clear in a sticky footer', () => {
    expect(css).toMatch(
      /\.panel-actions\s*\{[^}]*background:\s*var\(--surface\);[^}]*padding:\s*16px;[^}]*border-top:\s*1px solid\s*var\(--rule\);/s,
    );
  });

  it('makes suggestion number inputs 40–44px tall, right-aligned, without spinners', () => {
    expect(css).toMatch(
      /\.sketch \.suggest input\[type='number'\]\s*\{[^}]*min-height:\s*4[0-4]px;[^}]*text-align:\s*right;[^}]*appearance:\s*textfield;/s,
    );
    expect(css).toMatch(
      /input\[type='number'\]::-webkit-inner-spin-button[^}]*-webkit-appearance:\s*none;[^}]*appearance:\s*none;/s,
    );
  });

  it('keeps the flag toggle and change link at a 44px tap height as text-link buttons', () => {
    expect(css).toMatch(/\.panel button\.link\s*\{[^}]*border:\s*0;[^}]*background:\s*none;[^}]*min-height:\s*44px;/s);
    expect(css).toMatch(/\.flag-head button\.link\s*\{[^}]*margin:/s);
  });

  it('keeps Redraw and Clear in one row of the sticky footer so the suggestions fit without scrolling', () => {
    expect(css).toMatch(/\.panel-actions \.pair\s*\{[^}]*display:\s*flex;/s);
  });

  it('pins a Selected parcel title row at the top of the panel', () => {
    expect(css).toMatch(
      /\.panel-head\s*\{[^}]*background:\s*var\(--surface\);[^}]*border-bottom:\s*1px solid\s*var\(--rule\);/s,
    );
  });

  it('puts an 8px soft shadow on the footer only while the body can still scroll', () => {
    expect(css).toMatch(
      /\.panel-actions\.scroll-more\s*\{[^}]*box-shadow:\s*0 -8px 8px /s,
    );
  });

  it('keeps the outline heading row from adding height (no phantom footer fade when the snap note shows)', () => {
    expect(css).toMatch(/\.sketch \.outline-head\s*\{[^}]*margin:\s*2px 0 0;/s);
    expect(css).toMatch(/\.sketch \.outline-head h3\s*\{[^}]*margin:\s*0;/s);
  });
});
