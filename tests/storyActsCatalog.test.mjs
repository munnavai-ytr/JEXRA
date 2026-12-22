import { describe, expect, test } from 'bun:test';
import { getCatalog, renderCatalogText } from '../lib/shortkit/spec/catalog';
import { ACT, WALK_STYLE } from '../lib/shortkit/spec/schema';
import { listStoryActClips } from '../lib/shortkit/library/animations/registry';

const CLASSIC_AND_PROP_FIXED = new Set([
  'walk',
  'point',
  'look',
  'turn',
  'wave',
  'nod',
  'shakeHead',
  'carry',
  'drop',
]);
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
    const expectedActClips = storyClips
      .filter((c) => !(c.category === 'locomotion' && !c.needsProp))
      .map((c) => c.id)
      .sort();
    const actualClipActs = ACT.filter((id) => !CLASSIC_AND_PROP_FIXED.has(id)).sort();
    expect(actualClipActs).toEqual(expectedActClips);

    const expectedWalkStyles = storyClips
      .filter((c) => c.category === 'locomotion' && !c.needsProp)
      .map((c) => c.id)
      .sort();
    expect([...WALK_STYLE].sort()).toEqual(expectedWalkStyles);
  });

  test('renderCatalogText includes all 44 acts, unlocked prop clips, PROPS, INSERTS, and concise guidance', () => {
    const catalog = getCatalog();
    expect(catalog.enums.act.length).toBe(44);
    expect(catalog.enums.walkStyle).toEqual(['run', 'sneak', 'crawl']);

    const txt = renderCatalogText(catalog);
    const actsLine = txt.split('\n').find((l) => l.startsWith('ENUMS:')) ?? '';
    for (const actId of ACT) {
      expect(actsLine).toContain(actId);
    }
    for (const propId of PROP_CLIPS) {
      expect(actsLine).toContain(propId);
    }
    expect(txt).toContain('walk can take "style": run|sneak|crawl.');

    const extraStart = txt.indexOf('ACTS EXPRESSIVE:');
    expect(extraStart).toBeGreaterThan(-1);
    const camStart = txt.indexOf('\nCAMERA NOTES:', extraStart);
    const extraGuidance = camStart > -1 ? txt.slice(extraStart, camStart) : txt.slice(extraStart);
    expect(extraGuidance.length).toBeLessThan(950);

    const propsLine = txt.split('\n').find((l) => l.startsWith('PROPS:')) ?? '';
    const insertsLine = txt.split('\n').find((l) => l.startsWith('INSERTS:')) ?? '';
    const propRulesLine = txt.split('\n').find((l) => l.startsWith('PROP RULES:')) ?? '';
    expect(propsLine.slice('PROPS: '.length).length).toBeLessThanOrEqual(700);
    expect(insertsLine.slice('INSERTS: '.length).length).toBeLessThanOrEqual(500);
    expect(propRulesLine.length).toBeLessThanOrEqual(300);
  });
});
