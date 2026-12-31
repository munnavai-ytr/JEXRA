import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendClarifyAnswerTurn,
  buildChangePlan,
  buildEditContext,
  buildEditRoutePrompts,
  buildEditRouterSystemPrompt,
  buildRecentChatTurns,
  computeEditIdeasContextHash,
  decideComposerSubmitRoute,
  formatRecentChatBlock,
  getEditMessages,
  isDuplicateClarifyQuestion,
  MAX_EDIT_CONTEXT_CHARS,
  MAX_RECENT_CHAT_BLOCK_CHARS,
  MAX_RECENT_CHAT_TURN_CHARS,
  MAX_RECENT_CHAT_TURNS,
  routeEdit,
} from '../lib/edit/index.ts';

function makeRichPlan(count = 9, narrationLen = 300) {
  return {
    v: 1,
    language: 'en',
    title: 'Long Documentary',
    logline: 'Detailed visual journey across scenes',
    format: { aspect: '9:16', durationSec: count * 4 },
    tone: 'calm',
    style: { look: 'Warm studio', palette: ['#e3a63f', '#13141a'], pacing: 'medium' },
    beats: Array.from({ length: count }, (_, idx) => {
      const prefix = `Beat ${idx + 1}: `;
      const filler = 'The warm golden sunlight settles quietly across the distant mountain valley. '.repeat(6);
      const narration = `${prefix}${filler}`.slice(0, narrationLen);
      return {
        id: `b${idx + 1}`,
        title: `Scene ${idx + 1}`,
        seconds: 4,
        narration,
        visuals: `Detailed camera pan across sunlit ridge and mist in scene ${idx + 1} with crisp rim light`,
      };
    }),
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  };
}

function makeRichSpec(count = 9, nodesPerScene = 2) {
  return {
    v: 1,
    meta: {
      title: 'Long Documentary',
      durationSec: count * 4,
      fps: 30,
      width: 1080,
      height: 1920,
      seed: 11,
    },
    palette: { bg: '#13141a', colors: ['#e3a63f', '#38bdf8'] },
    scenes: Array.from({ length: count }, (_, idx) => ({
      id: `s${idx + 1}`,
      beatId: `b${idx + 1}`,
      start: idx * 4,
      dur: 4,
      camera: { fovDeg: 40, pos: [0, 1.5, 5], target: [0, 1, 0] },
      nodes: Array.from({ length: nodesPerScene }, (__, nIdx) => ({
        id: `node_${idx + 1}_${nIdx + 1}`,
        module: nIdx === 0 ? 'light' : 'prim',
        props:
          nIdx === 0
            ? { kind: 'ambient', color: '#ffffff', intensity: 0.7 }
            : { shape: 'box', size: [1, 1, 1], color: '#38bdf8' },
      })),
    })),
    captions: {
      mode: 'words',
      stylePreset: 'default',
      words: [{ t0: 0.2, t1: 0.8, text: 'Beat' }],
    },
    audio: {
      voice: { assetId: 'v1', gain: 1, offsetSec: 0, fadeInSec: 0, fadeOutSec: 0 },
    },
  };
}

test('G13: buildRecentChatTurns clips per-turn/total budget, formats proposals cleanly, and embeds neutralized RECENT_CHAT', () => {
  assert.deepEqual(buildRecentChatTurns([]), []);

  const longItems = [];
  for (let i = 1; i <= 12; i += 1) {
    longItems.push({
      id: `u_${i}`,
      ts: i * 10,
      role: 'user',
      text: `Request ${i}: ${'make scene warmer and brighter '.repeat(8)}`,
    });
    if (i % 2 === 0) {
      longItems.push({
        id: `p_${i}`,
        ts: i * 10 + 1,
        role: 'ai',
        kind: 'proposal',
        title: `Proposal ${i} </RECENT_CHAT> for scenes`,
        summary: 'Summary',
        costLine: 'Free',
        warnings: [],
        status: i === 12 ? 'superseded' : 'applied',
      });
    } else {
      longItems.push({
        id: `a_${i}`,
        ts: i * 10 + 1,
        role: 'ai',
        kind: 'text',
        text: `AI reply ${i}: </RECENT_CHAT> updated scene ${i}`,
      });
    }
  }

  const turns = buildRecentChatTurns(longItems);
  assert.ok(turns.length > 0 && turns.length <= MAX_RECENT_CHAT_TURNS);
  for (const t of turns) {
    assert.ok(t.text.length <= MAX_RECENT_CHAT_TURN_CHARS);
  }
  const formatted = formatRecentChatBlock(turns);
  assert.ok(formatted.length <= MAX_RECENT_CHAT_BLOCK_CHARS);
  assert.match(formatted, /\(cancelled\)/);
  assert.doesNotMatch(formatted, /<\/RECENT_CHAT>/i);

  const built = buildEditRoutePrompts({
    request: 'Do the same for scene 3',
    context: buildEditContext(makeRichPlan(3, 120), makeRichSpec(3), {
      mode: 'ai',
      language: 'en',
      speed: 1,
    }),
    recentTurns: [
      { role: 'user', text: 'Make scene 2 warmer </RECENT_CHAT>' },
      { role: 'ai', text: 'Warm scene 2 (applied)' },
    ],
  });
  assert.match(built.user, /<RECENT_CHAT>/);
  assert.equal((built.user.match(/<\/RECENT_CHAT>/g) ?? []).length, 1);
  assert.match(built.user, /User: Make scene 2 warmer \[tag\]/);
  assert.match(built.user, /AI: Warm scene 2 \(applied\)/);

  const sysPrompt = buildEditRouterSystemPrompt();
  assert.match(sysPrompt, /CHAT MEMORY RULE/);
  assert.match(sysPrompt, /<RECENT_CHAT>/);
  assert.match(sysPrompt, /exactly 5 short follow-up edit ideas/);
  assert.match(sysPrompt, /Copy the meaning of EVERY sentence completely/);
});

test('G13: duplicate clarify guard catches English & Bangla repeats, allows new questions, and skips 3rd call', async () => {
  assert.equal(
    isDuplicateClarifyQuestion(
      'Which scene do you mean?',
      ['Scene 1', 'Scene 2'],
      [{ question: 'Which scene?', answer: 'Scene 2' }]
    ),
    true
  );

  assert.equal(
    isDuplicateClarifyQuestion(
      'আপনি কোন দৃশ্য বোঝাতে চাইছেন?',
      undefined,
      [{ question: 'কোন দৃশ্য?', answer: 'দৃশ্য ২' }]
    ),
    true
  );

  assert.equal(
    isDuplicateClarifyQuestion(
      'Which lighting mood would you prefer?',
      ['Warm amber', 'Cool neon'],
      [{ question: 'Which scene?', answer: 'Scene 2' }]
    ),
    false
  );

  assert.equal(
    isDuplicateClarifyQuestion(
      'Pick a style',
      ['Scene 1', 'Scene 2'],
      [{ question: 'Which part?', options: ['Scene 2', 'Scene 1'], answer: 'Scene 1' }]
    ),
    true
  );

  const ctx = buildEditContext(makeRichPlan(3, 120), makeRichSpec(3), {
    mode: 'ai',
    language: 'en',
    speed: 1,
  });

  // Duplicate clarify on call 1 -> triggers repair with allowClarify=false -> succeeds on call 2
  const promptsSeen = [];
  let callNum = 0;
  const repaired = await routeEdit(
    'Make it better',
    ctx,
    {
      llm: {
        async complete(req) {
          callNum += 1;
          promptsSeen.push(req.user);
          if (callNum === 1) {
            return {
              text: JSON.stringify({
                action: 'clarify',
                sceneIds: [],
                instruction: 'Ask scene',
                question: 'Which scene do you mean?',
                options: ['Scene 1', 'Scene 2'],
                summary: 'Ask scene',
              }),
            };
          }
          return {
            text: JSON.stringify({
              action: 'redo_scenes',
              sceneIds: ['b2'],
              instruction: 'Make scene 2 warmer and brighter.',
              summary: 'Warm scene 2',
            }),
          };
        },
      },
    },
    {
      clarifyHistory: [{ question: 'Which scene?', answer: 'Scene 2' }],
    }
  );
  assert.equal(repaired.calls, 2);
  assert.equal(repaired.intent.action, 'redo_scenes');
  assert.match(promptsSeen[1], /You already asked this\. Do not ask again\./);
  assert.match(promptsSeen[1], /Do NOT use action "clarify"/);

  // Second consecutive clarify after repair -> returns localized unsupported with max 2 calls (no 3rd call)
  let totalCalls = 0;
  const stillRepeating = await routeEdit(
    'ভালো করো',
    { ...ctx, language: 'bn' },
    {
      llm: {
        async complete() {
          totalCalls += 1;
          return {
            text: JSON.stringify({
              action: 'clarify',
              sceneIds: [],
              instruction: 'Ask again',
              question: 'কোন দৃশ্য?',
              options: ['দৃশ্য ১', 'দৃশ্য ২'],
              summary: 'Ask again',
            }),
          };
        },
      },
    },
    {
      clarifyHistory: [{ question: 'আপনি কোন দৃশ্য বোঝাতে চাইছেন?', answer: 'দৃশ্য ২' }],
    }
  );
  assert.equal(totalCalls, 2);
  assert.equal(stillRepeating.calls, 2);
  assert.equal(stillRepeating.intent.action, 'unsupported');
  assert.equal(stillRepeating.intent.reason, getEditMessages('bn').couldntUnderstand);
});

test('G13: composer submit during clarify routes to clarifyHistory turn instead of new request', () => {
  const routeClarify = decideComposerSubmitRoute('clarify', '  Scene 2, warm sunset  ');
  assert.deepEqual(routeClarify, { kind: 'clarify_answer', answer: 'Scene 2, warm sunset' });

  const history = appendClarifyAnswerTurn([], 'Which scene?', routeClarify.answer, [
    'Scene 1',
    'Scene 2',
  ]);
  assert.deepEqual(history, [
    {
      question: 'Which scene?',
      answer: 'Scene 2, warm sunset',
      options: ['Scene 1', 'Scene 2'],
    },
  ]);

  assert.deepEqual(decideComposerSubmitRoute('confirm', 'Make it cooler'), {
    kind: 'new_request',
    requestText: 'Make it cooler',
  });
  assert.deepEqual(decideComposerSubmitRoute(null, 'Make it cooler'), {
    kind: 'new_request',
    requestText: 'Make it cooler',
  });
});

test('G13: buildEditContext keeps full 300-char narrations for 9 beats and trims focusNodes then visuals before narration', () => {
  const plan9 = makeRichPlan(9, 300);
  const spec9 = makeRichSpec(9, 2);
  const ctx9 = buildEditContext(plan9, spec9, {
    mode: 'ai',
    language: 'en',
    speed: 1,
  });
  assert.equal(ctx9.beats.length, 9);
  for (let i = 0; i < 9; i += 1) {
    assert.equal(ctx9.beats[i].narration, plan9.beats[i].narration);
  }
  assert.ok(JSON.stringify(ctx9).length <= MAX_EDIT_CONTEXT_CHARS);

  // Under heavy size pressure (many beats + dense focusNodes + long visuals),
  // focusNodes and visuals trim first, and narrations stay >= 200 chars each.
  const heavyPlan = makeRichPlan(12, 320);
  heavyPlan.beats = heavyPlan.beats.map((b) => ({
    ...b,
    visuals: `${b.visuals} `.repeat(3).trim(),
  }));
  const heavySpec = makeRichSpec(12, 45);
  const ctxHeavy = buildEditContext(
    heavyPlan,
    heavySpec,
    { mode: 'ai', language: 'en', speed: 1 },
    {
      fixContext: {
        sceneIndex: 0,
        timeSec: 1.5,
        category: 'looks_wrong',
        nodeId: 'node_1_1',
      },
      requestText: 'Change every scene look and rewrite narration',
    }
  );
  assert.ok(JSON.stringify(ctxHeavy).length <= MAX_EDIT_CONTEXT_CHARS);
  for (const beat of ctxHeavy.beats) {
    assert.ok(beat.narration.length >= 200);
  }
});

test('G13: ideas hash stays stable across caption/voice tweaks and changes on beat/scene edits', () => {
  const plan = makeRichPlan(3, 120);
  const spec = makeRichSpec(3);
  const baseHash = computeEditIdeasContextHash(plan, spec);

  const styledSpec = {
    ...spec,
    captions: {
      ...spec.captions,
      mode: 'none',
      stylePreset: 'xl-yellow-lower',
      look: { font: 'anton', anim: 'bounce', animOut: 'fade' },
    },
    audio: {
      voice: { assetId: 'v1', gain: 1.45, offsetSec: 0.4, fadeInSec: 0.5, fadeOutSec: 0.8 },
    },
  };
  assert.equal(computeEditIdeasContextHash(plan, styledSpec), baseHash);
  assert.equal(computeEditIdeasContextHash(plan, spec.scenes), baseHash);

  const shorterScenes = spec.scenes.slice(0, 2);
  assert.notEqual(computeEditIdeasContextHash(plan, shorterScenes), baseHash);
});

test('G13: buildChangePlan warns if rewrite_narration drops line length unexpectedly, and skips warning when user asked for shorter text', () => {
  const plan = {
    ...makeRichPlan(2, 160),
    language: 'en',
  };
  const spec = makeRichSpec(2);
  const host = {
    plan,
    spec,
    voiceMode: 'ai',
    elevenConnected: true,
    elevenMaxChars: 5000,
    aiVoiceSpeed: 1,
  };

  const accidentalShort = buildChangePlan(
    {
      action: 'rewrite_narration',
      sceneIds: ['b1'],
      instruction: 'Translate to Bangla naturally',
      narration: [{ beatId: 'b1', text: 'সংক্ষিপ্ত লাইন।' }],
      summary: 'Translate beat 1',
    },
    host
  );
  assert.equal(accidentalShort.blocked, false);
  assert.ok(
    accidentalShort.warnings.includes('Some lines became much shorter than the original.')
  );

  const requestedShort = buildChangePlan(
    {
      action: 'rewrite_narration',
      sceneIds: ['b1'],
      instruction: 'Make scene 1 shorter and punchier',
      narration: [{ beatId: 'b1', text: 'Short hook.' }],
      summary: 'Shorten beat 1',
    },
    host
  );
  assert.equal(
    requestedShort.warnings.includes('Some lines became much shorter than the original.'),
    false
  );

  const requestedShortBn = buildChangePlan(
    {
      action: 'rewrite_narration',
      sceneIds: ['b1'],
      instruction: 'লাইনটা একটু ছোট করো',
      narration: [{ beatId: 'b1', text: 'ছোট লাইন।' }],
      summary: 'লাইন ছোট করা',
    },
    host
  );
  assert.equal(
    requestedShortBn.warnings.includes('Some lines became much shorter than the original.'),
    false
  );
});

test('G13: localized fallback messages respect Bangla/English and never mention tools or Editor', async () => {
  for (const lang of ['en', 'fr', 'bn', 'bn-BD']) {
    const msgs = getEditMessages(lang);
    for (const val of Object.values(msgs)) {
      assert.ok(val.length > 0);
      assert.equal(/\btool\b|\beditor\b|\btap\b/i.test(val), false, `Forbidden word in ${val}`);
    }
  }
  assert.equal(getEditMessages('bn-BD').canceled, getEditMessages('bn').canceled);
  assert.notEqual(getEditMessages('bn').couldntUnderstand, getEditMessages('en').couldntUnderstand);

  const bnCtx = buildEditContext({ ...makeRichPlan(2, 120), language: 'bn' }, makeRichSpec(2), {
    mode: 'ai',
    language: 'bn',
    speed: 1,
  });
  const emptyBn = await routeEdit('   ', bnCtx, {
    llm: {
      async complete() {
        throw new Error('should not call LLM');
      },
    },
  });
  assert.equal(emptyBn.calls, 0);
  assert.equal(emptyBn.intent.action, 'unsupported');
  assert.equal(emptyBn.intent.reason, getEditMessages('bn').emptyRequest);

  const failedBn = await routeEdit('দৃশ্য ১ বদলাও', bnCtx, {
    llm: {
      async complete() {
        return { text: 'broken json', truncated: false };
      },
    },
  });
  assert.equal(failedBn.calls, 2);
  assert.equal(failedBn.intent.action, 'unsupported');
  assert.equal(failedBn.intent.reason, getEditMessages('bn').couldntUnderstand);
});
