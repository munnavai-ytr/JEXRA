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

test('buildChangePlan handles voice_settings directly when voiceMode is ai and warns only if upload/none', () => {
  const cpFree = buildChangePlan(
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
  assert.equal(cpFree.blocked, false);
  assert.equal(cpFree.voiceCreditsCount, 0);
  assert.match(cpFree.voiceCostText, /Free/i);

  const cpSpeed = buildChangePlan(
    {
      action: 'voice_settings',
      sceneIds: [],
      instruction: 'Speed up voice slightly',
      voice: { speed: 1.15, regenerate: true },
      summary: 'Speed up AI voice to 1.15x',
      plan: ['Regenerate AI voice at 1.15x speed', 'Re-sync captions to voice'],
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
  assert.equal(cpSpeed.blocked, false);
  assert.ok(cpSpeed.voiceCreditsCount > 0);
  assert.deepEqual(cpSpeed.steps, [
    'Regenerate AI voice at 1.15x speed',
    'Re-sync captions to voice',
  ]);
});

test('buildChangePlan blocks dormant caption_add when aiAccess.captions is false without pointing to Editor tools', () => {
  const spec = sampleSpec(3, true);
  spec.captions.words = [{ t0: 1, t1: 2, text: 'Existing' }];

  const blockedDefault = buildChangePlan(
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
  assert.equal(blockedDefault.blocked, true);
  assert.equal(/captions tool/i.test(blockedDefault.blockedReason ?? ''), false);
  assert.equal(/in the editor/i.test(blockedDefault.blockedReason ?? ''), false);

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
      aiAccess: { captions: true, voiceSettings: false },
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
      aiAccess: { captions: true, voiceSettings: false },
    }
  );
  assert.equal(overlapPlan.blocked, true);
  assert.match(overlapPlan.blockedReason ?? '', /already a caption/i);
});

test('buildChangePlan treats patch_spec as free with no rebuild and blocks redundant caption style edits', () => {
  const spec = sampleSpec(2, false);
  spec.scenes = [
    {
      id: 's1',
      beatId: 'b1',
      start: 0,
      dur: 4,
      background: '#0f172a',
      camera: { pos: [0, 1.5, 5], lookAt: [0, 0.5, 0], fov: 42 },
      nodes: [
        { id: 'amb', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.7 } },
        { id: 'hero', module: 'prim', props: { shape: 'box', size: [1, 1, 1], color: '#38bdf8' } },
      ],
    },
    {
      id: 's2',
      beatId: 'b2',
      start: 4,
      dur: 4,
      background: '#0f172a',
      camera: { pos: [0, 1.5, 5], lookAt: [0, 0.5, 0], fov: 42 },
      nodes: [
        { id: 'amb2', module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.7 } },
        { id: 'hero2', module: 'prim', props: { shape: 'sphere', size: [1, 1, 1], color: '#f59e0b' } },
      ],
    },
  ];
  spec.captions = { mode: 'words', stylePreset: 'default', words: [{ t0: 0, t1: 0.5, text: 'Hello' }] };

  const patchPlan = buildChangePlan(
    {
      action: 'patch_spec',
      sceneIds: ['b1'],
      instruction: 'Make box red',
      ops: [{ op: 'set_color', sceneId: 'b1', target: 'node', nodeId: 'hero', color: '#ef4444' }],
      summary: 'Make box red',
    },
    {
      plan: samplePlan('none', 2),
      spec,
      voiceMode: 'none',
      elevenConnected: false,
      aiVoiceSpeed: 1,
    }
  );
  assert.equal(patchPlan.blocked, false);
  assert.equal(patchPlan.executionSteps[0]?.kind, 'patch_spec');
  assert.match(patchPlan.aiCallsText, /No rebuild · free/i);
  assert.equal(patchPlan.voiceCostText, 'free');

  const redundantStyle = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Use default captions',
      captions: [{ op: 'style', preset: 'default' }],
      summary: 'Use default captions',
    },
    {
      plan: samplePlan('none', 2),
      spec,
      voiceMode: 'none',
      elevenConnected: false,
      aiVoiceSpeed: 1,
      aiAccess: { captions: true, voiceSettings: false },
    }
  );
  assert.equal(redundantStyle.blocked, true);
  assert.match(redundantStyle.blockedReason ?? '', /Nothing changed/i);

  const partialRedundant = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Default and turn off',
      captions: [
        { op: 'style', preset: 'default' },
        { op: 'mode', mode: 'none' },
      ],
      summary: 'Update captions',
    },
    {
      plan: samplePlan('none', 2),
      spec,
      voiceMode: 'none',
      elevenConnected: false,
      aiVoiceSpeed: 1,
      aiAccess: { captions: true, voiceSettings: false },
    }
  );
  assert.equal(partialRedundant.blocked, false);
  assert.ok(partialRedundant.warnings.some((w) => /already match/i.test(w)));
});

test('manual caption access allows set_look, mode hide/show, add, and text edits while default access keeps AI caption_edit blocked', async () => {
  const { readFileSync } = await import('node:fs');
  const manualAccess = { captions: true, voiceSettings: true };
  const baseSpec = sampleSpec(2, true);
  baseSpec.captions = {
    mode: 'words',
    stylePreset: 'default',
    words: [{ t0: 0.5, t1: 1.5, text: 'Hello world' }],
  };
  const baseState = {
    plan: samplePlan('tts', 2),
    spec: baseSpec,
    voiceMode: 'ai',
    elevenConnected: true,
    aiVoiceSpeed: 1,
  };

  // Default access must keep AI caption_edit blocked
  const defaultBlocked = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Change caption colour',
      summary: 'Caption colour',
      captions: [{ op: 'style', style: { color: 'yellow' } }],
    },
    baseState
  );
  assert.equal(defaultBlocked.blocked, true);

  // Manual access: set_look
  const setLookPlan = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Caption font',
      summary: 'Caption font',
      captions: [{ op: 'set_look', patch: { font: 'modern', anim: 'fade' } }],
    },
    { ...baseState, aiAccess: manualAccess }
  );
  assert.equal(setLookPlan.blocked, false);
  assert.equal(setLookPlan.executionSteps[0]?.kind, 'update_captions');

  // Manual access: mode hide
  const hidePlan = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Hide captions',
      summary: 'Hide captions',
      captions: [{ op: 'mode', mode: 'none' }],
    },
    { ...baseState, aiAccess: manualAccess }
  );
  assert.equal(hidePlan.blocked, false);
  assert.equal(hidePlan.executionSteps[0]?.kind, 'update_captions');

  // Manual access: mode show (from hidden)
  const showPlan = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Show captions',
      summary: 'Show captions',
      captions: [{ op: 'mode', mode: 'words' }],
    },
    {
      ...baseState,
      spec: { ...baseSpec, captions: { ...baseSpec.captions, mode: 'none' } },
      aiAccess: manualAccess,
    }
  );
  assert.equal(showPlan.blocked, false);
  assert.equal(showPlan.executionSteps[0]?.kind, 'update_captions');

  // Manual access: add
  const addPlan = buildChangePlan(
    {
      action: 'caption_add',
      sceneIds: [],
      instruction: 'Added caption',
      summary: 'Added caption',
      captions: [{ op: 'add', t0: 3, t1: 4.5, text: 'Extra line' }],
    },
    { ...baseState, aiAccess: manualAccess }
  );
  assert.equal(addPlan.blocked, false);
  assert.equal(addPlan.executionSteps[0]?.kind, 'update_captions');

  // Manual access: text edit
  const textPlan = buildChangePlan(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Edit caption text',
      summary: 'Edit caption text',
      captions: [{ op: 'replace', lineIndex: 0, text: 'Updated caption' }],
    },
    { ...baseState, aiAccess: manualAccess }
  );
  assert.equal(textPlan.blocked, false);
  assert.equal(textPlan.executionSteps[0]?.kind, 'update_captions');

  // Guard: handleApplyCaptionOpsQuiet in NewProjectView.tsx must pass manual aiAccess
  const newProjectSrc = readFileSync(
    new URL('../components/new/NewProjectView.tsx', import.meta.url),
    'utf8'
  );
  const startIdx = newProjectSrc.indexOf('const handleApplyCaptionOpsQuiet');
  assert.ok(startIdx >= 0, 'handleApplyCaptionOpsQuiet must exist in NewProjectView.tsx');
  const handlerBlock = newProjectSrc.slice(startIdx, startIdx + 1400);
  assert.match(
    handlerBlock,
    /buildChangePlan\(\s*intent,\s*\{\s*\.\.\.buildCurrentChangePlanState\(currentPlan,\s*currentSpec\),\s*aiAccess:\s*\{\s*captions:\s*true,\s*voiceSettings:\s*true\s*\},?\s*\}\s*\)/
  );
});

