import test from 'node:test';
import assert from 'node:assert/strict';

import { compileSpec } from '../lib/shortkit/spec/compile.ts';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

test('shot 0 focusing an empty anchor is fixed with FOCUS_NO_ACTOR to speaker', () => {
  const spec = clone(SAMPLE_SPECS[1]); // town-street: det@alleyStart, merch@shopLeft, kid@crate
  // crosswalk [4.3, 0, 0.3] is > 2m from all actors at frame 0
  spec.shots[0].focus = 'crosswalk';
  spec.shots[0].line = { actor: 'det', text: 'Look over there!', at: 0.08 };

  const { report } = compileSpec(spec);
  const fix = report.fixed.find((i) => i.code === 'FOCUS_NO_ACTOR' && i.path === 'shots[0].focus');
  assert.ok(fix, 'Expected FOCUS_NO_ACTOR fix on shots[0].focus');
  assert.match(fix.message, /det/, 'Expected empty anchor focus to retarget to speaker "det"');
});

test('empty anchor without a line retargets to acting or nearest actor', () => {
  const spec = clone(SAMPLE_SPECS[1]);
  spec.shots[1].focus = 'crosswalk';
  delete spec.shots[1].line;
  spec.shots[1].acts = [{ actor: 'merch', do: 'wave', side: 'R', at: 0.1, span: 0.7 }];

  const { report } = compileSpec(spec);
  const fix = report.fixed.find((i) => i.code === 'FOCUS_NO_ACTOR' && i.path === 'shots[1].focus');
  assert.ok(fix, 'Expected FOCUS_NO_ACTOR fix on shots[1].focus');
  assert.match(fix.message, /merch/);
});

test('SAMPLE_SPECS[0] and SAMPLE_SPECS[1] produce zero FOCUS_NO_ACTOR or NO_ACTOR_IN_FRAME issues', () => {
  for (const idx of [0, 1]) {
    const { report } = compileSpec(SAMPLE_SPECS[idx]);
    assert.equal(
      report.fixed.some((i) => i.code === 'FOCUS_NO_ACTOR'),
      false,
      `${SAMPLE_SPECS[idx].title} should not trigger FOCUS_NO_ACTOR`
    );
    assert.equal(
      report.warnings.some((i) => i.code === 'NO_ACTOR_IN_FRAME'),
      false,
      `${SAMPLE_SPECS[idx].title} should not trigger NO_ACTOR_IN_FRAME`
    );
  }
});

test('NO_ACTOR_IN_FRAME warning fires cleanly when a fast walk exits the 9:16 cone during a medium shot', () => {
  // canyon-railway shot 3: mech walks 3.0m (tracksCenter -> signalPost) while elder stays far away
  const { report } = compileSpec(SAMPLE_SPECS[2]);
  assert.equal(
    report.fixed.some((i) => i.code === 'FOCUS_NO_ACTOR'),
    false
  );
  assert.ok(
    report.warnings.some((i) => i.code === 'NO_ACTOR_IN_FRAME' && i.path === 'shots[3]')
  );
});
