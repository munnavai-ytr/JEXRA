import { describe, expect, test } from 'bun:test';
import { getCatalog, renderCatalogText } from '../lib/shortkit/spec/catalog';
import { ACT, WALK_STYLE } from '../lib/shortkit/spec/schema';
import { listStoryActClips } from '../lib/shortkit/library/animations/registry';

const CLASSIC_8 = new Set(['walk', 'point', 'look', 'turn', 'wave', 'nod', 'shakeHead', 'carry']);
const PROP_CLIPS = [
  'pickUp',
  'holdUp',
  'throw',
  'hitDown',
  'pour',
  'lookThrough',
  'usePhone',
  'climbLadder',
];

describe('storyActsCatalog', () => {
  test('ACT and WALK_STYLE stay exactly in sync with registry storyReady clips (no drift)', () => {
    const storyClips = listStoryActClips();
    const expectedStationary = storyClips
      .filter((c) => c.category !== 'locomotion')
      .map((c) => c.id)
      .sort();
    const actualStationary = ACT.filter((id) => !CLASSIC_8.has(id)).sort();
    expect(actualStationary).toEqual(expectedStationary);

    const expectedWalkStyles = storyClips
      .filter((c) => c.category === 'locomotion')
      .map((c) => c.id)
      .sort();
    expect([...WALK_STYLE].sort()).toEqual(expectedWalkStyles);
  });

  test('renderCatalogText includes all 35 acts, excludes prop clips, and keeps extra guidance < 900 chars', () => {
    const catalog = getCatalog();
    expect(catalog.enums.act.length).toBe(35);
    expect(catalog.enums.walkStyle).toEqual(['run', 'sneak', 'crawl']);

    const txt = renderCatalogText(catalog);
    const actsLine = txt.split('\n').find((l) => l.startsWith('ENUMS:')) ?? '';
    for (const actId of ACT) {
      expect(actsLine).toContain(actId);
    }
    for (const propId of PROP_CLIPS) {
      expect(txt).not.toContain(propId);
    }
    expect(txt).toContain('walk can take "style": run|sneak|crawl.');

    const extraStart = txt.indexOf('ACTS EXPRESSIVE:');
    expect(extraStart).toBeGreaterThan(-1);
    const camStart = txt.indexOf('\nCAMERA NOTES:', extraStart);
    const extraGuidance = camStart > -1 ? txt.slice(extraStart, camStart) : txt.slice(extraStart);
    expect(extraGuidance.length).toBeLessThan(900);
  });
});
