import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEditContext,
  MAX_EDIT_CONTEXT_CHARS,
  routeEdit,
} from '../lib/edit/index.ts';

function samplePlan() {
  return {
    v: 1,
    language: 'en',
    title: 'Solar Orbit',
    logline: 'Planets spin around a bright sun',
    format: { aspect: '9:16', durationSec: 12 },
    tone: 'warm',
    style: { look: 'Clean warm studio', palette: ['#f59e0b', '#0f172a'], pacing: 'medium' },
    beats: [
      {
        id: 'b1',
        title: 'Sun Hook',
        seconds: 4,
        narration: 'Look closely at how fast this glowing core pulls every planet inward.',
        visuals: 'Glowing yellow sphere in center',
      },
      {
        id: 'b2',
        title: 'Inner Rings',
        seconds: 4,
        narration: 'Rocky worlds race along tight glowing orbits right around the center.',
        visuals: 'Orbiting rocky rings around star',
      },
      {
        id: 'b3',
        title: 'Outer Worlds',
        seconds: 4,
        narration: 'Distant icy moons drift slowly along the cold outer edge.',
        visuals: 'Calm distant blue moons',
      },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: ['9:16 portrait'],
  };
}

function sampleSpec() {
  return {
    v: 1,
    meta: { title: 'Solar Orbit', durationSec: 12, fps: 30, width: 720, height: 1280, seed: 1 },
    palette: { bg: '#0f172a', primary: '#f59e0b', accent: '#38bdf8' },
    scenes: [
      { id: 's1', beatId: 'b1', start: 0, dur: 4, props: [] },
      { id: 's2', beatId: 'b2', start: 4, dur: 4, props: [] },
      { id: 's3', beatId: 'b3', start: 8, dur: 4, props: [] },
    ],
    captions: { style: 'word', mode: 'words', words: [] },
    audio: {},
  };
}

function sampleContext() {
  return buildEditContext(samplePlan(), sampleSpec(), {
    mode: 'ai',
    language: 'en',
    speed: 1,
    voiceName: 'Rachel',
    hasPack: true,
    packName: 'Space Explainer',
  });
}

test('buildEditContext summarizes beats safely under 5000 chars', () => {
  const ctx = sampleContext();
  assert.equal(ctx.beats.length, 3);
  assert.equal(ctx.hasPack, true);
  assert.ok(JSON.stringify(ctx).length <= MAX_EDIT_CONTEXT_CHARS);
});

test('routeEdit returns immediate precheck unsupported with 0 LLM calls for overlays/music/landscape', async () => {
  let called = 0;
  const res = await routeEdit(
    'Add background music and a logo overlay',
    sampleContext(),
    {
      llm: {
        async complete() {
          called += 1;
          return { text: '{}' };
        },
      },
    }
  );
  assert.equal(called, 0);
  assert.equal(res.calls, 0);
  assert.equal(res.precheckBlocked, true);
  assert.equal(res.intent.action, 'unsupported');
});

test('routeEdit handles valid single-call classification and 1 repair retry on invalid beat id', async () => {
  let callCount = 0;
  const res = await routeEdit(
    'Make scene 2 warmer and closer',
    sampleContext(),
    {
      llm: {
        async complete() {
          callCount += 1;
          if (callCount === 1) {
            return {
              text: JSON.stringify({
                action: 'redo_scenes',
                sceneIds: ['b99'],
                instruction: 'Warmer glow and closer angle',
                summary: 'Rebuild scene 2 with warmer lighting',
              }),
            };
          }
          return {
            text: JSON.stringify({
              action: 'redo_scenes',
              sceneIds: ['b2'],
              instruction: 'Warmer glow and closer angle',
              summary: 'Rebuild scene 2 with warmer lighting',
            }),
          };
        },
      },
    }
  );
  assert.equal(res.calls, 2);
  assert.equal(res.intent.action, 'redo_scenes');
  assert.deepEqual(res.intent.sceneIds, ['b2']);
});

test('routeEdit forbids clarify on second round after clarification answer', async () => {
  let callCount = 0;
  const res = await routeEdit(
    'Make it punchier',
    sampleContext(),
    {
      llm: {
        async complete() {
          callCount += 1;
          if (callCount === 1) {
            return {
              text: JSON.stringify({
                action: 'clarify',
                sceneIds: [],
                instruction: 'Needs clarification',
                question: 'Still unsure?',
                options: ['Scene 1', 'Whole video'],
                summary: 'Clarify',
              }),
            };
          }
          return {
            text: JSON.stringify({
              action: 'redo_scenes',
              sceneIds: ['b1'],
              instruction: 'Make scene 1 punchier',
              summary: 'Rebuild scene 1 to be punchier',
            }),
          };
        },
      },
    },
    { allowClarify: false, clarifyAnswer: 'Scene 1' }
  );
  assert.equal(res.calls, 2);
  assert.equal(res.intent.action, 'redo_scenes');
  assert.deepEqual(res.intent.sceneIds, ['b1']);
});

test('routeEdit gracefully falls back to unsupported when both attempts fail', async () => {
  const res = await routeEdit(
    'Change scene 1 lighting',
    sampleContext(),
    {
      llm: {
        async complete() {
          return { text: 'not valid json at all', truncated: true };
        },
      },
    }
  );
  assert.equal(res.calls, 2);
  assert.equal(res.intent.action, 'unsupported');
});

test('buildEditContext caps focusNodes per scene and routes picked nodeId to patch_spec', async () => {
  const bigSpec = sampleSpec();
  bigSpec.scenes[0].nodes = Array.from({ length: 60 }, (_, i) => ({
    id: `node_${i + 1}`,
    module: 'prim',
    props: { shape: 'box', size: [1, 1, 1], color: '#38bdf8' },
  }));
  const ctx = buildEditContext(
    samplePlan(),
    bigSpec,
    { mode: 'none', language: 'en', speed: 1 },
    {
      fixContext: {
        sceneIndex: 0,
        timeSec: 1.2,
        category: 'looks_wrong',
        nodeId: 'node_1',
      },
      requestText: 'Make it red',
    }
  );
  assert.ok(ctx.focusNodes && ctx.focusNodes.length >= 1);
  assert.ok(ctx.focusNodes[0].nodes.length <= 40);
  assert.ok(JSON.stringify(ctx.focusNodes).length <= 3600);
  assert.ok(JSON.stringify(ctx).length <= MAX_EDIT_CONTEXT_CHARS);

  const res = await routeEdit(
    'Make it red',
    ctx,
    {
      llm: {
        async complete() {
          return {
            text: JSON.stringify({
              action: 'patch_spec',
              sceneIds: ['b1'],
              instruction: 'Make picked box red',
              ops: [{ op: 'set_color', sceneId: 's1', target: 'node', nodeId: 'node_1', color: '#ef4444' }],
              summary: 'Make node_1 red',
            }),
          };
        },
      },
    },
    {
      fixContext: {
        sceneIndex: 0,
        timeSec: 1.2,
        category: 'looks_wrong',
        nodeId: 'node_1',
      },
    }
  );
  assert.equal(res.calls, 1);
  assert.equal(res.intent.action, 'patch_spec');
  assert.equal(res.intent.ops?.[0]?.op, 'set_color');
});
