import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEditSuggestionChips,
  detectUnsupportedEditRequest,
  findNarrationSafetyIssue,
  sanitizeEditIntent,
} from '../lib/edit/safety.ts';

function samplePlan() {
  return {
    v: 1,
    language: 'en',
    title: 'Sample',
    logline: 'Logline',
    format: { aspect: '9:16', durationSec: 12 },
    tone: 'warm',
    style: { look: 'Clean', palette: ['#ffffff'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 4, narration: 'Line 1', visuals: 'Sphere' },
      { id: 'b2', title: 'Body', seconds: 4, narration: 'Line 2', visuals: 'Cube' },
      { id: 'b3', title: 'Outro', seconds: 4, narration: 'Line 3', visuals: 'Ring' },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  };
}

test('detectUnsupportedEditRequest catches overlays, logos, music, SFX, and non-9:16 format requests', () => {
  assert.ok(detectUnsupportedEditRequest('Add big title text over scene 1'));
  assert.ok(detectUnsupportedEditRequest('Put our brand logo watermark in the corner'));
  assert.ok(detectUnsupportedEditRequest('Add upbeat background music'));
  assert.ok(detectUnsupportedEditRequest('Add a whoosh sound effect between scenes'));
  assert.ok(detectUnsupportedEditRequest('Export this in 16:9 widescreen'));
  assert.equal(detectUnsupportedEditRequest('Make scene 2 glow brighter'), null);
  assert.equal(detectUnsupportedEditRequest('Say the second line shorter'), null);
});

test('sanitizeEditIntent strips angle brackets and code fences', () => {
  const cleaned = sanitizeEditIntent({
    action: 'rewrite_narration',
    sceneIds: ['b2'],
    instruction: '```json\n<script>alert(1)</script>Make line 2 crisp```',
    narration: [{ beatId: 'b2', text: '<b>Crisp new line</b>' }],
    summary: 'Update <tag> line 2',
  });
  assert.equal(cleaned.instruction.includes('<'), false);
  assert.equal(cleaned.instruction.includes('```'), false);
  assert.equal(cleaned.narration?.[0]?.text, 'Crisp new line');
  assert.equal(cleaned.summary.includes('<'), false);
});

test('buildEditSuggestionChips respects safety and never returns unsupported or manual-tool prompts', () => {
  const aiConnected = buildEditSuggestionChips({
    plan: samplePlan(),
    voiceMode: 'ai',
    elevenConnected: true,
  });
  assert.equal(aiConnected.length, 3);
  assert.equal(aiConnected.some((c) => /voice|caption/i.test(c.label)), false);
  for (const c of aiConnected) {
    assert.equal(detectUnsupportedEditRequest(c.prompt), null);
  }

  const aiDisconnected = buildEditSuggestionChips({
    plan: samplePlan(),
    voiceMode: 'ai',
    elevenConnected: false,
  });
  assert.equal(aiDisconnected.length, 3);
  assert.equal(aiDisconnected.some((c) => /voice|caption/i.test(c.label)), false);

  assert.ok(findNarrationSafetyIssue('Play sound effects now'));
  assert.equal(findNarrationSafetyIssue('Fresh crisp line for scene 2.'), null);
});
