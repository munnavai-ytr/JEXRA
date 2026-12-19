import test from 'node:test';
import assert from 'node:assert/strict';

import { SETS } from '../lib/shortkit/engine/sets/registry.ts';
import { compileSpec } from '../lib/shortkit/spec/compile.ts';
import { buildActorPositionLookup, buildCameraTrack } from '../lib/shortkit/spec/director.ts';
import { MIN_ACTOR_SEP_M, resolveActorLayout } from '../lib/shortkit/spec/layout.ts';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function distXZ(a, b) {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function spansFor(spec) {
  const totalFrames = Math.round(spec.seconds * 30);
  const out = [];
  let cum = 0;
  let prev = 0;
  for (let i = 0; i < spec.shots.length; i++) {
    cum += spec.shots[i].seconds;
    const f0 = prev;
    const f1 = i === spec.shots.length - 1 ? totalFrames : Math.min(totalFrames, Math.round(cum * 30));
    out.push({ index: i, f0, f1: Math.max(f0 + 1, f1) });
    prev = f1;
  }
  return out;
}

test('two actors starting on the same anchor stay >= 0.9 m apart at frame 0 and all frames', () => {
  const spec = clone(SAMPLE_SPECS[1]); // town-street
  spec.cast = [
    { id: 'det', castId: 'detective', start: 'center' },
    { id: 'merch', castId: 'merchant', start: 'center' },
  ];
  spec.shots = spec.shots.map((sh) => ({
    ...sh,
    focus: sh.focus === 'kid' ? 'det' : sh.focus,
    acts: sh.acts.filter((a) => a.actor !== 'kid' && a.to !== 'kid' && a.do !== 'walk'),
    line: sh.line && sh.line.actor === 'kid' ? { actor: 'det', text: sh.line.text, at: sh.line.at } : sh.line,
  }));

  const layout = resolveActorLayout(spec, spansFor(spec));
  assert.ok(layout.issues.some((i) => i.code === 'ACTORS_SPREAD' && i.severity === 'fixed'));

  const totalFrames = Math.round(spec.seconds * 30);
  for (let f = 0; f < totalFrames; f++) {
    const d = distXZ(layout.posAt('det', f), layout.posAt('merch', f));
    assert.ok(d >= 0.9, `Expected >= 0.9 m at frame ${f}, got ${d.toFixed(3)}`);
  }
});

test('two actors walking to the same anchor on all 3 sets stay >= 0.9 m apart after arrival without WALK_TOO_FAST', () => {
  const cases = [
    { setId: 'town-street', hour: 'afternoon', aStart: 'alleyStart', bStart: 'crosswalk', dest: 'center', castA: 'detective', castB: 'merchant' },
    { setId: 'pirate-deck', hour: 'afternoon', aStart: 'captain', bStart: 'deckhandFrom', dest: 'deckhandTo', castA: 'captain', castB: 'deckhand' },
    { setId: 'canyon-railway', hour: 'dawn', aStart: 'platform', bStart: 'tracksRight', dest: 'tracksCenter', castA: 'mechanic', castB: 'elder' },
  ];

  for (const tc of cases) {
    assert.ok(SETS[tc.setId].anchors[tc.dest], `Missing anchor ${tc.dest} on ${tc.setId}`);
    const spec = {
      version: 1,
      title: `Same Dest ${tc.setId}`,
      language: 'en',
      setId: tc.setId,
      hour: tc.hour,
      seconds: 12,
      cast: [
        { id: 'a', castId: tc.castA, start: tc.aStart },
        { id: 'b', castId: tc.castB, start: tc.bStart },
      ],
      shots: [
        { seconds: 4.0, framing: 'wide', focus: 'group', side: 'left', height: 'eye', move: 'arcR', transition: 'cut', acts: [{ actor: 'a', do: 'walk', to: tc.dest, at: 0, span: 0.95 }], line: { actor: 'a', text: 'Coming over!', at: 0.08 } },
        { seconds: 4.0, framing: 'medium', focus: 'b', side: 'right', height: 'eye', move: 'push', transition: 'cut', acts: [{ actor: 'b', do: 'walk', to: tc.dest, at: 0, span: 0.95 }], line: { actor: 'b', text: 'Me too!', at: 0.08 } },
        { seconds: 4.0, framing: 'close', focus: 'group', side: 'center', height: 'eye', move: 'pull', transition: 'cut', acts: [{ actor: 'a', do: 'wave', side: 'R', at: 0.1, span: 0.7 }], line: { actor: 'a', text: 'Good spot!', at: 0.08 } },
      ],
    };

    const { story, report } = compileSpec(spec);
    assert.ok(
      report.fixed.some((i) => i.code === 'ACTORS_SEPARATED'),
      `${tc.setId}: expected ACTORS_SEPARATED`
    );
    assert.equal(
      report.warnings.some((i) => i.code === 'WALK_TOO_FAST'),
      false,
      `${tc.setId}: WALK_TOO_FAST must not be raised`
    );

    const layout = resolveActorLayout(spec, spansFor(spec));
    for (let f = 240; f < story.frames; f++) {
      const d = distXZ(layout.posAt('a', f), layout.posAt('b', f));
      assert.ok(d >= 0.9, `${tc.setId}: frame ${f} sep ${d.toFixed(3)} < 0.9 m`);
    }
  }
});

test('three actors starting on one anchor keep pairwise distance >= 0.9 m', () => {
  const spec = clone(SAMPLE_SPECS[1]); // town-street
  spec.cast = [
    { id: 'det', castId: 'detective', start: 'center' },
    { id: 'merch', castId: 'merchant', start: 'center' },
    { id: 'kid', castId: 'child', start: 'center' },
  ];
  spec.shots = spec.shots.map((sh) => ({
    ...sh,
    acts: sh.acts.filter((a) => a.do !== 'walk'),
  }));

  const layout = resolveActorLayout(spec, spansFor(spec));
  const ids = ['det', 'merch', 'kid'];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const d = distXZ(layout.posAt(ids[i], 0), layout.posAt(ids[j], 0));
      assert.ok(
        d >= Math.min(0.9, MIN_ACTOR_SEP_M - 0.05),
        `Pair (${ids[i]}, ${ids[j]}) sep ${d.toFixed(3)} < 0.9 m`
      );
    }
  }
});

test('crossing actor walk paths emit ACTORS_PASS_THROUGH warning', () => {
  const spec = {
    version: 1,
    title: 'Cross Paths',
    language: 'en',
    setId: 'town-street',
    hour: 'afternoon',
    seconds: 12,
    cast: [
      { id: 'a', castId: 'detective', start: 'alleyStart' },
      { id: 'b', castId: 'merchant', start: 'crosswalk' },
    ],
    shots: [
      {
        seconds: 4.0,
        framing: 'wide',
        focus: 'group',
        side: 'left',
        height: 'eye',
        move: 'arcR',
        transition: 'cut',
        acts: [
          { actor: 'a', do: 'walk', to: 'center', at: 0, span: 0.9 },
          { actor: 'b', do: 'walk', to: 'shopLeft', at: 0, span: 0.95 },
        ],
        line: { actor: 'a', text: 'Coming through!', at: 0.08 },
      },
      {
        seconds: 4.0,
        framing: 'medium',
        focus: 'a',
        side: 'right',
        height: 'eye',
        move: 'push',
        transition: 'cut',
        acts: [{ actor: 'a', do: 'wave', side: 'R', at: 0.1, span: 0.7 }],
        line: { actor: 'a', text: 'Excuse me!', at: 0.08 },
      },
      {
        seconds: 4.0,
        framing: 'close',
        focus: 'b',
        side: 'left',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [{ actor: 'b', do: 'nod', at: 0.1, span: 0.7 }],
        line: { actor: 'b', text: 'No worries!', at: 0.08 },
      },
    ],
  };

  // Use opposite-crossing anchors so paths definitely intersect within 0.6 m
  spec.shots[0].acts = [
    { actor: 'a', do: 'walk', to: 'bench', at: 0, span: 0.95 },
    { actor: 'b', do: 'walk', to: 'shopLeft', at: 0, span: 0.95 },
  ];

  const layout = resolveActorLayout(spec, spansFor(spec));
  assert.ok(
    layout.issues.some((i) => i.code === 'ACTORS_PASS_THROUGH' && i.severity === 'warning'),
    'Expected ACTORS_PASS_THROUGH warning'
  );
});

test('director actor-focused shot uses exact same position as ActorLayout', () => {
  const spec = clone(SAMPLE_SPECS[1]); // town-street where kid gets shifted at center
  const spans = spansFor(spec);
  const layout = resolveActorLayout(spec, spans);
  const lookup = buildActorPositionLookup(spec, spans, layout);
  const directed = buildCameraTrack(spec, spans, layout);

  // Shot 3 focuses 'kid' at mid-shot after kid walks to 'center' (shifted away from 'det')
  const sp = spans[3];
  const midF = (sp.f0 + sp.f1) * 0.5;
  const kidLayoutPos = layout.posAt('kid', midF);
  const kidLookupPos = lookup('kid', midF);
  assert.deepEqual(kidLookupPos, kidLayoutPos);

  const cut = directed.track.moves.find((m) => m.type === 'cut' && m.f0 === sp.f0);
  assert.ok(cut, 'Expected cut move at shot 3');
  assert.ok(
    Math.abs(cut.cam.target[0] - kidLayoutPos[0]) < 0.002 &&
      Math.abs(cut.cam.target[2] - kidLayoutPos[2]) < 0.002,
    `Director target ${cut.cam.target} should match layout pos ${kidLayoutPos}`
  );
});
