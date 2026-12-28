import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChangePlan } from '../lib/edit/changePlan.ts';

function samplePlan(voice = 'tts', beatCount = 3) {
  const beats = Array.from({ length: beatCount }, (_, idx) => ({
    id: `b${idx + 1}`,
    title: `Scene ${idx + 1}`,
    seconds: 4,
    narration: 'Here is a short crisp narration sentence for this scene.',
    visuals: 'Floating clean geometric shape',
  }));
  return {
    v: 1,
    language: 'en',
    title: 'Sample Video',
    logline: 'A crisp 3D explainer',
    format: { aspect: '9:16', durationSec: beatCount * 4 },
    tone: 'calm',
    style: { look: 'Clean light studio', palette: ['#38bdf8', '#0f172a'], pacing: 'medium' },
    beats,
    needs: { characters: false, voice },
    assumptions: [],
  };
}

function sampleSpec(beatCount = 3, withVoice = true) {
  return {
    v: 1,
    meta: { title: 'Sample Video', durationSec: beatCount * 4, fps: 30, width: 720, height: 1280, seed: 1 },
    palette: { bg: '#0f172a', primary: '#38bdf8', accent: '#f59e0b' },
    scenes: Array.from({ length: beatCount }, (_, idx) => ({
      id: `s${idx + 1}`,
      beatId: `b${idx + 1}`,
      start: idx * 4,
      dur: 4,
      props: [],
    })),
    captions: { style: 'word', mode: 'words', words: [] },
    audio: withVoice ? { voice: { assetId: 'v1', gain: 1, offsetSec: 0 } } : {},
  };
}

test('buildChangePlan warns when redo_scenes rebuilds more than 3 scenes', () => {
  const cp = buildChangePlan(
    {
      action: 'redo_scenes',
      sceneIds: ['b1', 'b2', 'b3', 'b4'],
      instruction: 'Richer colors',
      summary: 'Rebuild 4 scenes with richer colors',
    },
    {
      plan: samplePlan('tts', 5),
      spec: sampleSpec(5, true),
      voiceMode: 'ai',
      elevenConnected: true,
      aiVoiceSpeed: 1,
    }
  );
  assert.equal(cp.blocked, false);
  assert.equal(cp.aiCallsRange[0], 4);
  assert.equal(cp.aiCallsRange[1], 8);
  assert.match(cp.voiceCostText, /Free/i);
  assert.ok(cp.warnings.some((w) => w.includes('4 scenes')));
});

test('buildChangePlan blocks rewrite_narration when user uploaded their own voice', () => {
  const cp = buildChangePlan(
    {
      action: 'rewrite_narration',
      sceneIds: ['b2'],
      instruction: 'Shorten line 2',
      narration: [{ beatId: 'b2', text: 'Shorter line now.' }],
      summary: 'Shorten line 2',
    },
    {
      plan: samplePlan('user', 3),
      spec: sampleSpec(3, true),
      voiceMode: 'upload',
      elevenConnected: false,
      aiVoiceSpeed: 1,
    }
  );
  assert.equal(cp.blocked, true);
  assert.match(cp.blockedReason ?? '', /own voice/i);
});

test('buildChangePlan shows exact ElevenLabs credit estimate on rewrite_narration for AI voice', () => {
  const cp = buildChangePlan(
    {
      action: 'rewrite_narration',
      sceneIds: ['b2'],
      instruction: 'Make line 2 shorter',
      narration: [{ beatId: 'b2', text: 'Short punchy hook.' }],
      summary: 'Shorten scene 2 narration',
    },
    {
      plan: samplePlan('tts', 3),
      spec: sampleSpec(3, true),
      voiceMode: 'ai',
      elevenConnected: true,
      elevenMaxChars: 5000,
      aiVoiceSpeed: 1,
    }
  );
  assert.equal(cp.blocked, false);
  assert.equal(cp.aiCallsRange[0], 0);
  assert.ok(cp.voiceCreditsCount > 0);
  assert.match(cp.voiceCostText, /ElevenLabs credits/i);
});

test('buildChangePlan marks unchanged voice_settings as Free (voice already generated)', () => {
  const cp = buildChangePlan(
    {
      action: 'voice_settings',
      sceneIds: [],
      instruction: 'Keep current voice settings',
      voice: { speed: 1, voiceId: 'v_en', regenerate: false },
      summary: 'Check voice speed',
    },
    {
      plan: samplePlan('tts', 3),
      spec: sampleSpec(3, true),
      voiceMode: 'ai',
      elevenConnected: true,
      elevenMaxChars: 5000,
      aiVoiceSpeed: 1,
      currentVoiceId: 'v_en',
    }
  );
  assert.equal(cp.blocked, false);
  assert.equal(cp.voiceCreditsCount, 0);
  assert.match(cp.voiceCostText, /Free/i);
});

test('buildChangePlan handles caption_add as free update_captions and blocks overlaps', () => {
  const spec = sampleSpec(3, true);
  spec.captions.words = [{ t0: 1, t1: 2, text: 'Existing' }];

  const freePlan = buildChangePlan(
    {
      action: 'caption_add',
      sceneIds: [],
      instruction: 'Add a caption at 4s',
      captions: [{ op: 'add', t0: 4, t1: 5.5, text: 'New line here' }],
      summary: 'Add caption at 4s',
    },
    {
      plan: samplePlan('tts', 3),
      spec,
      voiceMode: 'ai',
      elevenConnected: true,
      aiVoiceSpeed: 1,
    }
  );
  assert.equal(freePlan.blocked, false);
  assert.equal(freePlan.voiceCreditsCount, 0);
  assert.match(freePlan.voiceCostText, /Free/i);
  assert.equal(freePlan.executionSteps[0]?.kind, 'update_captions');

  const overlapPlan = buildChangePlan(
    {
      action: 'caption_add',
      sceneIds: [],
      instruction: 'Add overlapping caption',
      captions: [{ op: 'add', t0: 1.2, t1: 2.2, text: 'Overlap' }],
      summary: 'Add caption at 1.2s',
    },
    {
      plan: samplePlan('tts', 3),
      spec,
      voiceMode: 'ai',
      elevenConnected: true,
      aiVoiceSpeed: 1,
    }
  );
  assert.equal(overlapPlan.blocked, true);
  assert.match(overlapPlan.blockedReason ?? '', /already a caption/i);
});
