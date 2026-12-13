import test from 'node:test';
import assert from 'node:assert/strict';

import { toContentInputMode, toProjectMode } from '../lib/types.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import {
  buildSkillApplyPrompts,
  validateAndSanitizeSkillBrief,
  validatePolishedTextContent,
} from '../lib/engine/skillDirectorGuards.ts';
import { parseSkillTextSync } from '../lib/skillChunker.ts';
import { runSkillDirector } from '../services/engine/skillDirector.ts';
import {
  generateBasicFallbackProject,
  normalizeAndIsolateVideoInput,
  runCodeToVideoStudioEngine,
} from '../services/engine/index.ts';

const MOCK_CREATIVE_PLAN_JSON = JSON.stringify({
  title: 'Battery Progress',
  language: 'en',
  totalDuration: 30,
  aspect: '16:9',
  palette: ['#0b1020', '#38bdf8', '#22c55e', '#f8fafc'],
  creativeDirection: {
    visualThesis: 'Clean energy comparison with sharp statistics and crisp transitions.',
    paletteRoles: {
      background: '#0b1020',
      backgroundAlt: '#171f36',
      surface: '#1e293b',
      accent: '#38bdf8',
      accent2: '#22c55e',
      text: '#f8fafc',
      muted: '#94a3b8',
    },
    typeSystem: {
      headlineFloorRatio: 0.072,
      bodyFloorRatio: 0.042,
      captionFloorRatio: 0.034,
      numberTreatment: 'tabular-bold',
      keywordEmphasis: 'accent-highlight',
    },
    motionLanguage: {
      feel: 'crisp-editorial',
      easingFamily: 'ease-out',
      staggerSec: 0.08,
    },
    transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left'],
  },
  scenes: [
    {
      id: 'scene_1',
      label: 'Hook',
      start: 0,
      end: 10,
      narration: 'Solar stations cut outage minutes by 60% across 12 towns.',
      visualConcept: 'Solar station powering a town grid',
      primaryText: '60% Outage Drop',
      secondaryText: 'Solar stations in 12 towns',
      transition: 'crossfade',
      composition: { layout: 'hero-center' },
    },
    {
      id: 'scene_2',
      label: 'Towns',
      start: 10,
      end: 20,
      narration: 'Across 12 towns, Solar reliability surged by 60%.',
      visualConcept: 'Comparison bars showing 12 towns online',
      primaryText: '12 Towns Connected',
      secondaryText: '60% fewer outage minutes',
      transition: 'accent-wipe',
      composition: { layout: 'split-left' },
    },
    {
      id: 'scene_3',
      label: 'Future',
      start: 20,
      end: 30,
      narration: 'Solar storage keeps every town running.',
      visualConcept: 'Bright battery storage array at sunrise',
      primaryText: 'Clean Solar Future',
      secondaryText: '12 towns powered daily',
      transition: 'slide-left',
      composition: { layout: 'top-bottom' },
    },
  ],
});

const MOCK_RENDER_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, w, h);
  api.drawGlowOrb(ctx, w * 0.5, h * 0.35, S * 0.34, '#38bdf8', 0.25);
  api.drawTextBox(ctx, 'Solar 60% 12 towns', {
    x: w * 0.08,
    y: h * 0.45,
    maxWidth: w * 0.84,
    maxHeight: h * 0.25,
    fontSize: Math.round(S * 0.068),
    fontWeight: 700,
    color: '#f8fafc',
    align: 'center',
    language: state.language,
    fontFamily: 'Inter',
  });
}
`;

test('mode mapping helpers keep backward compatibility with legacy upload projects', () => {
  assert.equal(toContentInputMode('idea'), 'describe');
  assert.equal(toContentInputMode('upload'), 'describe');
  assert.equal(toContentInputMode('script'), 'script');
  assert.equal(toProjectMode('describe'), 'idea');
  assert.equal(toProjectMode('script'), 'script');
});

test('normalizeAndIsolateVideoInput & analyzeEngineInput isolate Describe and Script content strictly', () => {
  const describeIsolated = normalizeAndIsolateVideoInput({
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain how solar microgrids help rural schools.',
    scriptText: 'SECRET_SCRIPT_SHOULD_NOT_LEAK 999',
    uploadedTextContent: 'LEGACY_UPLOAD_SHOULD_NOT_LEAK',
  });
  assert.equal(describeIsolated.resolvedMode, 'idea');
  assert.equal(describeIsolated.scriptText, '');
  assert.equal(describeIsolated.uploadedTextContent, '');
  assert.match(describeIsolated.activeRawText, /solar microgrids/);

  const describeAnalysis = analyzeEngineInput({
    title: '',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain how solar microgrids help rural schools. Keep it hopeful. Mention reliability.',
    scriptText: 'SECRET_SCRIPT_SHOULD_NOT_LEAK',
    uploadedFileType: 'text',
    uploadedTextContent: 'LEGACY_UPLOAD_SHOULD_NOT_LEAK',
    duration: '30s',
  });
  assert.equal(describeAnalysis.inputMode, 'describe');
  assert.equal(describeAnalysis.isScript, false);
  assert.equal(describeAnalysis.sourceText.includes('SECRET_SCRIPT_SHOULD_NOT_LEAK'), false);
  assert.equal(describeAnalysis.sourceText.includes('LEGACY_UPLOAD_SHOULD_NOT_LEAK'), false);

  const scriptAnalysis = analyzeEngineInput({
    title: '',
    mode: 'script',
    inputMode: 'script',
    promptText: 'SECRET_DESCRIBE_SHOULD_NOT_LEAK',
    scriptText: '00:05 First we measure sunlight. 00:12 Then batteries store 40% more power.',
    duration: 'auto',
  });
  assert.equal(scriptAnalysis.inputMode, 'script');
  assert.equal(scriptAnalysis.isScript, true);
  assert.equal(scriptAnalysis.sourceText.includes('SECRET_DESCRIBE_SHOULD_NOT_LEAK'), false);
  assert.match(scriptAnalysis.sourceText, /First we measure sunlight/);
  assert.match(scriptAnalysis.sourceText, /40% more power/);

  // Legacy upload mode remains readable
  const uploadAnalysis = analyzeEngineInput({
    title: 'Legacy Upload',
    mode: 'upload',
    promptText: '',
    scriptText: '',
    uploadedFileType: 'text',
    uploadedTextContent: 'Uploaded legacy narration text for testing.',
    duration: '15s',
  });
  assert.equal(uploadAnalysis.isScript, true);
  assert.match(uploadAnalysis.sourceText, /Uploaded legacy narration text/);
});

test('Script mode Skill Director preserves original script verbatim while applying Skill direction', async () => {
  const parsed = parseSkillTextSync('sk-script', [
    {
      name: 'visual-rules.md',
      text: '# Visual Pacing\nUse bold numerals for numbers and crisp visual metaphors.',
    },
  ]);

  const applyPrompts = buildSkillApplyPrompts({
    sourceText: 'First sentence stays exact. Second sentence preserves 42% metric.',
    mode: 'script',
    language: 'en',
    skillName: 'Visual Pacing',
    sections: parsed.sections,
  });
  assert.match(applyPrompts.systemInstruction, /STRICT SCRIPT PRESERVATION/);

  // Guard rejects heavily shortened Script polishedText
  const shortAttempt = validatePolishedTextContent(
    'This is sentence one of the user script. This is sentence two of the user script with important details. This is sentence three closing it.',
    'Short summary only.',
    'script'
  );
  assert.equal(shortAttempt.ok, false);

  const validBrief = validateAndSanitizeSkillBrief({
    rawResponse: JSON.stringify({
      polishedText:
        'This is sentence one of the user script. This is sentence two of the user script with important details. This is sentence three closing it.',
      direction: {
        tone: 'Focused editorial',
        structure: 'Beat-by-beat visual proof',
        pacing: 'Match spoken cadence',
        visualNotes: 'Use clean metric callouts',
        lookHint: 'editorial',
      },
      appliedSections: ['s0'],
      howApplied: 'Mapped Skill pacing and visual cues to script.',
      fit: 'high',
      warnings: [],
    }),
    originalText:
      'This is sentence one of the user script. This is sentence two of the user script with important details. This is sentence three closing it.',
    mode: 'script',
    validSectionIds: new Set(['s0']),
  });
  assert.equal(validBrief.ok, true);

  const exactScript =
    'Line one explains the core problem clearly. Line two proves 42% faster battery charging in Dhaka.';
  const directorRes = await runSkillDirector({
    sourceText: exactScript,
    mode: 'script',
    skill: {
      id: 'sk-script',
      name: 'Visual Pacing',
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
    transport: async () => ({
      text: JSON.stringify({
        polishedText:
          'Line one explains the core problem clearly. Line two proves 42% faster battery charging in Dhaka today.',
        direction: {
          tone: 'Clear documentary',
          structure: 'Problem beat -> Stat beat',
          pacing: 'Measured narration rhythm',
          visualNotes: 'Highlight 42% stat card',
          lookHint: 'fresh',
        },
        appliedSections: ['s0'],
        howApplied: 'Applied documentary visual cues without altering script meaning.',
        fit: 'high',
        warnings: [],
      }),
      modelUsed: 'mock-flash-lite',
      usedFallback: false,
      attempts: 1,
      finishReason: 'STOP',
      usage: { prompt: 50, output: 50, thoughts: 0, total: 100 },
      raw: null,
    }),
  });

  assert.equal(directorRes.applied, true);
  assert.equal(directorRes.polishedText, exactScript);
  assert.equal(directorRes.skillBrief?.direction.lookHint, 'fresh');
});

test('runCodeToVideoStudioEngine validates active mode strictly and isolates inactive mode content across Describe, Script, and fallback', async () => {
  // 1. Describe mode active with empty promptText MUST fail even when scriptText is filled
  await assert.rejects(
    () =>
      runCodeToVideoStudioEngine({
        title: '',
        mode: 'idea',
        inputMode: 'describe',
        promptText: '   ',
        scriptText: 'Saved script text in the other tab',
        aspect: '9:16',
        duration: '15s',
        resolution: '720p',
      }),
    /Describe your video idea/i
  );

  // 2. Script mode active with empty scriptText MUST fail even when promptText is filled
  await assert.rejects(
    () =>
      runCodeToVideoStudioEngine({
        title: '',
        mode: 'script',
        inputMode: 'script',
        promptText: 'Saved idea text in the other tab',
        scriptText: '   ',
        aspect: '9:16',
        duration: '15s',
        resolution: '720p',
      }),
    /Paste your video script/i
  );

  // 3. Script mode submission with Skill + inactive Describe text never leaks Describe text
  const parsed = parseSkillTextSync('sk-mode', [
    { name: 'tone.md', text: '# Clarity\nKeep scenes crisp and visual.' },
  ]);
  const skillObj = {
    id: 'sk-mode',
    name: 'Clarity Style',
    fileNames: parsed.fileNames,
    totalBytes: parsed.totalBytes,
    totalChars: parsed.totalChars,
    sectionCount: parsed.sections.length,
    outline: parsed.outline,
    keywordIndex: parsed.keywordIndex,
    contentHash: parsed.contentHash,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const promptsSeen = [];
  const resScript = await runCodeToVideoStudioEngine({
    title: 'Battery Progress',
    mode: 'script',
    inputMode: 'script',
    promptText: 'INACTIVE_DESCRIBE_TEXT_MUST_NOT_APPEAR',
    scriptText: 'Solar stations cut outage minutes by 60% across 12 towns.',
    aspect: '16:9',
    duration: '30s',
    resolution: '1080p',
    backupEnabled: false,
    forceRestart: true,
    skill: {
      skill: skillObj,
      loadSections: async () => parsed.sections,
    },
    transport: async (prompt, opts) => {
      promptsSeen.push(`${opts?.systemInstruction || ''}\n${prompt}`);
      if (prompt.includes('Return ONLY the validated Skill Brief JSON')) {
        return {
          text: JSON.stringify({
            polishedText: 'Solar stations cut outage minutes by 60% across 12 towns.',
            direction: {
              tone: 'Informative',
              structure: 'Hook stat -> Breakdown -> Close',
              pacing: 'Steady',
              visualNotes: 'Use stat and map-style comparison',
              lookHint: 'fresh',
            },
            appliedSections: ['s0'],
            howApplied: 'Applied Clarity Style direction.',
            fit: 'high',
            warnings: [],
          }),
          modelUsed: 'mock-flash-lite',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 60, output: 50, thoughts: 0, total: 110 },
          raw: null,
        };
      }
      const text = opts?.responseMimeType === 'application/json'
        ? MOCK_CREATIVE_PLAN_JSON
        : MOCK_RENDER_CODE;
      return {
        text,
        modelUsed: 'mock-flash-lite',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 90, output: 110, thoughts: 0, total: 200 },
        raw: null,
      };
    },
  });

  assert.equal(promptsSeen.some((p) => p.includes('INACTIVE_DESCRIBE_TEXT_MUST_NOT_APPEAR')), false);
  assert.ok(promptsSeen.some((p) => p.includes('SCRIPT MODE')));
  assert.ok(promptsSeen.some((p) => p.includes('<SKILL_DIRECTION>')));
  assert.equal(resScript.videoCode.meta.aspect, '16:9');
  assert.equal(resScript.videoCode.meta.width, 1920);
  assert.equal(resScript.videoCode.meta.height, 1080);

  // 4. Describe mode fallback also isolates inactive Script text
  const fallbackRes = await generateBasicFallbackProject({
    title: 'Quick Topic',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Three habits for deeper morning focus',
    scriptText: 'INACTIVE_SCRIPT_FOR_FALLBACK',
    aspect: '4:5',
    duration: '15s',
    resolution: '720p',
  });
  assert.equal(fallbackRes.sceneDoc.meta.aspect, '4:5');
  assert.equal(
    JSON.stringify(fallbackRes.sceneDoc).includes('INACTIVE_SCRIPT_FOR_FALLBACK'),
    false
  );
});
