import { describe, expect, it } from 'bun:test';
import {
  INSERT_IDS,
  INSERT_OUT_FRAMES,
  counterValueAt,
  drawInserts,
  getInsertDef,
  renderInsertCatalogText,
} from '../lib/shortkit/library/inserts/index';
import { normalizeSpec } from '../lib/shortkit/spec/normalize';
import { compileSpec } from '../lib/shortkit/spec/compile';
import { parseSpec } from '../lib/shortkit/spec/schema';

function makeFakeCtx() {
  const ops = [];
  let shadowBlurSet = false;
  let getImageDataCalled = false;
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    get shadowBlur() {
      return 0;
    },
    set shadowBlur(_v) {
      shadowBlurSet = true;
    },
    getImageData() {
      getImageDataCalled = true;
      return { data: new Uint8ClampedArray(4) };
    },
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    translate(x, y) { ops.push(['translate', x, y]); },
    scale(x, y) { ops.push(['scale', x, y]); },
    rotate(a) { ops.push(['rotate', a]); },
    beginPath() { ops.push(['beginPath']); },
    closePath() { ops.push(['closePath']); },
    moveTo(x, y) { ops.push(['moveTo', x, y]); },
    lineTo(x, y) { ops.push(['lineTo', x, y]); },
    quadraticCurveTo() { ops.push(['quad']); },
    arc(x, y, r) { ops.push(['arc', x, y, r]); },
    roundRect(x, y, w, h) { ops.push(['roundRect', x, y, w, h]); },
    fill() { ops.push(['fill']); },
    stroke() { ops.push(['stroke']); },
    fillText(t, x, y) { ops.push(['fillText', t, x, y]); },
    strokeText(t, x, y) { ops.push(['strokeText', t, x, y]); },
    measureText(t) {
      const m = /(\d+)px/.exec(ctx.font);
      const sz = m ? Number(m[1]) : 16;
      return { width: String(t).length * sz * 0.56 };
    },
  };
  return {
    ctx,
    ops,
    didShadowBlur: () => shadowBlurSet,
    didGetImageData: () => getImageDataCalled,
    reset() {
      ops.length = 0;
    },
  };
}

const VIEW = {
  width: 360,
  height: 640,
  cam: { pos: [0, 1.5, 4], target: [0, 1.0, 0], fov: 46, roll: 0 },
  tier: 'mid',
  language: 'en',
};

const SAMPLE_EN = 'Twenty eight character line!';
const SAMPLE_BN = 'এটি একটি বাংলা ব্যাখ্যার লেখা';

function makeEvent(id, text) {
  return {
    id,
    f0: 10,
    f1: 50,
    text,
    lines: ['Line one short', 'Line two short', 'Line three short'],
    nodes: ['Start', 'Heat', 'Boom'],
    value: { from: 0, to: 100, prefix: '$', suffix: '' },
    anchor: [0, 1.0, 0],
    seed: 42,
  };
}

describe('explainer inserts library (Part C)', () => {
  it('defines all 8 inserts and keeps catalog text <= 500 chars', () => {
    expect(INSERT_IDS.length).toBe(8);
    for (const id of INSERT_IDS) {
      expect(getInsertDef(id).id).toBe(id);
    }
    const cat = renderInsertCatalogText();
    expect(cat.length).toBeGreaterThan(20);
    expect(cat.length).toBeLessThanOrEqual(500);
  });

  it('draws every insert kind in EN and BN without shadowBlur/getImageData and skips outside range', () => {
    for (const id of INSERT_IDS) {
      for (const sample of [SAMPLE_EN, SAMPLE_BN]) {
        const fake = makeFakeCtx();
        const ev = makeEvent(id, sample);

        // Before f0: draws nothing
        drawInserts(fake.ctx, [ev], ev.f0 - 1, VIEW);
        expect(fake.ops.length).toBe(0);

        // During [f0, f1 + out]: draws cleanly
        for (const F of [ev.f0, 30, ev.f1, ev.f1 + INSERT_OUT_FRAMES]) {
          fake.reset();
          drawInserts(fake.ctx, [ev], F, VIEW);
          expect(fake.ops.length).toBeGreaterThan(0);
          expect(fake.didShadowBlur()).toBe(false);
          expect(fake.didGetImageData()).toBe(false);
          // Check un-transformed roundRect stays within horizontal bounds (allow tiny padding for centered cards)
          for (const op of fake.ops) {
            if (op[0] === 'roundRect' && op[1] >= 0) {
              expect(op[1]).toBeGreaterThanOrEqual(-8);
              expect(op[1] + op[3]).toBeLessThanOrEqual(VIEW.width + 8);
            }
          }
        }

        // After f1 + out: draws nothing
        fake.reset();
        drawInserts(fake.ctx, [ev], ev.f1 + INSERT_OUT_FRAMES + 1, VIEW);
        expect(fake.ops.length).toBe(0);
      }
    }
  });

  it('computes counterValueAt monotonically from start to target', () => {
    const ev = makeEvent('counter', 'Cash');
    expect(counterValueAt(ev, ev.f0)).toBe(0);
    expect(counterValueAt(ev, ev.f1)).toBe(100);
    let prev = -Infinity;
    for (let f = ev.f0; f <= ev.f1; f++) {
      const v = counterValueAt(ev, f);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-6);
      prev = v;
    }
  });

  it('normalizes invalid/overlong inserts and compiles valid inserts onto DemoStory', () => {
    const raw = {
      version: 1,
      title: 'Insert Demo',
      language: 'en',
      setId: 'pirate-deck',
      hour: 'afternoon',
      seconds: 12,
      cast: [{ id: 'a', castId: 'captain', start: 'captain' }],
      shots: [
        {
          seconds: 3,
          framing: 'wide',
          focus: 'group',
          move: 'push',
          acts: [],
          insert: [{ id: 'counter', value: { from: 0, to: 500, prefix: '$' }, text: 'A'.repeat(40) }],
        },
        {
          seconds: 3,
          framing: 'medium',
          focus: 'a',
          move: 'drift',
          acts: [],
          insert: [{ id: 'label' }], // missing text + on -> dropped
        },
        {
          seconds: 3,
          framing: 'close',
          focus: 'a',
          move: 'arcL',
          acts: [],
          insert: [{ id: 'stamp', text: 'BOOM' }],
        },
        {
          seconds: 3,
          framing: 'wide',
          focus: 'group',
          move: 'pull',
          acts: [],
          insert: [{ id: 'board', text: 'Rule', lines: ['One', 'Two', 'Three', 'Four'] }],
        },
      ],
    };

    const parsed = parseSpec(raw);
    expect(parsed.ok).toBe(true);
    const { spec, fixed } = normalizeSpec(parsed.spec);
    const codes = new Set(fixed.map((f) => f.code));
    expect(codes.has('INSERT_TRIMMED')).toBe(true);
    expect(codes.has('INSERT_DROPPED_INVALID')).toBe(true);
    expect(spec.shots[0].insert[0].text.length).toBe(32);
    expect(spec.shots[1].insert).toBeUndefined();
    expect(spec.shots[3].insert[0].lines.length).toBe(3);

    const { story } = compileSpec(spec);
    expect(story.inserts?.length).toBe(3);
  });
});
