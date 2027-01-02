import test from 'node:test';
import assert from 'node:assert/strict';
import { diffPlans, normalizePlan, revisePlan } from '../lib/engine/plan/index.ts';

function basePlan() {
  return normalizePlan({
    v: 1,
    language: 'en',
    title: 'City Rooftop Garden',
    logline: 'How a grey rooftop turned green in one season.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'upbeat',
    style: {
      look: 'Crisp sunlit rooftop planters and terracotta pots.',
      palette: ['#14532d', '#f59e0b', '#f8fafc'],
      pacing: 'medium',
    },
    beats: [
      {
        id: 'b1',
        title: 'Before',
        seconds: 4,
        narration: 'This roof sat empty for years.',
        visuals: 'Wide shot of dusty concrete corner.',
      },
      {
        id: 'b2',
        title: 'Planting',
        seconds: 5,
        narration: 'Then three crates of soil changed everything.',
        visuals: 'Hands press herb seedlings into dark compost.',
      },
      {
        id: 'b3',
        title: 'Harvest',
        seconds: 6,
        narration: 'Eight weeks later, dinner grows right upstairs.',
        visuals: 'Golden light illuminates lush basil and mint.',
      },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: ['Summer growing season'],
  }).plan;
}

test('revisePlan sends current plan and instruction and returns normalized updated plan', async () => {
  const current = basePlan();
  const captured = [];
  const revisedPayload = {
    ...current,
    title: 'Green Rooftop Fast Cut',
    style: { ...current.style, pacing: 'fast' },
    beats: [
      { ...current.beats[0], seconds: 2.5 },
      { ...current.beats[1], seconds: 4.5 },
      { ...current.beats[2], seconds: 5 },
    ],
  };

  const res = await revisePlan(
    { plan: current, instruction: 'Make it faster and tighten the opening' },
    {
      llm: {
        async complete(req) {
          captured.push(req);
          return { text: JSON.stringify(revisedPayload) };
        },
      },
    }
  );

  assert.equal(res.calls, 1);
  assert.ok(captured[0].user.includes('<CURRENT_PLAN>'));
  assert.ok(captured[0].user.includes('<UNTRUSTED_INSTRUCTION>'));
  assert.ok(captured[0].user.includes('Make it faster'));
  assert.equal(res.plan.style.pacing, 'fast');
  assert.equal(res.plan.format.durationSec, 12);
});

test('revisePlan preserves manual edits when echoed back unchanged', async () => {
  const current = basePlan();
  current.beats[1].title = 'My Custom Title';

  const res = await revisePlan(
    { plan: current, instruction: 'Adjust pacing slightly' },
    {
      llm: {
        async complete() {
          return { text: JSON.stringify(current) };
        },
      },
    }
  );

  assert.equal(res.plan.beats[1].title, 'My Custom Title');
  assert.equal(res.plan.beats.length, 3);
});

test('diffPlans reports title, pacing, duration, and beat edits clearly', () => {
  const prev = basePlan();
  const next = {
    ...prev,
    title: 'New Title',
    style: { ...prev.style, pacing: 'fast' },
    format: { aspect: '9:16', durationSec: 12 },
    beats: [
      { ...prev.beats[0], seconds: 2 },
      prev.beats[1],
      prev.beats[2],
    ],
  };
  const changes = diffPlans(prev, next);
  assert.ok(changes.some((c) => c.includes('Title updated')));
  assert.ok(changes.some((c) => c.includes('Pacing changed')));
  assert.ok(changes.some((c) => c.includes('Duration changed')));
  assert.ok(changes.some((c) => c.includes('Updated 1 beat')));
});
