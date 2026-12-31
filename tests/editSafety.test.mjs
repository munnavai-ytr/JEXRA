import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectUnsupportedEditRequest,
  findNarrationSafetyIssue,
  sanitizeEditIntent,
} from '../lib/edit/safety.ts';

test('detectUnsupportedEditRequest catches overlays, logos, music, SFX, and non-9:16 format requests while allowing captions and voice', () => {
  assert.ok(detectUnsupportedEditRequest('Add big title text over scene 1'));
  assert.ok(detectUnsupportedEditRequest('Put our brand logo watermark in the corner'));
  assert.ok(detectUnsupportedEditRequest('Add upbeat background music'));
  assert.ok(detectUnsupportedEditRequest('Add a whoosh sound effect between scenes'));
  assert.ok(detectUnsupportedEditRequest('Export this in 16:9 widescreen'));
  assert.equal(detectUnsupportedEditRequest('Make scene 2 glow brighter'), null);
  assert.equal(detectUnsupportedEditRequest('Say the second line shorter'), null);
  assert.equal(detectUnsupportedEditRequest('Make captions yellow with bounce animation'), null);
  assert.equal(detectUnsupportedEditRequest('Make the voice softer and fade out gently'), null);
});

test('sanitizeEditIntent strips angle brackets, fences, and caps thinking/plan/ideas/language cleanly', () => {
  const cleaned = sanitizeEditIntent({
    action: 'rewrite_narration',
    sceneIds: ['b2'],
    instruction: '```json\n<script>alert(1)</script>Make line 2 crisp```',
    narration: [{ beatId: 'b2', text: '<b>Crisp new line</b>' }],
    summary: 'Update <tag> line 2',
    understanding: 'I got it — <b>shortening scene 2</b> line.',
    plan: ['<p>Rewrite scene 2 line</p>', '  ', 'Keep pacing tight'],
    ideas: [
      'Make captions larger',
      'Make captions larger',
      'Add background music now',
      '<tag>Zoom closer in scene 1</tag>',
    ],
    language: 'EN',
  });
  assert.equal(cleaned.instruction.includes('<'), false);
  assert.equal(cleaned.instruction.includes('```'), false);
  assert.equal(cleaned.narration?.[0]?.text, 'Crisp new line');
  assert.equal(cleaned.summary.includes('<'), false);
  assert.equal(cleaned.understanding, 'I got it — shortening scene 2 line.');
  assert.deepEqual(cleaned.plan, ['Rewrite scene 2 line', 'Keep pacing tight']);
  assert.deepEqual(cleaned.ideas, ['Make captions larger', 'Zoom closer in scene 1']);
  assert.equal(cleaned.language, 'en');

  assert.ok(findNarrationSafetyIssue('Play sound effects now'));
  assert.equal(findNarrationSafetyIssue('Fresh crisp line for scene 2.'), null);
});
