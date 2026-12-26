import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SiteData } from './lib/site';
import { parcelEdges } from './lib/sketch/streetEdge';
import { at, parcelRect, ringAt } from './lib/sketch/testGeo';
import { SiteView } from './SiteView';

const parcel = parcelRect(0, 0, 15, 40);
const none = { state: 'ok' as const, items: [] };
const data: SiteData = { roads: none, reserves: none, addresses: none, easements: none, contours: none, trees: { state: 'ok', items: [{ at: at(5, 10), canopyRadiusM: 3, heightM: 8, year: '2019' }] } };
const house = ringAt([[2, 2], [13, 2], [13, 20], [2, 20]]);
const show = (over: Partial<SiteData>, zones: string[], buildings = [house]) =>
  renderToString(
    createElement(SiteView, { site: { state: 'done', data: { ...data, ...over } }, parcel, edges: parcelEdges(parcel, []), zones, buildings, notesOpen: true, shown: true, onShown: () => {}, onRetry: () => {} }),
  ).replace(/<!-- -->/g, '');

describe('SiteView', () => {
  it('warns about a permit for a large tree in a residential zone only', () => {
    expect(show({}, ['GRZ1'])).toContain('may need a');
    expect(show({}, ['C1Z'])).toContain('stands on 1 mapped tree.');
    expect(show({}, ['C1Z'])).not.toContain('may need a');
  });

  it('checks every building on the lot, and counts a tree once', () => {
    const shed = ringAt([[2, 30], [8, 30], [8, 36], [2, 36]]);
    expect(show({}, ['C1Z'], [shed])).not.toContain('mapped tree.');
    expect(show({}, ['C1Z'], [shed, house, house])).toContain('The buildings stand on 1 mapped tree.');
    const easements = { state: 'ok' as const, items: [[at(0, 33), at(15, 33)]] };
    expect(show({ easements }, ['C1Z'], [house])).not.toContain('sits over');
    expect(show({ easements }, ['C1Z'], [house, shed])).toContain('A building sits over');
  });

  it('never reads a failed layer as an empty one', () => {
    const html = show({ trees: { state: 'failed', message: 'HTTP 503' }, roads: { state: 'failed', message: 'HTTP 503' } }, ['GRZ1']);
    expect(html).toContain('HTTP 503');
    expect(html).toContain('guessing the street');
    expect(html.match(/Didn(&#x27;|')t load/g)).toHaveLength(2);
    expect(html).toContain('Retry');
  });
});
