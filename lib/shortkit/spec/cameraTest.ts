import { checkCameraTrack } from '../engine/camera/check';
import { getWorldSolids, findSet } from '../engine/sets/registry';
import { compileSpec } from './compile';
import { getCameraLimits } from './limits';
import { FRAMING, MOVE, type ShortSpec, type ShotSpec } from './schema';

export interface CameraStoryTestFailure {
  framing: string;
  move: string;
  error: string;
}

export interface CameraStoryTestResult {
  pass: boolean;
  setId: string;
  tested: number;
  passed: number;
  failed: number;
  firstIssue?: string;
  failures: CameraStoryTestFailure[];
}

function pickTwoAnchors(setId: string): [string, string] {
  const setDef = findSet(setId);
  if (!setDef) {
    throw new Error(`Unknown set "${setId}" for camera story test.`);
  }
  const list = Object.values(setDef.anchors);
  const first = list[0]?.id ?? 'center';
  let second = list[1]?.id ?? first;
  if (list.length > 2) {
    const a0 = list[0]!.pos;
    for (let i = 1; i < list.length; i++) {
      const candidate = list[i]!;
      if (Math.hypot(candidate.pos[0] - a0[0], candidate.pos[2] - a0[2]) >= 1.0) {
        second = candidate.id;
        break;
      }
    }
  }
  return [first, second];
}

/**
 * Pure camera torture test covering every FRAMING x MOVE combination on a registered set/world.
 * Reused by both `tests/worldCamera.test.mjs` and the Lab "Story test" button.
 */
export function runWorldCameraStoryTest(setId: string): CameraStoryTestResult {
  const setDef = findSet(setId);
  if (!setDef) {
    return {
      pass: false,
      setId,
      tested: 0,
      passed: 0,
      failed: 1,
      firstIssue: `Unknown set "${setId}".`,
      failures: [{ framing: '*', move: '*', error: `Unknown set "${setId}".` }],
    };
  }

  const [a0, a1] = pickTwoAnchors(setId);
  const hour = setDef.hours[0];
  const box = getCameraLimits(setId);
  const solids = getWorldSolids(setId);
  const failures: CameraStoryTestFailure[] = [];
  let tested = 0;
  let passed = 0;

  for (const framing of FRAMING) {
    for (const move of MOVE) {
      tested += 1;
      const altFraming: ShotSpec['framing'] = framing === 'wide' ? 'medium' : 'wide';
      const targetShot: ShotSpec = {
        seconds: 3.4,
        framing,
        focus: 'a',
        ...(framing === 'ots' ? { from: 'b' } : {}),
        side: 'center',
        height: 'eye',
        move,
        transition: 'cut',
        acts: [],
      };
      const spec: ShortSpec = {
        version: 1,
        title: `Cam test ${framing} ${move}`,
        language: 'en',
        setId,
        hour,
        seconds: 10,
        cast: [
          { id: 'a', castId: 'captain', start: a0 },
          { id: 'b', castId: 'deckhand', start: a1 },
        ],
        shots: [
          {
            seconds: 3.3,
            framing: altFraming,
            focus: 'group',
            side: 'left',
            height: 'eye',
            move: 'drift',
            transition: 'cut',
            acts: [],
          },
          targetShot,
          {
            seconds: 3.3,
            framing: altFraming,
            focus: 'b',
            side: 'right',
            height: 'eye',
            move: 'drift',
            transition: 'cut',
            acts: [],
          },
        ],
      };

      try {
        const compiled = compileSpec(spec);
        const totalFrames = Math.round(spec.seconds * 30);
        const res = checkCameraTrack(compiled.story.track, box, totalFrames, solids);
        if (res.pass) {
          passed += 1;
        } else {
          failures.push({
            framing,
            move,
            error: res.errors[0] ?? 'checkCameraTrack failed',
          });
        }
      } catch (err) {
        failures.push({
          framing,
          move,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return {
    pass: failures.length === 0,
    setId,
    tested,
    passed,
    failed: failures.length,
    ...(failures[0] ? { firstIssue: `${failures[0].framing}/${failures[0].move}: ${failures[0].error}` } : {}),
    failures,
  };
}
