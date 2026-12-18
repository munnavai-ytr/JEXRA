import test from 'node:test';
import assert from 'node:assert/strict';

import { parseSpec } from '../lib/shortkit/spec/schema.ts';
import { getCatalog, renderCatalogText } from '../lib/shortkit/spec/catalog.ts';
import { normalizeSpec } from '../lib/shortkit/spec/normalize.ts';
import { validateSpec } from '../lib/shortkit/spec/validate.ts';
import { wordsForLine, lineWindowForShot } from '../lib/shortkit/spec/words.ts';
import { buildCameraTrack } from '../lib/shortkit/spec/director.ts';
import { compileSpec } from '../lib/shortkit/spec/compile.ts';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';
import { SpecError } from '../lib/shortkit/spec/issues.ts';
import { getCameraLimits, isPointInCameraBox } from '../lib/shortkit/spec/limits.ts';
import { evalTrack } from '../lib/shortkit/engine/camera/moves.ts';
import { actorPose } from '../lib/shortkit/engine/acting/actions.ts';
import { listDemos, unregisterDemo } from '../lib/shortkit/engine/demos/index.ts';
import {
  SPEC_STORAGE_KEY,
  clearSpec,
  loadGeneratedDemo,
  loadSpec,
  saveSpec,
} from '../lib/shortkit/spec/storage.ts';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeStorageMock() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

test('catalog exposes 3 sets, 7 cast members, and readable prompt catalog text', () => {
  const cat = getCatalog();
  assert.equal(cat.sets.length, 3);
  assert.equal(cat.cast.length, 7);
  const text = renderCatalogText(cat);
  assert.match(text, /pirate-deck/);
  assert.match(text, /town-street/);
  assert.match(text, /canyon-railway/);
  assert.match(text, /captain/);
});

test('parseSpec accepts valid specs and reports structured Zod issues on invalid inputs', () => {
  const valid = parseSpec(SAMPLE_SPECS[0]);
  assert.equal(valid.ok, true);

  const badVersion = parseSpec({ ...clone(SAMPLE_SPECS[0]), version: 2 });
  assert.equal(badVersion.ok, false);
  if (!badVersion.ok) {
    assert.ok(badVersion.issues.some((i) => i.path === 'version'));
  }

  const badCastIdFormat = parseSpec({
    ...clone(SAMPLE_SPECS[0]),
    cast: [{ id: 'Bad-ID!', castId: 'captain', start: 'captain' }],
  });
  assert.equal(badCastIdFormat.ok, false);
  if (!badCastIdFormat.ok) {
    assert.ok(badCastIdFormat.issues.some((i) => i.path === 'cast[0].id'));
  }
});

test('normalizeSpec adjusts <=0.5s duration diff, fills defaults, clamps acts, and stretches fast walks', () => {
  const spec = clone(SAMPLE_SPECS[0]);
  spec.seconds = 20;
  // Total shots = 20.0 -> make last shot 2.2 (sum 19.7, diff +0.3 <= 0.5)
  spec.shots[spec.shots.length - 1].seconds = 2.2;
  // Unclamped act inside shot 1
  spec.shots[1].acts = [{ actor: 'cap', do: 'point', to: 'barrel', at: 0.85, span: 0.6 }];
  // Tight walk span in shot 0 from deckhandFrom (-2.2, 0.45, 0.5) to bow (3.2, 0.62, 0) ~5.42m
  // 2.5s * 0.4 = 1.0s (5.42 m/s), stretched to maxSpan 1.0
  spec.shots[0].acts = [{ actor: 'deck', do: 'walk', to: 'barrel', at: 0, span: 0.5 }];
  spec.shots[0].line = { actor: 'cap', text: '  Hold   the   wheel!  ' };

  const { spec: norm, fixed } = normalizeSpec(spec);
  assert.equal(norm.shots[norm.shots.length - 1].seconds, 2.5);
  assert.ok(fixed.some((f) => f.code === 'SECONDS_ADJUSTED'));
  assert.ok(fixed.some((f) => f.code === 'ACT_CLAMPED'));
  assert.ok(fixed.some((f) => f.code === 'WALK_STRETCHED'));
  assert.equal(norm.shots[1].acts[0].at, 0.85);
  assert.equal(norm.shots[1].acts[0].span, 0.15);
  assert.equal(norm.shots[1].acts[0].side, 'R');
  assert.equal(norm.shots[0].line?.text, 'Hold the wheel!');
  assert.equal(norm.shots[0].line?.at, 0.08);
});

test('validateSpec catches every error code and warning guideline', () => {
  const hasCode = (issues, code, sev) =>
    issues.some((i) => i.code === code && (!sev || i.severity === sev));

  // UNKNOWN_SET
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.setId = 'moon-base';
    assert.equal(hasCode(validateSpec(s), 'UNKNOWN_SET', 'error'), true);
  }

  // HOUR_NOT_IN_SET (town-street only allows afternoon, night)
  {
    const s = clone(SAMPLE_SPECS[1]);
    s.hour = 'dawn';
    assert.equal(hasCode(validateSpec(s), 'HOUR_NOT_IN_SET', 'error'), true);
  }

  // DUPLICATE_ACTOR_ID & UNKNOWN_CAST & UNKNOWN_ANCHOR
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.cast = [
      { id: 'cap', castId: 'ninja', start: 'nonexistent' },
      { id: 'cap', castId: 'deckhand', start: 'deckhandFrom' },
    ];
    const iss = validateSpec(s);
    assert.equal(hasCode(iss, 'DUPLICATE_ACTOR_ID', 'error'), true);
    assert.equal(hasCode(iss, 'UNKNOWN_CAST', 'error'), true);
    assert.equal(hasCode(iss, 'UNKNOWN_ANCHOR', 'error'), true);
  }

  // SHOT_COUNT_FOR_DURATION & SECONDS_MISMATCH
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.seconds = 30; // 8 shots * 2.5 = 20s, and minShots for 30s is floor(30/4)=7 (still ok), try 3 shots for 30s -> invalid
    s.shots = s.shots.slice(0, 3);
    const iss = validateSpec(s);
    assert.equal(hasCode(iss, 'SHOT_COUNT_FOR_DURATION', 'error'), true);
    assert.equal(hasCode(iss, 'SECONDS_MISMATCH', 'error'), true);
  }

  // TOO_MANY_WHIPS
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.shots[1].transition = 'whip';
    s.shots[2].transition = 'whip';
    s.shots[3].transition = 'whip';
    assert.equal(hasCode(validateSpec(s), 'TOO_MANY_WHIPS', 'error'), true);
  }

  // UNKNOWN_ACTOR (act + line)
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.shots[0].acts.push({ actor: 'ghost', do: 'nod' });
    s.shots[1].line = { actor: 'ghost', text: 'Boo!' };
    const iss = validateSpec(s);
    assert.equal(
      iss.filter((i) => i.code === 'UNKNOWN_ACTOR' && i.severity === 'error').length >= 2,
      true
    );
  }

  // ACT_NEEDS_TARGET & ACT_TARGET_INVALID
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.shots[0].acts.push({ actor: 'cap', do: 'point' });
    s.shots[1].acts.push({ actor: 'cap', do: 'walk', to: 'deck' });
    const iss = validateSpec(s);
    assert.equal(hasCode(iss, 'ACT_NEEDS_TARGET', 'error'), true);
    assert.equal(hasCode(iss, 'ACT_TARGET_INVALID', 'error'), true);
  }

  // LOCOMOTION_OVERLAP (intra-shot and cross-shot)
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.shots[0].acts = [
      { actor: 'deck', do: 'walk', to: 'deckhandTo', at: 0, span: 0.7 },
      { actor: 'deck', do: 'walk', to: 'barrel', at: 0.5, span: 0.5 },
    ];
    assert.equal(hasCode(validateSpec(s), 'LOCOMOTION_OVERLAP', 'error'), true);
  }

  // WALK_TOO_FAST
  {
    const s = clone(SAMPLE_SPECS[2]);
    // tracksLeft (-4.0, 0, 1.5) to waterTower (3.5, 0.2, -3.5) ~ 9.0m in 1.5s -> 6 m/s
    s.shots[0].seconds = 1.5;
    s.shots[1].seconds = 3.5;
    s.shots[0].acts = [{ actor: 'mech', do: 'walk', to: 'waterTower', at: 0, span: 0.5 }];
    assert.equal(hasCode(validateSpec(s), 'WALK_TOO_FAST', 'error'), true);
  }

  // LINE_TOO_LONG
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.shots[0].line = {
      actor: 'cap',
      text: 'One two three four five six seven eight nine ten eleven twelve!',
      at: 0.1,
    };
    assert.equal(hasCode(validateSpec(s), 'LINE_TOO_LONG', 'error'), true);
  }

  // Warnings: LONG_FIRST_SHOT, SAME_FRAMING_RUN, SPEAKER_NOT_VISIBLE, NO_DIALOGUE, LANGUAGE_MISMATCH, STATIC_ENDING
  {
    const s = clone(SAMPLE_SPECS[0]);
    s.shots[0].seconds = 3.5;
    s.shots[1].seconds = 1.5;
    s.shots[0].framing = 'medium';
    s.shots[1].framing = 'medium';
    s.shots[2].framing = 'medium';
    s.shots[3].framing = 'medium';
    s.shots[1].focus = 'deck'; // speaker is 'cap' at captain, close/medium != wide
    s.shots[1].framing = 'close';
    s.shots[2].framing = 'medium';
    s.shots[3].framing = 'medium';
    s.shots[4].framing = 'medium'; // shots 2,3,4,5 -> 4 medium in a row
    s.shots[5].framing = 'medium';
    s.shots[0].line = { actor: 'cap', text: 'শুরু করা যাক!' }; // Bengali inside 'en'
    s.shots[7].acts = [];
    s.shots[7].line = undefined;
    const iss = validateSpec(s);
    assert.equal(hasCode(iss, 'LONG_FIRST_SHOT', 'warning'), true);
    assert.equal(hasCode(iss, 'SAME_FRAMING_RUN', 'warning'), true);
    assert.equal(hasCode(iss, 'SPEAKER_NOT_VISIBLE', 'warning'), true);
    assert.equal(hasCode(iss, 'LANGUAGE_MISMATCH', 'warning'), true);
    assert.equal(hasCode(iss, 'STATIC_ENDING', 'warning'), true);
  }

  {
    const s = clone(SAMPLE_SPECS[0]);
    for (const sh of s.shots) delete sh.line;
    assert.equal(hasCode(validateSpec(s), 'NO_DIALOGUE', 'warning'), true);
  }
});

test('wordsForLine weights by word length, enforces >=8f/word floor, and returns null when too tight', () => {
  const win = lineWindowForShot(0, 75, 0.08);
  assert.deepEqual(win, { f0: 6, f1: 71 });

  const cues = wordsForLine('a longerword', 10, 70);
  assert.ok(cues && cues.length === 2);
  assert.equal(cues[0].f0, 10);
  assert.equal(cues[cues.length - 1].f1, 70);
  assert.equal(cues[0].f1, cues[1].f0);
  for (const c of cues) {
    assert.ok(c.f1 - c.f0 >= 8, `Expected >=8 frames for "${c.t}", got ${c.f1 - c.f0}`);
  }
  assert.ok(
    cues[1].f1 - cues[1].f0 > cues[0].f1 - cues[0].f0,
    'Longer word should receive more frames'
  );

  // 4 words need >= 32 frames; 20 frames must return null
  assert.equal(wordsForLine('one two three four', 0, 20), null);
});

test('director buildCameraTrack keeps every frame inside set CAMERA_LIMITS and places whip before cut', () => {
  for (const sample of SAMPLE_SPECS) {
    const { story } = compileSpec(sample);
    const box = getCameraLimits(sample.setId);
    for (let f = 0; f < story.frames; f++) {
      const cam = evalTrack(story.track, f);
      assert.equal(
        isPointInCameraBox(cam.pos, box, 0.02),
        true,
        `${sample.title} frame ${f} pos ${cam.pos} outside box`
      );
      const hDist = Math.hypot(cam.pos[0] - cam.target[0], cam.pos[2] - cam.target[2]);
      assert.ok(hDist >= box.minDist - 0.1, `${sample.title} f=${f} hDist=${hDist} < minDist`);
    }

    const whips = story.track.moves.filter((m) => m.type === 'whip');
    const cuts = story.track.moves.filter((m) => m.type === 'cut');
    for (const w of whips) {
      assert.ok(w.f1 - w.f0 >= 3 && w.f1 - w.f0 <= 17);
      assert.ok(
        cuts.some((c) => c.f0 === w.f1 + 1),
        `Expected cut immediately after whip at f1+1 (${w.f1 + 1})`
      );
    }
  }
});

test('compileSpec throws SpecError on invalid specs and spreads shared start anchors', () => {
  const bad = clone(SAMPLE_SPECS[0]);
  bad.setId = 'missing-set';
  assert.throws(() => compileSpec(bad), SpecError);

  const shared = clone(SAMPLE_SPECS[0]);
  shared.cast = [
    { id: 'cap', castId: 'captain', start: 'captain' },
    { id: 'deck', castId: 'deckhand', start: 'captain' },
  ];
  // Remove walk in shot 0 so we don't fail WALK_TOO_FAST from new start
  shared.shots[0].acts = [];
  const { story, report } = compileSpec(shared);
  assert.ok(report.fixed.some((f) => f.code === 'ACTORS_SPREAD'));
  assert.notDeepEqual(story.actors[0].defaultAt, story.actors[1].defaultAt);
});

test('all 3 SAMPLE_SPECS compile cleanly with passing checkTrack and finite pure-F poses', () => {
  assert.equal(SAMPLE_SPECS.length, 3);
  for (const sample of SAMPLE_SPECS) {
    const parsed = parseSpec(sample);
    assert.equal(parsed.ok, true, `${sample.title} schema check failed`);
    const issues = validateSpec(sample);
    assert.equal(issues.length, 0, `${sample.title} issues: ${JSON.stringify(issues)}`);

    const { story, report } = compileSpec(sample);
    assert.equal(report.fixed.length, 0, `${sample.title} unexpected fixed issues`);
    assert.equal(report.warnings.length, 0, `${sample.title} unexpected warnings`);
    assert.equal(
      report.cameraCheck.pass,
      true,
      `${sample.title} cameraCheck failed:\n${report.cameraCheck.lines.join('\n')}`
    );
    assert.equal(story.generated, true);
    assert.equal(story.lang, sample.language);
    assert.equal(story.frames, sample.seconds * 30);

    for (const actor of story.actors) {
      const f0Pose = actorPose(actor, 0, story.camMid);
      const midPose = actorPose(actor, Math.floor(story.frames / 2), story.camMid);
      const endPose = actorPose(actor, story.frames - 1, story.camMid);
      for (const p of [f0Pose, midPose, endPose]) {
        for (const n of [...p.hips, p.turn, ...p.handR, ...p.handL, ...p.footR.p, ...p.footL.p]) {
          assert.equal(Number.isFinite(n), true, `${sample.title}/${actor.id} non-finite pose`);
        }
      }
      assert.deepEqual(actorPose(actor, 120, story.camMid), actorPose(actor, 120, story.camMid));
    }
  }
});

test('spec storage roundtrips, detects corrupt/oversized data, registers generated demo, and clears cleanly', () => {
  const prevWindow = globalThis.window;
  const local = makeStorageMock();
  globalThis.window = { localStorage: local };

  try {
    assert.equal(loadSpec(), null);
    assert.equal(saveSpec(SAMPLE_SPECS[0]), true);

    const loaded = loadSpec();
    assert.equal(loaded?.ok, true);
    if (loaded?.ok) {
      assert.equal(loaded.spec.title, SAMPLE_SPECS[0].title);
    }

    const gen = loadGeneratedDemo();
    assert.equal(gen.error, null);
    assert.ok(gen.story);
    assert.ok(listDemos().some((d) => d.id === gen.story.id && d.generated === true));

    // Oversized spec is rejected cleanly
    const huge = clone(SAMPLE_SPECS[0]);
    huge.note = 'x'.repeat(110 * 1024);
    assert.equal(saveSpec(huge), false);

    // Corrupt JSON handled safely
    local.setItem(SPEC_STORAGE_KEY, '{bad json');
    const badLoad = loadSpec();
    assert.equal(badLoad?.ok, false);

    // Clear removes storage + unregisters generated demo
    clearSpec();
    assert.equal(loadSpec(), null);
    assert.equal(listDemos().some((d) => d.generated === true), false);
  } finally {
    unregisterDemo('spec-missing-compass');
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});
