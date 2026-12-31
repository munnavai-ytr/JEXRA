import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyAiCaptionLook,
  applyAiCaptionStyle,
  applyAiVoiceFade,
  applyAiVoiceVolume,
  applyPatchOps,
  AUTO_APPLY_FREE_EDITS,
  buildChangePlan,
  computeEditIdeasContextHash,
  EDIT_IDEAS_STORAGE_PREFIX,
  editIdeasStorageKey,
  generateEditIdeas,
  MAX_AUTO_APPLY_TOUCHED_SCENES,
  MAX_EDIT_IDEA_CHARS,
  MAX_EDIT_IDEAS,
  needsApproval,
  parseStoredEditIdeas,
  sanitizeEditIdeas,
  serializeStoredEditIdeas,
} from '../lib/edit/index.ts';
import { createRegistry, registerCoreModules } from '../lib/engine/index.ts';

const ROOT = process.cwd();

function makePlan(voice = 'tts', language = 'en') {
  return {
    v: 1,
    language,
    title: 'Solar System Facts',
    logline: 'Quick 3D tour of Saturn',
    format: { aspect: '9:16', durationSec: 12 },
    tone: 'curious',
    style: { look: 'Deep space', palette: ['#0f172a', '#e3a63f'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Intro', seconds: 4, narration: 'Look at Saturn rings.', visuals: 'Planet Saturn' },
      { id: 'b2', title: 'Ice', seconds: 4, narration: 'They are made of ice.', visuals: 'Ice crystals' },
      { id: 'b3', title: 'End', seconds: 4, narration: 'Billions of bright shards.', visuals: 'Wide orbit' },
    ],
    needs: { characters: false, voice },
    assumptions: [],
  };
}

function makeSpec(withVoice = true) {
  return {
    v: 1,
    meta: {
      id: 'proj_test',
      title: 'Solar System Facts',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 12,
      seed: 3,
    },
    palette: { bg: '#0f172a', colors: ['#e3a63f', '#38bdf8'] },
    scenes: [1, 2, 3].map((n) => ({
      id: `s${n}`,
      beatId: `b${n}`,
      start: (n - 1) * 4,
      dur: 4,
      camera: { fov: 40, pos: [0, 1.5, 5], lookAt: [0, 0.5, 0] },
      nodes: [
        { id: `amb_${n}`, module: 'light', props: { kind: 'ambient', color: '#ffffff', intensity: 0.7 } },
        { id: `hero_${n}`, module: 'prim', props: { shape: 'sphere', size: [1, 1, 1], color: '$0' } },
      ],
    })),
    captions: {
      mode: 'words',
      stylePreset: 'default',
      words: [{ t0: 0.2, t1: 1.0, text: 'Look' }],
    },
    audio: withVoice
      ? { voice: { assetId: 'v1', gain: 1, offsetSec: 0, fadeInSec: 0, fadeOutSec: 0 } }
      : {},
    ...(withVoice
      ? { assets: { v1: { kind: 'voice', mime: 'audio/mpeg', bytes: 42000, durationSec: 12 } } }
      : {}),
  };
}

test('aiCaptionOps updates preset, style fields, anim/animOut/animSpeed, and resets cleanly', () => {
  const base = makeSpec(true).captions;

  const styled = applyAiCaptionStyle(base, {
    mode: 'words',
    color: 'yellow',
    size: 'xl',
    position: 'lower',
  });
  assert.equal(styled.ok, true);
  assert.equal(styled.changed, true);
  assert.equal(styled.captions.stylePreset, 'xl-yellow-lower');

  const looked = applyAiCaptionLook(styled.captions, {
    font: 'anton',
    anim: 'bounce',
    animOut: 'fade',
    animSpeed: 1.5,
    outline: 'thick',
    box: 'dark',
    dx: 0.1,
    dy: -0.1,
    zoom: 1.2,
    rotate: 5,
  });
  assert.equal(looked.ok, true);
  assert.equal(looked.changed, true);
  assert.equal(looked.captions.look?.font, 'anton');
  assert.equal(looked.captions.look?.anim, 'bounce');
  assert.equal(looked.captions.look?.animOut, 'fade');
  assert.equal(looked.captions.look?.animSpeed, 1.5);
  assert.equal(looked.captions.look?.dx, 0.1);
  assert.equal(looked.captions.look?.zoom, 1.2);

  const resetAnim = applyAiCaptionLook(looked.captions, { reset: ['anim', 'basic'] });
  assert.equal(resetAnim.ok, true);
  assert.equal(resetAnim.changed, true);
  assert.equal(resetAnim.captions.look?.anim, undefined);
  assert.equal(resetAnim.captions.look?.dx, undefined);
  assert.equal(resetAnim.captions.look?.font, 'anton');
});

test('aiCaptionOps turns In animation off from default or fade and preserves none across look edits', () => {
  const base = makeSpec(true).captions;

  // 1. default (undefined -> pop) -> none
  const fromDefault = applyAiCaptionLook(base, { anim: 'none' });
  assert.equal(fromDefault.ok, true);
  assert.equal(fromDefault.changed, true);
  assert.equal(fromDefault.captions.look?.anim, 'none');
  assert.match(fromDefault.label, /none in/);

  // 2. fade -> none
  const withFade = { ...base, look: { anim: 'fade' } };
  const fromFade = applyAiCaptionLook(withFade, { anim: 'none' });
  assert.equal(fromFade.ok, true);
  assert.equal(fromFade.changed, true);
  assert.equal(fromFade.captions.look?.anim, 'none');
  assert.match(fromFade.label, /none in/);

  // 3. none + box change keeps anim: 'none'
  const withBox = applyAiCaptionLook(fromDefault.captions, { box: 'dark' });
  assert.equal(withBox.ok, true);
  assert.equal(withBox.changed, true);
  assert.equal(withBox.captions.look?.anim, 'none');
  assert.equal(withBox.captions.look?.box, 'dark');
  assert.match(withBox.label, /dark box/);

  // 4. reset: ['anim'] clears 'none' back to default ('pop' -> omitted)
  const resetBack = applyAiCaptionLook(withBox.captions, { reset: ['anim'] });
  assert.equal(resetBack.ok, true);
  assert.equal(resetBack.changed, true);
  assert.equal(resetBack.captions.look?.anim, undefined);
  assert.equal(resetBack.captions.look?.box, 'dark');
});

test('aiVoiceOps clamps gain and fade and blocks politely when no voice is attached', () => {
  const spec = makeSpec(true);
  const louder = applyAiVoiceVolume(spec, { gain: 99 });
  assert.equal(louder.ok, true);
  assert.equal(louder.changed, true);
  assert.equal(louder.spec.audio.voice?.gain, 1.5);

  const faded = applyAiVoiceFade(louder.spec, { fadeInSec: 0.4, fadeOutSec: 9 });
  assert.equal(faded.ok, true);
  assert.equal(faded.changed, true);
  assert.equal(faded.spec.audio.voice?.fadeInSec, 0.4);
  assert.equal(faded.spec.audio.voice?.fadeOutSec, 3);

  const noVoiceSpec = makeSpec(false);
  const resNoVoice = applyAiVoiceVolume(noVoiceSpec, { gain: 1.2 });
  assert.equal(resNoVoice.ok, false);
  assert.ok(resNoVoice.error);
});

test('patchOps applies whole-video caption and voice ops cleanly with 0 touched 3D scenes', () => {
  const reg = createRegistry();
  registerCoreModules(reg);
  const spec = makeSpec(true);

  const res = applyPatchOps(
    spec,
    [
      { op: 'set_caption_style', preset: 'xl-yellow-lower' },
      { op: 'set_caption_look', anim: 'pop', animOut: 'fade', animSpeed: 1.4 },
      { op: 'set_voice_volume', gain: 1.35 },
      { op: 'set_voice_fade', fadeInSec: 0.2, fadeOutSec: 0.4 },
    ],
    reg
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.touchedSceneIds, []);
  assert.equal(res.spec.captions.stylePreset, 'xl-yellow-lower');
  assert.equal(res.spec.captions.look?.anim, undefined);
  assert.equal(res.spec.captions.look?.animOut, 'fade');
  assert.equal(res.spec.audio.voice?.gain, 1.35);
  assert.equal(res.spec.audio.voice?.fadeInSec, 0.2);
  assert.equal(res.spec.audio.voice?.fadeOutSec, 0.4);
});

test('approvalPolicy auto-applies free <=2 scene patches & caption/voice edits, and requires approval for >=3 scenes or AI/voice costs', () => {
  assert.equal(AUTO_APPLY_FREE_EDITS, true);
  assert.equal(MAX_AUTO_APPLY_TOUCHED_SCENES, 2);

  const reg = createRegistry();
  registerCoreModules(reg);
  const plan = makePlan('tts');
  const spec = makeSpec(true);

  const freeCaptionPlan = buildChangePlan(
    {
      action: 'patch_spec',
      sceneIds: [],
      instruction: 'Yellow captions',
      ops: [{ op: 'set_caption_style', preset: 'xl-yellow-lower' }],
      summary: 'Make captions yellow',
      plan: ['Apply yellow lower caption preset'],
    },
    {
      plan,
      spec,
      voiceMode: 'ai',
      elevenConnected: true,
      aiVoiceSpeed: 1,
      registry: reg,
    }
  );
  assert.equal(freeCaptionPlan.blocked, false);
  assert.equal(freeCaptionPlan.touchedSceneCount, 0);
  assert.equal(needsApproval(freeCaptionPlan), false);

  const twoScenePatch = buildChangePlan(
    {
      action: 'patch_spec',
      sceneIds: ['b1', 'b2'],
      instruction: 'Color boxes red',
      ops: [
        { op: 'set_color', sceneId: 'b1', target: 'node', nodeId: 'hero_1', color: '#ef4444' },
        { op: 'set_color', sceneId: 'b2', target: 'node', nodeId: 'hero_2', color: '#ef4444' },
      ],
      summary: 'Color boxes red',
    },
    { plan, spec, voiceMode: 'ai', elevenConnected: true, aiVoiceSpeed: 1, registry: reg }
  );
  assert.equal(twoScenePatch.touchedSceneCount, 2);
  assert.equal(needsApproval(twoScenePatch), false);

  const threeScenePatch = buildChangePlan(
    {
      action: 'patch_spec',
      sceneIds: ['b1', 'b2', 'b3'],
      instruction: 'Color all boxes red',
      ops: [
        { op: 'set_color', sceneId: 'b1', target: 'node', nodeId: 'hero_1', color: '#ef4444' },
        { op: 'set_color', sceneId: 'b2', target: 'node', nodeId: 'hero_2', color: '#ef4444' },
        { op: 'set_color', sceneId: 'b3', target: 'node', nodeId: 'hero_3', color: '#ef4444' },
      ],
      summary: 'Color all boxes red',
    },
    { plan, spec, voiceMode: 'ai', elevenConnected: true, aiVoiceSpeed: 1, registry: reg }
  );
  assert.equal(threeScenePatch.touchedSceneCount, 3);
  assert.equal(needsApproval(threeScenePatch), true);

  const redoPlan = buildChangePlan(
    {
      action: 'redo_scenes',
      sceneIds: ['b1'],
      instruction: 'Stormy night',
      summary: 'Rebuild scene 1',
    },
    { plan, spec, voiceMode: 'ai', elevenConnected: true, aiVoiceSpeed: 1, registry: reg }
  );
  assert.equal(needsApproval(redoPlan), true);
});

test('rewrite_narration with switchToAiVoice switches from uploaded voice and sets target language', () => {
  const plan = makePlan('user', 'bn');
  const spec = makeSpec(true);
  const cp = buildChangePlan(
    {
      action: 'rewrite_narration',
      sceneIds: ['b1'],
      language: 'en',
      switchToAiVoice: true,
      instruction: 'Translate scene 1 into English with AI voice',
      narration: [{ beatId: 'b1', text: 'Look at these bright icy rings around Saturn.' }],
      summary: 'Switch to English and regenerate AI voice',
    },
    {
      plan,
      spec,
      voiceMode: 'upload',
      elevenConnected: true,
      elevenMaxChars: 5000,
      aiVoiceSpeed: 1,
      currentVoiceId: 'v_en',
    }
  );
  assert.equal(cp.blocked, false);
  assert.equal(cp.executionSteps.some((s) => s.kind === 'update_voice'), true);
  assert.ok(cp.voiceCreditsCount > 0);
  assert.equal(needsApproval(cp), true);
});

test('ideas helpers hash, sanitize, store/parse, and call LLM gracefully', async () => {
  const plan = makePlan('tts', 'en');
  const spec = makeSpec(true);
  const hash1 = computeEditIdeasContextHash(plan, spec);
  const hash2 = computeEditIdeasContextHash(plan, spec);
  assert.equal(hash1, hash2);

  // Manual caption look/preset/mode or voice gain/fade tweaks do NOT invalidate starter ideas cache
  const manualTweakSpec = {
    ...spec,
    captions: { ...spec.captions, stylePreset: 'xl-yellow-lower', look: { anim: 'bounce' } },
    audio: {
      voice: { ...spec.audio.voice, gain: 1.4, fadeInSec: 0.3, fadeOutSec: 0.5 },
    },
  };
  assert.equal(computeEditIdeasContextHash(plan, manualTweakSpec), hash1);
  assert.equal(computeEditIdeasContextHash(plan, spec.scenes), hash1);

  // Changing plan narration or scene structure DOES change the ideas cache hash
  const modifiedPlan = {
    ...plan,
    beats: plan.beats.map((b, i) =>
      i === 0 ? { ...b, narration: 'Look at Jupiter storms.' } : b
    ),
  };
  const hash3 = computeEditIdeasContextHash(modifiedPlan, spec);
  assert.notEqual(hash1, hash3);

  assert.equal(editIdeasStorageKey('proj_1'), `${EDIT_IDEAS_STORAGE_PREFIX}proj_1`);

  const cleaned = sanitizeEditIdeas([
    'Add background music now',
    '<b>Make Saturn brighter</b>',
    'Make Saturn brighter',
    'A'.repeat(MAX_EDIT_IDEA_CHARS + 20),
    'Idea 3',
    'Idea 4',
    'Idea 5',
    'Idea 6 should be trimmed by MAX_EDIT_IDEAS',
  ]);
  assert.equal(cleaned.length, MAX_EDIT_IDEAS);
  assert.equal(cleaned[0], 'Make Saturn brighter');
  assert.ok(cleaned.every((i) => i.length <= MAX_EDIT_IDEA_CHARS));

  const serialized = serializeStoredEditIdeas(hash1, cleaned);
  assert.ok(serialized);
  assert.deepEqual(parseStoredEditIdeas(serialized, hash1), cleaned);
  assert.equal(parseStoredEditIdeas(serialized, hash3), null);

  const fromLlm = await generateEditIdeas({
    context: {
      title: plan.title,
      language: 'en',
      durationSec: 12,
      captionStyle: 'default',
      voice: { mode: 'ai', language: 'en', speed: 1, hasAttachedAudio: true },
      hasPack: false,
      beats: [],
    },
    language: 'en',
    llm: {
      async complete() {
        return {
          text: JSON.stringify({
            ideas: [
              'Make Saturn rings glow warmer',
              'Add upbeat background music',
              'Use yellow bold captions',
            ],
          }),
        };
      },
    },
  });
  assert.deepEqual(fromLlm, [
    'Make Saturn rings glow warmer',
    'Use yellow bold captions',
  ]);

  // Graceful fallback when LLM errors
  const onError = await generateEditIdeas({
    context: {
      title: plan.title,
      language: 'en',
      durationSec: 12,
      captionStyle: 'default',
      voice: { mode: 'ai', language: 'en', speed: 1, hasAttachedAudio: true },
      hasPack: false,
      beats: [],
    },
    language: 'en',
    llm: {
      async complete() {
        throw new Error('network down');
      },
    },
  });
  assert.deepEqual(onError, []);
});

test('G12 static audit: AI Edit code never points to manual Editor tools and aiCaptionOps/aiVoiceOps stay isolated from manual tool files', () => {
  const aiCaptionSrc = fs.readFileSync(path.join(ROOT, 'lib/edit/aiCaptionOps.ts'), 'utf8');
  const aiVoiceSrc = fs.readFileSync(path.join(ROOT, 'lib/edit/aiVoiceOps.ts'), 'utf8');
  for (const [label, src] of [
    ['lib/edit/aiCaptionOps.ts', aiCaptionSrc],
    ['lib/edit/aiVoiceOps.ts', aiVoiceSrc],
  ]) {
    assert.equal(/captionOps|captionTools|voiceTools|@\/components/.test(src), false, `${label} must stay isolated from manual tool files`);
  }

  const aiEditFiles = [
    'lib/edit/aiAccess.ts',
    'lib/edit/aiCaptionOps.ts',
    'lib/edit/aiVoiceOps.ts',
    'lib/edit/approvalPolicy.ts',
    'lib/edit/changePlan.ts',
    'lib/edit/ideas.ts',
    'lib/edit/messages.ts',
    'lib/edit/patchOps.ts',
    'lib/edit/prompts.ts',
    'lib/edit/route.ts',
    'lib/edit/safety.ts',
    'components/new/editor/AiEditPanel.tsx',
    'components/new/PreviewStep.tsx',
  ];

  const forbiddenCopy = [
    /captions tool/i,
    /voice tool/i,
    /in the editor/i,
    /FIXED_STARTER_CHIPS/,
    /UNSUPPORTED_HELPER_LINE/,
  ];

  for (const rel of aiEditFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const pat of forbiddenCopy) {
      assert.equal(pat.test(src), false, `${rel} must not contain ${pat}`);
    }
  }
});
