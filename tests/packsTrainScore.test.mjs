import test from 'node:test';
import assert from 'node:assert/strict';
import { scorePlanAgainstPack } from '../lib/packs/train/scoreAgainstPack.ts';

const basePack = {
  v: 1,
  id: 'fast-explainer',
  rev: 1,
  name: 'Fast Explainer',
  summary: 'Fast visual explainer.',
  whenToUse: 'Explaining a concept fast.',
  defaults: {
    durationSec: 20,
    pacing: 'medium',
    palette: ['#0f172a', '#38bdf8'],
  },
  plan: {
    guide: 'Open tight, explain clearly, close cleanly.',
    structure: [
      { role: 'hook', share: 20 },
      { role: 'body', share: 60 },
      { role: 'payoff', share: 20 },
    ],
  },
  director: {
    guides: ['Clean lighting and purposeful motion.'],
    avoid: [],
  },
};

function makePlan(beats) {
  const durationSec = beats.reduce((s, b) => s + b.seconds, 0);
  return {
    v: 1,
    language: 'en',
    title: 'Test Video',
    logline: 'A short test plan.',
    format: { aspect: '9:16', durationSec },
    tone: 'crisp',
    style: { look: 'Minimal 3D shapes', palette: ['#0f172a', '#38bdf8'], pacing: 'medium' },
    beats,
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  };
}

test('scorePlanAgainstPack passes when duration, pacing, hook, structure, and clean visuals match', () => {
  const plan = makePlan([
    { id: 'b1', title: 'Hook', seconds: 4, narration: 'Watch this.', visuals: 'A glowing cube spins.' },
    { id: 'b2', title: 'Idea', seconds: 4, narration: 'First it splits.', visuals: 'Cube splits cleanly.' },
    { id: 'b3', title: 'Proof', seconds: 4, narration: 'Then it floats.', visuals: 'Parts orbit calmly.' },
    { id: 'b4', title: 'Detail', seconds: 4, narration: 'Energy pulses.', visuals: 'Soft light expands.' },
    { id: 'b5', title: 'Payoff', seconds: 4, narration: 'All connected.', visuals: 'Parts snap together.' },
  ]);

  const result = scorePlanAgainstPack(plan, basePack);
  assert.equal(result.checks.length, 5);
  assert.equal(result.checks.every((c) => c.ok), true);
});

test('scorePlanAgainstPack flags duration, pacing, hook, structure, and on-screen text failures', () => {
  const badPlan = makePlan([
    {
      id: 'b1',
      title: 'Long opening',
      seconds: 12,
      narration: 'This is a very long opening narration sentence that drags on far beyond the tight hook target length.',
      visuals: 'Title card appears over a slow cube.',
    },
    {
      id: 'b2',
      title: 'Short ending',
      seconds: 2,
      narration: 'Done.',
      visuals: 'Cube settles.',
    },
  ]);

  const result = scorePlanAgainstPack(badPlan, basePack);
  const byLabel = new Map(result.checks.map((c) => [c.label, c]));
  assert.equal(byLabel.get('Duration')?.ok, false);
  assert.equal(byLabel.get('Opening hook')?.ok, false);
  assert.equal(byLabel.get('Structure balance')?.ok, false);
  assert.equal(byLabel.get('No on-screen text')?.ok, false);
});
