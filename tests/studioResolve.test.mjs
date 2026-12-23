import { describe, expect, test } from 'bun:test';
import {
  PLACE_KEYWORD_TAGS,
  PLACE_MODE_THRESHOLDS,
  STUDIO_WORLD_EXAMPLES,
  decidePlaceMode,
  matchTemplates,
  recipeToWorld,
  resolvePlace,
} from '../lib/shortkit/studio/index.ts';

function makeLibrary(worlds = []) {
  return {
    async listWorlds() {
      return [...worlds];
    },
    async saveWorld() {},
    async listProps() {
      return [];
    },
    async saveProp() {},
    async listPalettes() {
      return [];
    },
    async savePalette() {},
  };
}

describe('studioResolve', () => {
  test('keyword map covers >= 120 English and >= 40 Bangla/Banglish entries', () => {
    const keys = Object.keys(PLACE_KEYWORD_TAGS);
    expect(keys.length).toBeGreaterThanOrEqual(160);
    const banglaOrBanglish = keys.filter((k) =>
      /[^\x00-\x7F]/.test(k) ||
      ['bari','ghor','basha','ranna','rannaghor','shobar','boshbar','khamar','gram','graam','hat','haat','dokan','mudi','rasta','sorok','goli','sohor','shohor','bon','jongol','pahar','math','maath','nodi','somudro','saikat','pukur','bagan','chhad','chad','iskul','pathshala','afis','ghat','nouka','bandar','rel','raat','ratri','rat','din','shokal','sokal','bikal','sondha','bheetor','baire'].includes(k)
    );
    expect(banglaOrBanglish.length).toBeGreaterThanOrEqual(40);
  });

  test('matchTemplates finds relevant templates for English, Banglish, and Bangla queries', () => {
    const kitchen = matchTemplates('bright indoor home kitchen cooking', { indoor: true, hour: 'afternoon' });
    expect(kitchen[0].id).toBe('home_kitchen');

    const beach = matchTemplates('somudro beach sand palm morning', { hour: 'dawn' });
    expect(beach[0].id).toBe('beach_cove');

    const bazaar = matchTemplates('বাজার দোকান outdoor market', { hour: 'afternoon' });
    expect(['market_square', 'main_street', 'shop_inside']).toContain(bazaar[0].id);

    const school = matchTemplates('স্কুল classroom chalkboard', { indoor: true });
    expect(school[0].id).toBe('classroom');
  });

  test('decidePlaceMode respects exported thresholds', () => {
    expect(decidePlaceMode(PLACE_MODE_THRESHOLDS.library)).toBe('library');
    expect(decidePlaceMode(0.85)).toBe('library');
    expect(decidePlaceMode(PLACE_MODE_THRESHOLDS.customise)).toBe('customise');
    expect(decidePlaceMode(0.55)).toBe('customise');
    expect(decidePlaceMode(0.2)).toBe('compose');
  });

  test('resolvePlace reuses saved library world by placeKey with 0 LLM calls', async () => {
    const built = recipeToWorld(STUDIO_WORLD_EXAMPLES[2].recipe, { placeKey: 'pier_cached' });
    let calls = 0;
    const llm = {
      async complete() {
        calls += 1;
        return '{}';
      },
    };
    const res = await resolvePlace(
      { description: 'foggy pier at dawn', placeKey: 'pier_cached' },
      { llm, library: makeLibrary([built.world]) }
    );
    expect(res.reusedFromLibrary).toBe(true);
    expect(res.mode).toBe('library');
    expect(calls).toBe(0);
  });
});
