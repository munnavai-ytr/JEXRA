import { describe, expect, test } from 'bun:test';
import { normalizeSpec } from '../lib/shortkit/spec/normalize';
import { FRAMING, MOVE, parseSpec } from '../lib/shortkit/spec/schema';
import { validateSpec } from '../lib/shortkit/spec/validate';

const BASE_SPEC = {
  version: 1,
  title: 'Camera Schema Test',
  language: 'en',
  setId: 'town-street',
  hour: 'afternoon',
  seconds: 10,
  cast: [
    { id: 'a', castId: 'captain', start: 'center' },
    { id: 'b', castId: 'deckhand', start: 'shopLeft' },
  ],
  shots: [
    { seconds: 2, framing: 'wide', focus: 'group', side: 'center', height: 'eye', move: 'push', transition: 'cut', acts: [], line: { actor: 'a', text: 'Hey there' } },
    { seconds: 2, framing: 'ots', focus: 'a', from: 'b', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
    { seconds: 2, framing: 'extreme', focus: 'a', side: 'center', height: 'eye', move: 'punch', transition: 'cut', acts: [] },
    { seconds: 2, framing: 'drone', focus: 'group', side: 'right', height: 'high', move: 'shake', transition: 'cut', acts: [] },
    { seconds: 2, framing: 'close', focus: 'b', side: 'center', height: 'eye', move: 'dollyZoom', transition: 'cut', acts: [] },
  ],
};

describe('cameraSchema (E3)', () => {
  test('keeps classic enums first and includes all E3 framings and moves', () => {
    expect(FRAMING.slice(0, 3)).toEqual(['wide', 'medium', 'close']);
    expect(FRAMING.length).toBe(6);
    expect(MOVE.slice(0, 6)).toEqual(['push', 'pull', 'arcL', 'arcR', 'drift', 'shake']);
    expect(MOVE.length).toBe(17);
  });

  test('parses valid OTS/extreme/drone spec and flags DRONE_MOVE warning', () => {
    const parsed = parseSpec(BASE_SPEC);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const issues = validateSpec(parsed.spec);
    expect(issues.some((i) => i.code === 'DRONE_MOVE' && i.severity === 'warning')).toBe(true);
  });

  test('normalizes invalid OTS shots (missing from or same as focus) to medium', () => {
    const badOts = {
      ...BASE_SPEC,
      shots: BASE_SPEC.shots.map((s, i) => (i === 1 ? { ...s, from: 'a' } : s)),
    };
    const parsed = parseSpec(badOts);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const norm = normalizeSpec(parsed.spec);
    expect(norm.spec.shots[1].framing).toBe('medium');
    expect(norm.spec.shots[1].from).toBeUndefined();
    expect(norm.fixed.some((f) => f.code === 'OTS_FALLBACK')).toBe(true);
  });

  test('warns on 3+ consecutive handheld/dutch and 3+ punches, errors on unknown from', () => {
    const spec = {
      ...BASE_SPEC,
      shots: [
        { seconds: 2, framing: 'wide', focus: 'a', from: 'ghost', side: 'center', height: 'eye', move: 'handheld', transition: 'cut', acts: [] },
        { seconds: 2, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'dutch', transition: 'cut', acts: [] },
        { seconds: 2, framing: 'close', focus: 'a', side: 'center', height: 'eye', move: 'handheld', transition: 'cut', acts: [] },
        { seconds: 2, framing: 'extreme', focus: 'a', side: 'center', height: 'eye', move: 'punch', transition: 'cut', acts: [] },
        { seconds: 1, framing: 'wide', focus: 'a', side: 'center', height: 'eye', move: 'punch', transition: 'cut', acts: [] },
        { seconds: 1, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'punch', transition: 'cut', acts: [] },
      ],
    };
    const issues = validateSpec(spec);
    expect(issues.some((i) => i.code === 'UNKNOWN_ACTOR' && i.path === 'shots[0].from')).toBe(true);
    expect(issues.some((i) => i.code === 'CAMERA_TIRING_RUN')).toBe(true);
    expect(issues.some((i) => i.code === 'TOO_MANY_PUNCHES')).toBe(true);
  });
});
