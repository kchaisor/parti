import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_MAX_PX, PHONE_SHEET_SHARE, viewPadding } from './useParcelMap';

describe('the view of a picked lot', () => {
  it.each([[375, 600], [390, 760], [700, 900], [768, 1024], [1440, 900]])('leaves room for the lot on a %i by %i screen', (clientWidth, clientHeight) => {
    const p = viewPadding({ clientWidth, clientHeight });
    expect(clientWidth - p.left - p.right).toBeGreaterThanOrEqual(250);
    expect(clientHeight - p.top - p.bottom).toBeGreaterThanOrEqual(100);
  });

  it('uses the phone sizes that the styles use', () => {
    const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
    expect(css).toContain(`@media (max-width: ${PHONE_MAX_PX}px)`);
    expect(css).toContain(`max-height: ${PHONE_SHEET_SHARE * 100}%`);
  });
});
