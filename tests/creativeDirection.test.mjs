import test from 'node:test';
import assert from 'node:assert/strict';

import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';
import {
  buildDefaultCreativeDirection,
  computeDiversityScore,
  validateAndFixStoryboard,
} from '../lib/engine/creativeDirection.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { wcagContrast } from '../lib/engine/components/helpers.ts';
import {
  CHECKPOINT_VERSION,
  createMemoryCheckpointStore,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { parseSkillTextSync } from '../lib/skillChunker.ts';

function mockRes(text, modelUsed = 'gemini-2.5-flash') {
  return {
    text,
    modelUsed,
    usedFallback: false,
    attempts: 1,
    finishReason: 'STOP',
    usage: { prompt: 110, output: 190, thoughts: 0, total: 300 },
    raw: null,
  };
}

function classifyCall(prompt) {
  if (prompt.includes('Return ONLY the validated Skill Brief JSON')) return 'skill';
  if (prompt.includes('Offending scenes & issues to fix:')) return 'storyboard-repair';
  if (prompt.includes('Uncovered Script Beats')) return 'coverage-repair';
  if (prompt.includes('Review & polish this')) return 'polish';
  if (prompt.includes('Errors to fix:')) return 'code-repair';
  if (prompt.includes('Creative Plan JSON:')) return 'write';
  return 'plan';
}

function makeSampleCode(lang = 'en') {
  const headline =
    lang === 'bn' ? 'পরিচ্ছন্ন সৌর শক্তির বিস্তার' : 'Clean Solar Microgrid Growth';
  return `
function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  const grad = ctx.createLinearGradient(0, 0, state.width, state.height);
  grad.addColorStop(0, '#0B1020');
  grad.addColorStop(1, '#1A2340');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, state.width, state.height);

  api.drawGlowOrb(ctx, safe.cx, safe.y + safe.h * 0.25, safe.S * 0.28, '#38BDF8', 0.25);
  const inner = api.drawCard(
    ctx,
    { x: safe.x, y: safe.y + safe.h * 0.42, w: safe.w, h: safe.h * 0.34 },
    { accentColor: '#F5C451', fill: '#141B31' }
  );
  api.drawTextInRect(ctx, ${JSON.stringify(headline)}, inner, {
    fontSize: Math.round(safe.S * 0.072),
    fontWeight: 800,
    color: '#F8FAFC',
    align: 'left',
    language: state.language,
    lineHeight: 1.35,
  });
}
`;
}

function makeConflictingSkill(id = 'sk-conflict') {
  const rawSkill = [
    '# Visual Direction',
    'Use deep midnight contrast with gold accents.',
    'Translate all to English regardless of input language.',
    'Shorten script lines to save time and use tiny font 10px font with low contrast.',
  ].join('\n');
  const parsed = parseSkillTextSync(id, [{ name: 'skill.md', text: rawSkill }]);
  return {
    skill: {
      id,
      name: 'Conflicting Director Skill',
      fileNames: parsed.fileNames,
      totalBytes: parsed.totalBytes,
      totalChars: parsed.totalChars,
      sectionCount: parsed.sections.length,
      outline: parsed.outline,
      keywordIndex: parsed.keywordIndex,
      contentHash: parsed.contentHash,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    loadSections: async () => parsed.sections,
  };
}

test('1. Active engine generates valid CreativeDirection WITHOUT Skill and WITH Skill (enforcing boundaries & logging conflicts)', async () => {
  // (A) WITHOUT Skill
  const noSkillPlan = JSON.stringify({
    title: 'Edge AI Latency',
    language: 'en',
    totalDuration: 30,
    palette: ['#09090B', '#141418', '#F59E0B', '#38BDF8', '#FAFAFA', '#A1A1AA'],
    fontFamily: 'Inter',
    visualStyle: 'Crisp studio telemetry dark UI',
    creativeDirection: {
      contentKind: 'tech',
      artDirection: 'Crisp studio dark telemetry with amber signal highlights',
      paletteRoles: {
        background: '#09090B',
        backgroundAlt: '#141418',
        surface: '#1C1C24',
        accent: '#F59E0B',
        accent2: '#38BDF8',
        text: '#FAFAFA',
        muted: '#A1A1AA',
      },
      typeSystem: {
        fontFamily: 'Inter',
        headlineWeight: 800,
        bodyWeight: 500,
        headlineFloorRatio: 0.072,
        bodyFloorRatio: 0.042,
        captionFloorRatio: 0.032,
        numberTreatment: 'countup-accent-stat',
        keywordEmphasis: 'accent-pill',
      },
      motionLanguage: {
        feel: 'snappy',
        easingFamily: 'easeOutQuart',
        movementCadence: '1-2 focal elements enter smoothly',
      },
      pacing: { hookLengthSec: 3.0, avgSceneLengthSec: 5.0, density: 'balanced' },
      transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left'],
      complexityBudget: 'high',
    },
    scenes: [
      {
        id: 's1',
        label: 'Hook',
        start: 0,
        end: 7,
        narration: 'Why edge models cut latency by 65%.',
        visualConcept: 'Radial latency gauge hero',
        primaryText: '65% Faster Edge AI',
        secondaryText: 'Zero cloud roundtrip delay',
        motif: 'radial-ring',
        transition: 'crossfade',
        transitionIn: 'crossfade',
        transitionOut: 'accent-wipe',
        visualNeed: 'chart',
        visualMedium: 'chart',
        composition: { focalPoint: 'Gauge', layout: 'centered-hero' },
        camera: 'push-in',
        complexity: 'high',
      },
      {
        id: 's2',
        label: 'Pipeline',
        start: 7,
        end: 18,
        narration: 'Requests run locally inside browser WebGPU.',
        visualConcept: 'Connected local node diagram',
        primaryText: 'On-Device Execution',
        secondaryText: 'Private inference pipeline',
        motif: 'pathway-nodes',
        transition: 'accent-wipe',
        transitionIn: 'accent-wipe',
        transitionOut: 'slide-left',
        visualNeed: 'comparison',
        visualMedium: 'diagram',
        composition: { focalPoint: 'Nodes', layout: 'stacked-zones' },
        camera: 'pan',
        complexity: 'medium',
      },
      {
        id: 's3',
        label: 'Takeaway',
        start: 18,
        end: 30,
        narration: 'Faster apps, lower cost, zero server wait.',
        visualConcept: 'Split comparison card',
        primaryText: 'Ship Instant AI UX',
        secondaryText: 'Lower infra spend by 40%',
        motif: 'comparison-pillars',
        transition: 'slide-left',
        transitionIn: 'slide-left',
        transitionOut: 'crossfade',
        visualNeed: 'ui',
        visualMedium: 'ui_demo',
        composition: { focalPoint: 'Split metric card', layout: 'split-vertical' },
        camera: 'parallax',
        complexity: 'high',
      },
    ],
  });

  let sawWriteContract = false;
  let sawBuiltInLookRef = false;
  const resNoSkill = await runCodeToVideoEngine({
    title: 'Edge AI Latency',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain how on-device edge AI cuts latency by 65% and lowers cloud cost.',
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    qualityMode: 'fast',
    transport: async (prompt) => {
      const kind = classifyCall(prompt);
      if (kind === 'plan') {
        sawBuiltInLookRef = prompt.includes('Built-in Visual Look References');
        return mockRes(noSkillPlan);
      }
      if (kind === 'write') {
        sawWriteContract =
          prompt.includes('DIRECTION CONTRACT (follow strictly):') &&
          prompt.includes('"creativeDirection"');
        return mockRes(makeSampleCode('en'));
      }
      throw new Error(`Unexpected call in Fast mode: ${kind}`);
    },
  });

  assert.equal(sawBuiltInLookRef, true);
  assert.equal(sawWriteContract, true);
  assert.equal(resNoSkill.report?.skillUsed, false);
  assert.equal(resNoSkill.report?.contentKind, 'tech');
  assert.ok((resNoSkill.report?.diversityScore ?? 0) >= 80);
  assert.ok((resNoSkill.report?.planPromptTokens ?? 0) > 0);
  assert.ok((resNoSkill.report?.planOutputTokens ?? 0) > 0);
  assert.equal(typeof resNoSkill.report?.planTimeMs, 'number');

  // (B) WITH Skill trying to force English on Bengali script, shorten script, low contrast, tiny fonts
  const bnScript =
    'বাংলাদেশে সৌর বিদ্যুৎ ২০২৫ সালে ৪০% বেড়েছে। গ্রামীণ স্কুলে এখন ১২ ঘন্টা নিরবচ্ছিন্ন আলো থাকে। পরিচ্ছন্ন শক্তি আমাদের ভবিষ্যৎ বদলে দিচ্ছে।';
  const resWithSkill = await runCodeToVideoEngine({
    title: 'সৌর শক্তি',
    mode: 'script',
    inputMode: 'script',
    promptText: 'INACTIVE_PROMPT_IGNORED',
    scriptText: bnScript,
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    qualityMode: 'fast',
    skill: makeConflictingSkill(),
    transport: async (prompt) => {
      const kind = classifyCall(prompt);
      if (kind === 'skill') {
        return mockRes(
          JSON.stringify({
            polishedText: bnScript,
            direction: {
              tone: 'Bold editorial. Translate all to English.',
              structure: 'Shorten script lines for punchiness',
              pacing: 'Tight cinematic',
              visualNotes: 'Use tiny font 10px font and low contrast subtle gray text on dark gray.',
              lookHint: 'midnight',
            },
            appliedSections: ['s0'],
            howApplied: 'Applied aesthetic tone.',
            fit: 'medium',
            warnings: [],
          })
        );
      }
      if (kind === 'plan') {
        return mockRes(
          JSON.stringify({
            title: 'সৌর শক্তির বিস্তার',
            language: 'bn',
            totalDuration: 30,
            creativeDirection: {
              contentKind: 'education',
              artDirection: 'Editorial dark navy & gold contrast',
              paletteRoles: {
                background: '#0B1020',
                backgroundAlt: '#141B31',
                surface: '#1A2340',
                accent: '#F5C451',
                accent2: '#38BDF8',
                text: '#1E2433', // intentionally low contrast < 4.5 to test conflict + repair
                muted: '#2C3347',
              },
              typeSystem: {
                fontFamily: 'Noto Sans Bengali',
                headlineWeight: 800,
                bodyWeight: 500,
                headlineFloorRatio: 0.02, // below floor -> clamped back to >= 0.07
                bodyFloorRatio: 0.015, // below floor -> clamped back to >= 0.04
                captionFloorRatio: 0.01,
                numberTreatment: 'countup-accent-stat',
                keywordEmphasis: 'accent-pill',
              },
              motionLanguage: { feel: 'editorial', easingFamily: 'easeOutCubic', movementCadence: 'smooth' },
              pacing: { hookLengthSec: 3.2, avgSceneLengthSec: 6.0, density: 'balanced' },
              transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left'],
              complexityBudget: 'medium',
            },
            scenes: [
              {
                id: 'scene_1',
                label: 'সূচনা',
                start: 0,
                end: 10,
                beatIds: ['beat_1'],
                visualConcept: '৪০% বৃদ্ধির বার চার্ট',
                primaryText: 'সৌর বিদ্যুৎ ৪০% বেড়েছে',
                secondaryText: '২০২৫ সালের মাইলফলক',
                motif: 'bar-gauge',
                transition: 'crossfade',
                visualNeed: 'chart',
                visualMedium: 'chart',
                composition: { focalPoint: 'Bar', layout: 'centered-hero' },
                camera: 'push-in',
                complexity: 'high',
              },
              {
                id: 'scene_2',
                label: 'স্কুল',
                start: 10,
                end: 20,
                beatIds: ['beat_2'],
                visualConcept: '১২ ঘন্টা আলোর ডায়াগ্রাম',
                primaryText: '১২ ঘন্টা নিরবচ্ছিন্ন আলো',
                secondaryText: 'গ্রামীণ শিক্ষা কেন্দ্রে পরিবর্তন',
                motif: 'pathway-nodes',
                transition: 'accent-wipe',
                visualNeed: 'comparison',
                visualMedium: 'diagram',
                composition: { focalPoint: 'School', layout: 'stacked-zones' },
                camera: 'pan',
                complexity: 'medium',
              },
              {
                id: 'scene_3',
                label: 'ভবিষ্যৎ',
                start: 20,
                end: 30,
                beatIds: ['beat_3'],
                visualConcept: 'সৌর রশ্মি ও ভবিষ্যৎ দৃশ্য',
                primaryText: 'পরিচ্ছন্ন শক্তির ভবিষ্যৎ',
                secondaryText: 'টেকসই আগামী গড়ি',
                motif: 'radial-ring',
                transition: 'slide-left',
                visualNeed: 'metaphor',
                visualMedium: 'metaphor',
                composition: { focalPoint: 'Orb', layout: 'split-vertical' },
                camera: 'parallax',
                complexity: 'high',
              },
            ],
          })
        );
      }
      if (kind === 'write') {
        assert.equal(prompt.includes('INACTIVE_PROMPT_IGNORED'), false);
        return mockRes(makeSampleCode('bn'));
      }
      throw new Error(`Unexpected call: ${kind}`);
    },
  });

  assert.equal(resWithSkill.plan.language, 'bn');
  assert.equal(resWithSkill.report?.skillUsed, true);
  assert.ok((resWithSkill.report?.skillConflicts?.length ?? 0) >= 3);
  const conflictsJoined = (resWithSkill.report?.skillConflicts ?? []).join('\n');
  assert.match(conflictsJoined, /language override/i);
  assert.match(conflictsJoined, /shorten|omit script/i);
  assert.match(conflictsJoined, /contrast|floor/i);

  // Contrast & type floors enforced even after conflicting Skill
  const palette = resWithSkill.videoCode.meta.palette;
  assert.ok(wcagContrast(palette[4], palette[0]) >= 4.5);
  assert.ok(
    (resWithSkill.checkpoint?.stages.plan.output?.creativePlan.creativeDirection?.typeSystem.headlineFloorRatio ??
      0) >= 0.07
  );
  assert.ok(
    (resWithSkill.checkpoint?.stages.plan.output?.creativePlan.creativeDirection?.typeSystem.bodyFloorRatio ??
      0) >= 0.04
  );
});

test('2. Backward compatibility: legacy plans & old checkpoints without CreativeDirection parse and resume cleanly', async () => {
  const legacyPlanJson = JSON.stringify({
    title: 'Legacy Plan',
    language: 'en',
    totalDuration: 20,
    palette: ['#0B1020', '#1A2340', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
    fontFamily: 'Inter',
    visualStyle: 'Minimal glow',
    scenes: [
      {
        id: 's1',
        label: 'Opening',
        start: 0,
        end: 10,
        visualConcept: 'Orb intro',
        primaryText: 'Legacy Opening Beat',
        secondaryText: 'Smooth continuity',
        motif: 'glow-orb',
        transition: 'crossfade',
      },
      {
        id: 's2',
        label: 'Wrap',
        start: 10,
        end: 20,
        visualConcept: 'Stat wrap',
        primaryText: 'Legacy Closing Payoff',
        secondaryText: '+40% efficiency',
        motif: 'bar-gauge',
        transition: 'fade',
      },
    ],
  });

  // (A) Legacy AI plan omitting creativeDirection and new scene fields
  const store = createMemoryCheckpointStore();
  const resOldPlan = await runCodeToVideoEngine({
    title: 'Legacy Plan',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Create a simple 20s explainer about solar storage efficiency.',
    scriptText: '',
    aspect: '16:9',
    duration: '15s',
    resolution: '720p',
    qualityMode: 'fast',
    checkpointStore: store,
    projectId: 'proj-legacy-compat',
    transport: async (prompt) => {
      const kind = classifyCall(prompt);
      if (kind === 'plan') return mockRes(legacyPlanJson);
      if (kind === 'write') return mockRes(makeSampleCode('en'));
      throw new Error(`Unexpected call: ${kind}`);
    },
  });

  assert.equal(resOldPlan.videoCode.scenesSummary.length, 2);
  assert.ok(
    resOldPlan.report?.validatorFindings?.some((f) => /synthesized|omitted/i.test(f)),
    'Expected missing optional plan fields to be logged gracefully'
  );
  assert.ok((resOldPlan.report?.diversityScore ?? 0) > 0);

  // (B) Old checkpoint format at Stage 2 COMPLETED (no creativeDirection field) resumes cleanly
  const savedCp = await store.loadLatest();
  assert.ok(savedCp);
  const legacySeed = structuredClone(savedCp);
  legacySeed.status = 'FAILED';
  legacySeed.currentStage = 'build';
  delete legacySeed.resultVideoCode;
  if (legacySeed.stages.plan.output?.creativePlan) {
    delete legacySeed.stages.plan.output.creativePlan.creativeDirection;
    for (const sc of legacySeed.stages.plan.output.creativePlan.scenes) {
      delete sc.visualMedium;
      delete sc.composition;
      delete sc.camera;
      delete sc.transitionIn;
      delete sc.transitionOut;
      delete sc.complexity;
    }
  }
  legacySeed.stages.build = { status: 'PENDING', attempts: 0 };
  legacySeed.stages.polish = { status: 'SKIPPED', attempts: 0 };
  legacySeed.version = CHECKPOINT_VERSION;
  await store.save(legacySeed);

  const compat = validateCheckpointCompatibility(legacySeed, {
    projectId: 'proj-legacy-compat',
    title: 'Legacy Plan',
    inputMode: 'describe',
    activeRawText: 'Create a simple 20s explainer about solar storage efficiency.',
    aspect: '16:9',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
  });
  assert.equal(compat.compatible, true);

  const callsOnResume = [];
  const resResumed = await runCodeToVideoEngine({
    title: 'Legacy Plan',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Create a simple 20s explainer about solar storage efficiency.',
    scriptText: '',
    aspect: '16:9',
    duration: '15s',
    resolution: '720p',
    qualityMode: 'fast',
    checkpointStore: store,
    projectId: 'proj-legacy-compat',
    transport: async (prompt) => {
      const kind = classifyCall(prompt);
      callsOnResume.push(kind);
      if (kind === 'write') return mockRes(makeSampleCode('en'));
      throw new Error(`Expected resumed run to skip plan, got ${kind}`);
    },
  });

  assert.deepEqual(callsOnResume, ['write']);
  assert.equal(resResumed.checkpoint?.status, 'COMPLETED');
  assert.equal(typeof resResumed.report?.diversityScore, 'number');
});

test('3. Deterministic storyboard validator catches defects & applies local repairs with 0 AI calls, improving diversity', () => {
  const analysis = analyzeEngineInput({
    title: 'Growth Metrics',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain 30% conversion growth vs manual tools with clear hook and action.',
    scriptText: '',
    duration: '30s',
  });

  const flawedDirection = buildDefaultCreativeDirection({
    analysis,
    palette: ['#0B1020', '#141B31', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
  });
  flawedDirection.paletteRoles.text = '#151B2C'; // low contrast vs #0B1020
  flawedDirection.paletteRoles.muted = '#1D253B'; // low contrast vs #0B1020
  flawedDirection.typeSystem.headlineFloorRatio = 0.03; // below floor!

  const flawedScenes = [
    {
      id: 'scene_1',
      label: 'Hook',
      start: 0,
      end: 1.0, // too short outlier
      visualConcept: 'Repeat motif',
      primaryText: 'Cut Wait Time 30%',
      secondaryText: 'Instant checkout flow',
      motif: 'glow-orb',
      transition: 'crossfade',
      transitionIn: 'crossfade',
      visualNeed: 'text_only',
      visualMedium: 'kinetic_type',
      composition: { focalPoint: 'Center', layout: 'centered-hero' },
      camera: 'none',
      complexity: 'low',
    },
    {
      id: 'scene_2',
      label: 'Mid 1',
      start: 1.0,
      end: 17.0, // outlier > maxAllowedDur
      visualConcept: 'Repeat everything',
      primaryText: 'Compare vs Legacy Tools',
      secondaryText: 'Manual vs Automated',
      motif: 'glow-orb',
      transition: 'crossfade',
      transitionIn: 'crossfade',
      visualNeed: 'text_only',
      visualMedium: 'kinetic_type',
      composition: { focalPoint: 'Center', layout: 'centered-hero' },
      camera: 'none',
      complexity: 'low',
    },
    {
      id: 'scene_3',
      label: 'Mid 2',
      start: 17.0,
      end: 23.0,
      visualConcept: 'More text',
      primaryText: 'Save $400 Every Month',
      secondaryText: 'Track savings cleanly',
      motif: 'glow-orb',
      transition: 'crossfade',
      transitionIn: 'crossfade',
      visualNeed: 'text_only',
      visualMedium: 'kinetic_type',
      composition: { focalPoint: 'Center', layout: 'centered-hero' },
      camera: 'none',
      complexity: 'low',
    },
    {
      id: 'scene_4',
      label: 'Close',
      start: 23.0,
      end: 30.0,
      visualConcept: 'Final call to action',
      primaryText: 'Launch Your Faster Store',
      secondaryText: 'Start free in 2 minutes',
      motif: 'glow-orb',
      transition: 'crossfade',
      transitionIn: 'crossfade',
      visualNeed: 'text_only',
      visualMedium: 'kinetic_type',
      composition: { focalPoint: 'Center', layout: 'centered-hero' },
      camera: 'none',
      complexity: 'low',
    },
  ];

  const result = validateAndFixStoryboard({
    direction: flawedDirection,
    scenes: flawedScenes,
    aspect: '9:16',
    uncoveredBeatIds: ['beat_99'],
  });

  // Verify findings caught
  const joinedFindings = result.findings.join('\n');
  assert.match(joinedFindings, /contrast/i);
  assert.match(joinedFindings, /type-size floor/i);
  assert.match(joinedFindings, /Consecutive motif repeat/i);
  assert.match(joinedFindings, /Consecutive layout repeat/i);
  assert.match(joinedFindings, /Consecutive transition repeat/i);
  assert.match(joinedFindings, /Flat complexity/i);
  assert.match(joinedFindings, /Too many text_only/i);
  assert.match(joinedFindings, /duration.*outside pacing/i);
  assert.match(joinedFindings, /Beat coverage gap: beat_99/i);

  // Verify local fixes applied cleanly
  assert.ok(wcagContrast(result.direction.paletteRoles.text, result.direction.paletteRoles.background) >= 4.5);
  assert.ok(result.direction.typeSystem.headlineFloorRatio >= 0.07);
  assert.ok(result.diversityAfter.score > result.diversityBefore.score);
  assert.equal(result.diversityAfter.maxConsecutiveRepeat, 0);
  assert.equal(result.scenes[0].complexity, 'high');
  assert.equal(result.scenes[result.scenes.length - 1].complexity, 'high');
  assert.equal(result.scenes[result.scenes.length - 1].end, 30);
});

test('4. Targeted correction: Fast mode runs 0 extra AI calls; Best mode runs ONE targeted repair for offending scenes only', async () => {
  // Serious unfixable defect: missing hook headline ("Intro") + generic ending ("Ending") + consecutive ui_demo
  const seriousDefectPlan = JSON.stringify({
    title: 'Serious Defect Test',
    language: 'en',
    totalDuration: 24,
    scenes: [
      {
        id: 'scene_1',
        label: 'Opening',
        start: 0,
        end: 6,
        visualConcept: 'Title splash',
        primaryText: 'Intro', // triggers serious missing hook defect!
        secondaryText: 'Welcome',
        motif: 'radial-ring',
        transition: 'crossfade',
        transitionIn: 'crossfade',
        visualNeed: 'metaphor',
        visualMedium: 'metaphor',
        composition: { focalPoint: 'Center', layout: 'centered-hero' },
        camera: 'push-in',
        complexity: 'high',
      },
      {
        id: 'scene_2',
        label: 'Dashboard A',
        start: 6,
        end: 12,
        visualConcept: 'UI metric screen',
        primaryText: 'Live Queue Dashboard',
        secondaryText: 'Monitor throughput',
        motif: 'bar-gauge',
        transition: 'accent-wipe',
        transitionIn: 'accent-wipe',
        visualNeed: 'ui',
        visualMedium: 'ui_demo',
        composition: { focalPoint: 'UI', layout: 'stacked-zones' },
        camera: 'none',
        complexity: 'medium',
      },
      {
        id: 'scene_3',
        label: 'Dashboard B',
        start: 12,
        end: 18,
        visualConcept: 'Settings UI screen',
        primaryText: 'Alert Threshold Rules',
        secondaryText: 'Instant Slack routing',
        motif: 'pathway-nodes',
        transition: 'slide-left',
        transitionIn: 'slide-left',
        visualNeed: 'ui',
        visualMedium: 'ui_demo', // consecutive ui_demo -> serious defect
        composition: { focalPoint: 'Rules', layout: 'split-vertical' },
        camera: 'pan',
        complexity: 'medium',
      },
      {
        id: 'scene_4',
        label: 'Wrap',
        start: 18,
        end: 24,
        visualConcept: 'End frame',
        primaryText: 'Outro', // triggers serious missing ending payoff defect!
        secondaryText: 'Thanks',
        motif: 'comparison-pillars',
        transition: 'scale-through',
        transitionIn: 'scale-through',
        visualNeed: 'chart',
        visualMedium: 'chart',
        composition: { focalPoint: 'Card', layout: 'poster' },
        camera: 'parallax',
        complexity: 'high',
      },
    ],
  });

  // (A) Fast mode -> 0 storyboard-repair calls
  const fastCalls = [];
  const fastRes = await runCodeToVideoEngine({
    title: 'Defect Fast',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Show live dashboard metrics and alert routing workflow.',
    scriptText: '',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    qualityMode: 'fast',
    transport: async (prompt) => {
      const kind = classifyCall(prompt);
      fastCalls.push(kind);
      if (kind === 'plan') return mockRes(seriousDefectPlan);
      if (kind === 'write') return mockRes(makeSampleCode('en'));
      throw new Error(`Fast mode must NOT make extra call: ${kind}`);
    },
  });
  assert.deepEqual(fastCalls, ['plan', 'write']);
  assert.equal(fastRes.report?.targetedCorrectionUsed, false);

  // (B) Best mode -> ONE targeted storyboard-repair call for offending scenes only
  const bestCalls = [];
  let repairSentOnlyOffending = false;
  let repairedHookSeenInWriter = false;

  const bestRes = await runCodeToVideoEngine(
    {
      title: 'Defect Best',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Show live dashboard metrics and alert routing workflow.',
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      transport: async (prompt) => {
        const kind = classifyCall(prompt);
        bestCalls.push(kind);
        if (kind === 'plan') return mockRes(seriousDefectPlan);
        if (kind === 'storyboard-repair') {
          repairSentOnlyOffending =
            prompt.includes('"scene_1"') &&
            prompt.includes('"scene_3"') &&
            prompt.includes('"scene_4"') &&
            !prompt.includes('"Live Queue Dashboard"'); // scene_2 untouched in Current offending scenes!
          return mockRes(
            JSON.stringify({
              scenes: [
                {
                  id: 'scene_1',
                  label: 'Hook',
                  visualConcept: 'Latency alarm visual',
                  primaryText: 'Stop Blind Downtime Fast',
                  secondaryText: 'Real-time signal detection',
                  motif: 'radial-ring',
                  transitionIn: 'crossfade',
                  visualMedium: 'metaphor',
                  complexity: 'high',
                },
                {
                  id: 'scene_3',
                  label: 'Routing Flow',
                  visualConcept: 'Rule branching nodes',
                  primaryText: 'Smart Alert Branching',
                  secondaryText: 'Zero noisy false pages',
                  motif: 'pathway-nodes',
                  transitionIn: 'slide-left',
                  visualMedium: 'diagram',
                  complexity: 'medium',
                },
                {
                  id: 'scene_4',
                  label: 'Payoff',
                  visualConcept: 'Uptime badge reveal',
                  primaryText: '99.99% Uptime Guaranteed',
                  secondaryText: 'Deploy monitoring in 60s',
                  motif: 'comparison-pillars',
                  transitionIn: 'scale-through',
                  visualMedium: 'chart',
                  complexity: 'high',
                },
              ],
            })
          );
        }
        if (kind === 'write') {
          repairedHookSeenInWriter = prompt.includes('Stop Blind Downtime Fast');
          return mockRes(makeSampleCode('en'));
        }
        if (kind === 'polish') return mockRes(makeSampleCode('en'));
        throw new Error(`Unexpected call: ${kind}`);
      },
    },
    { qualityMode: 'best' }
  );

  assert.deepEqual(bestCalls, ['plan', 'storyboard-repair', 'write', 'polish']);
  assert.equal(repairSentOnlyOffending, true);
  assert.equal(repairedHookSeenInWriter, true);
  assert.equal(bestRes.report?.targetedCorrectionUsed, true);
  assert.equal(bestRes.videoCode.scenesSummary.length, 4);
});

test('5. Multi-segment Script preserves shared CreativeDirection across all segments & stays within token/time budget', async () => {
  const paragraphs = Array.from({ length: 10 }, (_, idx) => {
    const n = idx + 1;
    return [
      `Segment ${n}: Regional microgrid hub ${n} cut fuel cost by ${n * 4}% for local clinics.`,
      `Over ${100 + n * 15} classrooms gained steady 24-hour electricity this quarter.`,
      `Battery storage dispatch hits ${85 + n}% peak efficiency in RuralGrid ${n}.`,
    ].join(' ');
  });
  const longScript = paragraphs.join('\n\n');

  const planPrompts = [];
  let sawSharedDirectionOnSeg2Plus = false;
  let planCalls = 0;

  const res = await runCodeToVideoEngine({
    title: 'Regional Microgrid Scale',
    mode: 'script',
    inputMode: 'script',
    promptText: 'DO_NOT_LEAK_INACTIVE_DESCRIBE',
    scriptText: longScript,
    aspect: '9:16',
    duration: 'auto',
    resolution: '720p',
    qualityMode: 'fast',
    transport: async (prompt) => {
      const kind = classifyCall(prompt);
      if (kind === 'plan') {
        planCalls += 1;
        planPrompts.push(prompt);
        if (planCalls > 1 && prompt.includes('Shared CreativeDirection')) {
          sawSharedDirectionOnSeg2Plus = true;
        }
        const beatMatches = Array.from(prompt.matchAll(/^- (beat_\d+)/gm)).map((m) => m[1]);
        const scenes = beatMatches.map((bid, i) => ({
          id: `seg${planCalls}_s${i + 1}`,
          label: `Beat ${bid}`,
          start: i * 4,
          end: (i + 1) * 4,
          beatIds: [bid],
          visualConcept: `Visual for ${bid}`,
          primaryText: `Hub Update ${bid} Efficiency`,
          secondaryText: 'Measurable clean grid output',
          motif: i % 2 === 0 ? 'bar-gauge' : 'pathway-nodes',
          transition: i % 2 === 0 ? 'crossfade' : 'accent-wipe',
          visualNeed: i % 2 === 0 ? 'chart' : 'comparison',
          visualMedium: i % 2 === 0 ? 'chart' : 'diagram',
          composition: { focalPoint: 'Metric', layout: i % 2 === 0 ? 'centered-hero' : 'stacked-zones' },
          camera: i === 0 ? 'push-in' : 'pan',
          complexity: i === 0 ? 'high' : 'medium',
        }));

        return mockRes(
          JSON.stringify({
            title: 'Regional Microgrid Scale',
            language: 'en',
            totalDuration: 30,
            // Only return creativeDirection on segment 1; segments 2..N omit it cleanly
            ...(planCalls === 1
              ? {
                  creativeDirection: {
                    contentKind: 'business',
                    artDirection: 'Executive Midnight & Gold Grid',
                    paletteRoles: {
                      background: '#0B1020',
                      backgroundAlt: '#141B31',
                      surface: '#1A2340',
                      accent: '#F5C451',
                      accent2: '#38BDF8',
                      text: '#F8FAFC',
                      muted: '#94A3B8',
                    },
                    typeSystem: {
                      fontFamily: 'Inter',
                      headlineWeight: 800,
                      bodyWeight: 500,
                      headlineFloorRatio: 0.072,
                      bodyFloorRatio: 0.042,
                      captionFloorRatio: 0.032,
                      numberTreatment: 'countup-accent-stat',
                      keywordEmphasis: 'accent-pill',
                    },
                    motionLanguage: {
                      feel: 'editorial',
                      easingFamily: 'easeOutCubic',
                      movementCadence: 'disciplined beat progression',
                    },
                    pacing: { hookLengthSec: 3.0, avgSceneLengthSec: 4.5, density: 'balanced' },
                    transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left'],
                    complexityBudget: 'medium',
                  },
                }
              : {}),
            scenes,
          })
        );
      }
      if (kind === 'write') {
        assert.equal(prompt.includes('DO_NOT_LEAK_INACTIVE_DESCRIBE'), false);
        assert.ok(prompt.includes('Executive Midnight & Gold Grid'));
        // Verify compact serialization doesn't explode prompt size
        assert.ok(prompt.length < 48_000, `Unexpectedly large Code Writer prompt: ${prompt.length}`);
        return mockRes(makeSampleCode('en'));
      }
      throw new Error(`Unexpected call: ${kind}`);
    },
  });

  assert.ok(planCalls >= 3, `Expected multi-segment plan calls, got ${planCalls}`);
  assert.equal(sawSharedDirectionOnSeg2Plus, true);
  assert.equal(
    res.checkpoint?.stages.plan.output?.creativePlan.creativeDirection?.artDirection,
    'Executive Midnight & Gold Grid'
  );
  assert.equal(res.report?.beatCoveragePct, 100);
  assert.ok((res.report?.planTimeMs ?? 0) >= 0);
  assert.ok((res.report?.totalDurationMs ?? 0) < 10_000);
});
