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
    expect(cardRule).toMatch(/background:\s*#fff;/);
    expect(cardRule).toMatch(/opacity:\s*1;/);
  });

  it('right-aligns measure values in tabular nums with at least 24px from the label', () => {
    expect(css).toMatch(/dl\[data-testid='measure'\]\s*\{[^}]*column-gap:\s*24px;/s);
    expect(css).toMatch(/dl\[data-testid='measure'\] dd\s*\{[^}]*text-align:\s*right;[^}]*font-variant-numeric:\s*tabular-nums;/s);
  });
});
