import { describe, expect, test } from 'bun:test';
import { validateSpec } from '../lib/shortkit/spec/validate';

describe('fxValidate (E3)', () => {
  test('flags unknown fx.on error, duplicate grade warning, explosion/rain > 1 warning, and > 40% shots warning', () => {
    const spec = {
      version: 1,
      title: 'FX Validate Test',
      language: 'en',
      setId: 'town-street',
      hour: 'afternoon',
      seconds: 10,
      cast: [{ id: 'a', castId: 'captain', start: 'center' }],
      shots: [
        {
          seconds: 2,
          framing: 'wide',
          focus: 'a',
          side: 'center',
          height: 'eye',
          move: 'push',
          transition: 'cut',
          acts: [],
          fx: [{ id: 'gradeWarm' }, { id: 'gradeCold' }],
        },
        {
          seconds: 2,
          framing: 'medium',
          focus: 'a',
          side: 'left',
          height: 'eye',
          move: 'drift',
          transition: 'cut',
          acts: [],
          fx: [{ id: 'explosion', on: 'nobody' }, { id: 'rain' }],
        },
        {
          seconds: 2,
          framing: 'close',
          focus: 'a',
          side: 'right',
          height: 'eye',
          move: 'pull',
          transition: 'cut',
          acts: [],
          fx: [{ id: 'explosion' }, { id: 'rain' }],
        },
        {
          seconds: 2,
          framing: 'wide',
          focus: 'a',
          side: 'center',
          height: 'eye',
          move: 'drift',
          transition: 'cut',
          acts: [],
        },
        {
          seconds: 2,
          framing: 'medium',
          focus: 'a',
          side: 'center',
          height: 'eye',
          move: 'pull',
          transition: 'cut',
          acts: [],
        },
      ],
    };

    const issues = validateSpec(spec);
    expect(issues.some((i) => i.code === 'UNKNOWN_FX_TARGET' && i.severity === 'error')).toBe(true);
    expect(issues.some((i) => i.code === 'DUPLICATE_GRADE_FX' && i.severity === 'warning')).toBe(true);
    expect(issues.some((i) => i.code === 'TOO_MANY_EXPLOSIONS' && i.severity === 'warning')).toBe(true);
    expect(issues.some((i) => i.code === 'TOO_MANY_RAIN' && i.severity === 'warning')).toBe(true);
    expect(issues.some((i) => i.code === 'FX_TOO_MANY' && i.severity === 'warning')).toBe(true);
  });
});
