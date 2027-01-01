import type { EditVoiceClip } from '@/lib/engine';
import { filterVoiceClipsByLane, resolveVoicePieceAtTime } from './voiceClipOps';

export const BOUNDARY_SEEK_TOLERANCE_SEC = 0.1;
export const CONTIGUOUS_BOUNDARY_GAP_SEC = 0.005;
export const NON_MASTER_DRIFT_TOLERANCE_SEC = 0.5;
export const NON_MASTER_RESEEK_COOLDOWN_MS = 1000;
export const MASTER_BUFFER_HOLD_MAX_MS = 500;
const END_GUARD_SEC = 0.02;

export interface AudioElementClockInput {
  available: boolean;
  currentTime: number;
  paused: boolean;
  ended: boolean;
  seeking: boolean;
  readyState: number;
  duration: number;
  activePieceId: string | null;
  lastReseekMs: number | null;
}

export interface VoiceClockStepInput {
  voiceClips: readonly EditVoiceClip[];
  voiceOffsetSec: number;
  prevTimeSec: number;
  internalNextSec: number;
  nowMs: number;
  holdStartedMs: number | null;
  lane0: AudioElementClockInput;
  lane1: AudioElementClockInput;
}

export interface LanePlaybackCommand {
  activePieceId: string | null;
  seekToSec: number | null;
  play: boolean;
  pause: boolean;
  didReseek: boolean;
}

export interface VoiceClockStepResult {
  nextTimeSec: number;
  master: 'lane0' | 'lane1' | 'frame';
  holdStartedMs: number | null;
  lane0: LanePlaybackCommand;
  lane1: LanePlaybackCommand;
}

function clampToAudioDuration(targetSec: number, duration: number): number {
  const safeTarget = Math.max(0, Number.isFinite(targetSec) ? targetSec : 0);
  if (Number.isFinite(duration) && duration > 0) {
    return Math.min(duration, safeTarget);
  }
  return safeTarget;
}

function isPastAudioEnd(targetSec: number, duration: number): boolean {
  return Number.isFinite(duration) && duration > 0 && targetSec >= duration - END_GUARD_SEC;
}

function noopPause(el: AudioElementClockInput): LanePlaybackCommand {
  return {
    activePieceId: null,
    seekToSec: null,
    play: false,
    pause: el.available && !el.paused && !el.seeking,
    didReseek: false,
  };
}

interface MasterEvalResult {
  active: boolean;
  nextTimeSec: number;
  holdStartedMs: number | null;
  endedAtSec: number | null;
  command: LanePlaybackCommand;
}

/**
 * Evaluates a candidate lane when its active piece is already playing (continuing
 * or crossing a piece boundary) without consulting the internal frame clock unless
 * buffering/seeking hold expires after 500 ms.
 */
function evalContinuingMasterLane(
  pieces: readonly EditVoiceClip[],
  offsetSec: number,
  prevTimeSec: number,
  internalNextSec: number,
  nowMs: number,
  holdStartedMs: number | null,
  el: AudioElementClockInput
): MasterEvalResult {
  if (!el.available || !el.activePieceId) {
    return {
      active: false,
      nextTimeSec: prevTimeSec,
      holdStartedMs,
      endedAtSec: null,
      command: noopPause(el),
    };
  }

  const activeIdx = pieces.findIndex((p) => p.id === el.activePieceId);
  if (activeIdx < 0) {
    return {
      active: false,
      nextTimeSec: prevTimeSec,
      holdStartedMs,
      endedAtSec: null,
      command: { activePieceId: null, seekToSec: null, play: false, pause: false, didReseek: false },
    };
  }

  const activePiece = pieces[activeIdx];
  const pieceStartSec = activePiece.at + offsetSec;
  const pieceDurSec = Math.max(0, activePiece.out - activePiece.in);
  const pieceEndSec = pieceStartSec + pieceDurSec;
  const rawTimelineT = pieceStartSec + (el.currentTime - activePiece.in);

  // If element is mid-seek or still buffering this active piece, hold up to 0.5 s.
  if (el.seeking || (!el.ended && el.readyState < 2)) {
    const nextHold = holdStartedMs ?? nowMs;
    const elapsed = Math.max(0, nowMs - nextHold);
    const heldTime =
      elapsed <= MASTER_BUFFER_HOLD_MAX_MS
        ? Math.min(pieceEndSec, Math.max(prevTimeSec, prevTimeSec))
        : Math.min(pieceEndSec, Math.max(prevTimeSec, internalNextSec));
    return {
      active: true,
      nextTimeSec: Math.max(prevTimeSec, heldTime),
      holdStartedMs: nextHold,
      endedAtSec: null,
      command: {
        activePieceId: activePiece.id,
        seekToSec: null,
        play: !el.seeking && el.paused && !el.ended,
        pause: false,
        didReseek: false,
      },
    };
  }

  // Still inside the currently active piece during steady playback -> audio is master, 0 seeks.
  if (!el.ended && rawTimelineT < pieceEndSec - 1e-4) {
    const clampedT = Math.max(prevTimeSec, Math.min(pieceEndSec, rawTimelineT));
    return {
      active: true,
      nextTimeSec: clampedT,
      holdStartedMs: null,
      endedAtSec: null,
      command: {
        activePieceId: activePiece.id,
        seekToSec: null,
        play: el.paused,
        pause: false,
        didReseek: false,
      },
    };
  }

  // Reached or passed the end of the active piece: check for an immediately following piece.
  const nextPiece = activeIdx + 1 < pieces.length ? pieces[activeIdx + 1] : null;
  if (nextPiece) {
    const nextStartSec = nextPiece.at + offsetSec;
    const nextDurSec = Math.max(0, nextPiece.out - nextPiece.in);
    const nextEndSec = nextStartSec + nextDurSec;
    if (nextDurSec > 1e-6 && nextStartSec - pieceEndSec <= CONTIGUOUS_BOUNDARY_GAP_SEC) {
      const overshoot = Math.max(0, el.currentTime - activePiece.out);
      const targetAudioT = Math.min(nextPiece.out, nextPiece.in + overshoot);
      if (!isPastAudioEnd(targetAudioT, el.duration)) {
        const diff = Math.abs(el.currentTime - targetAudioT);
        const needsSeek = diff > BOUNDARY_SEEK_TOLERANCE_SEC;
        if (!needsSeek) {
          const derived = nextStartSec + (el.currentTime - nextPiece.in);
          return {
            active: true,
            nextTimeSec: Math.max(prevTimeSec, Math.min(nextEndSec, derived)),
            holdStartedMs: null,
            endedAtSec: null,
            command: {
              activePieceId: nextPiece.id,
              seekToSec: null,
              play: el.paused || el.ended,
              pause: false,
              didReseek: false,
            },
          };
        }
        // Moved / non-contiguous piece joined flush after current piece: seek once.
        const entryT = Math.max(prevTimeSec, Math.min(nextEndSec, nextStartSec));
        return {
          active: true,
          nextTimeSec: entryT,
          holdStartedMs: nowMs,
          endedAtSec: null,
          command: {
            activePieceId: nextPiece.id,
            seekToSec: clampToAudioDuration(targetAudioT, el.duration),
            play: el.paused || el.ended,
            pause: false,
            didReseek: true,
          },
        };
      }
    }
  }

  // Piece ended into a gap (or EOF): pause element and hand off at pieceEndSec.
  return {
    active: false,
    nextTimeSec: Math.max(prevTimeSec, pieceEndSec),
    holdStartedMs: null,
    endedAtSec: Math.max(prevTimeSec, pieceEndSec),
    command: noopPause(el),
  };
}

/**
 * Starts playback on a lane when entering a piece from a gap (or new edit state)
 * at `candidateTimeSec`.
 */
function evalEnteringMasterLane(
  pieces: readonly EditVoiceClip[],
  offsetSec: number,
  prevTimeSec: number,
  candidateTimeSec: number,
  internalNextSec: number,
  nowMs: number,
  holdStartedMs: number | null,
  el: AudioElementClockInput
): MasterEvalResult | null {
  if (!el.available) return null;
  const resolved = resolveVoicePieceAtTime(pieces, offsetSec, candidateTimeSec);
  if (!resolved.piece) return null;
  if (isPastAudioEnd(resolved.audioTimeSec, el.duration)) return null;

  const piece = resolved.piece;
  const pieceStartSec = resolved.startSec;
  const pieceEndSec = resolved.endSec;

  if (el.seeking) {
    const nextHold = holdStartedMs ?? nowMs;
    const elapsed = Math.max(0, nowMs - nextHold);
    const heldTime =
      elapsed <= MASTER_BUFFER_HOLD_MAX_MS
        ? Math.max(prevTimeSec, candidateTimeSec)
        : Math.max(prevTimeSec, internalNextSec);
    return {
      active: true,
      nextTimeSec: Math.min(pieceEndSec, heldTime),
      holdStartedMs: nextHold,
      endedAtSec: null,
      command: {
        activePieceId: piece.id,
        seekToSec: null,
        play: false,
        pause: false,
        didReseek: false,
      },
    };
  }

  const diff = Math.abs(el.currentTime - resolved.audioTimeSec);
  const needsSeek = diff > BOUNDARY_SEEK_TOLERANCE_SEC;

  if (needsSeek) {
    return {
      active: true,
      nextTimeSec: Math.min(pieceEndSec, Math.max(prevTimeSec, candidateTimeSec)),
      holdStartedMs: nowMs,
      endedAtSec: null,
      command: {
        activePieceId: piece.id,
        seekToSec: clampToAudioDuration(resolved.audioTimeSec, el.duration),
        play: el.paused || el.ended,
        pause: false,
        didReseek: true,
      },
    };
  }

  if (el.readyState < 2) {
    const nextHold = holdStartedMs ?? nowMs;
    const elapsed = Math.max(0, nowMs - nextHold);
    const heldTime =
      elapsed <= MASTER_BUFFER_HOLD_MAX_MS
        ? Math.max(prevTimeSec, candidateTimeSec)
        : Math.max(prevTimeSec, internalNextSec);
    return {
      active: true,
      nextTimeSec: Math.min(pieceEndSec, heldTime),
      holdStartedMs: nextHold,
      endedAtSec: null,
      command: {
        activePieceId: piece.id,
        seekToSec: null,
        play: el.paused || el.ended,
        pause: false,
        didReseek: false,
      },
    };
  }

  const derived = pieceStartSec + (el.currentTime - piece.in);
  const nextT = !el.paused
    ? Math.max(prevTimeSec, Math.min(pieceEndSec, derived))
    : Math.min(pieceEndSec, Math.max(prevTimeSec, candidateTimeSec));
  return {
    active: true,
    nextTimeSec: nextT,
    holdStartedMs: null,
    endedAtSec: null,
    command: {
      activePieceId: piece.id,
      seekToSec: null,
      play: el.paused || el.ended,
      pause: false,
      didReseek: false,
    },
  };
}

/**
 * Syncs the non-master lane (lane 1 while lane 0 is master) to `timelineTimeSec`.
 * Seeks on boundary only when position jumps > 0.1 s, and during steady playback
 * re-seeks only if drift > 0.5 s at most once per second.
 */
function evalSecondaryLane(
  pieces: readonly EditVoiceClip[],
  offsetSec: number,
  timelineTimeSec: number,
  nowMs: number,
  el: AudioElementClockInput
): LanePlaybackCommand {
  if (!el.available) {
    return noopPause(el);
  }
  const resolved = resolveVoicePieceAtTime(pieces, offsetSec, timelineTimeSec);
  if (!resolved.piece || isPastAudioEnd(resolved.audioTimeSec, el.duration)) {
    return noopPause(el);
  }

  const piece = resolved.piece;
  if (el.seeking) {
    return {
      activePieceId: piece.id,
      seekToSec: null,
      play: false,
      pause: false,
      didReseek: false,
    };
  }

  const boundaryChanged = el.activePieceId !== piece.id;
  const drift = Math.abs(el.currentTime - resolved.audioTimeSec);

  if (boundaryChanged) {
    const needsSeek = drift > BOUNDARY_SEEK_TOLERANCE_SEC;
    return {
      activePieceId: piece.id,
      seekToSec: needsSeek ? clampToAudioDuration(resolved.audioTimeSec, el.duration) : null,
      play: el.paused || el.ended,
      pause: false,
      didReseek: needsSeek,
    };
  }

  const cooldownElapsed =
    el.lastReseekMs === null || nowMs - el.lastReseekMs >= NON_MASTER_RESEEK_COOLDOWN_MS;
  const shouldReseek = drift > NON_MASTER_DRIFT_TOLERANCE_SEC && cooldownElapsed;

  return {
    activePieceId: piece.id,
    seekToSec: shouldReseek ? clampToAudioDuration(resolved.audioTimeSec, el.duration) : null,
    play: el.paused || el.ended,
    pause: false,
    didReseek: shouldReseek,
  };
}

/**
 * Pure per-frame playback clock and audio sync solver for edited voice clips.
 *
 * - Audio element is master clock whenever an active piece exists (lane 0 priority, else lane 1).
 * - Internal frame clock is used only during gaps (or fallback if master stalls > 0.5 s).
 * - Contiguous piece splits (<= 0.1 s delta) switch activePieceId without seeking.
 */
export function stepVoicePlaybackClock(input: VoiceClockStepInput): VoiceClockStepResult {
  const safeOff = Number.isFinite(input.voiceOffsetSec) ? input.voiceOffsetSec : 0;
  const prevT = Math.max(0, Number.isFinite(input.prevTimeSec) ? input.prevTimeSec : 0);
  const internalNext = Math.max(
    prevT,
    Number.isFinite(input.internalNextSec) ? input.internalNextSec : prevT
  );
  const sorted = input.voiceClips.slice().sort((a, b) => a.at - b.at || a.in - b.in);
  const lane0Pieces = filterVoiceClipsByLane(sorted, 0);
  const lane1Pieces = filterVoiceClipsByLane(sorted, 1);

  // 1. If lane 0 already had an active piece, advance it first (it has master priority).
  if (input.lane0.available && input.lane0.activePieceId) {
    const cont0 = evalContinuingMasterLane(
      lane0Pieces,
      safeOff,
      prevT,
      internalNext,
      input.nowMs,
      input.holdStartedMs,
      input.lane0
    );
    if (cont0.active) {
      const cmd1 = evalSecondaryLane(
        lane1Pieces,
        safeOff,
        cont0.nextTimeSec,
        input.nowMs,
        input.lane1
      );
      return {
        nextTimeSec: cont0.nextTimeSec,
        master: 'lane0',
        holdStartedMs: cont0.holdStartedMs,
        lane0: cont0.command,
        lane1: cmd1,
      };
    }

    // Lane 0 finished its piece into a gap at cont0.endedAtSec; check if lane 1 owns this time.
    const handoffT = cont0.endedAtSec ?? internalNext;
    const lane1Cont =
      input.lane1.available && input.lane1.activePieceId
        ? evalContinuingMasterLane(
            lane1Pieces,
            safeOff,
            prevT,
            handoffT,
            input.nowMs,
            input.holdStartedMs,
            input.lane1
          )
        : null;
    if (lane1Cont?.active) {
      return {
        nextTimeSec: lane1Cont.nextTimeSec,
        master: 'lane1',
        holdStartedMs: lane1Cont.holdStartedMs,
        lane0: cont0.command,
        lane1: lane1Cont.command,
      };
    }
    const lane1Enter = evalEnteringMasterLane(
      lane1Pieces,
      safeOff,
      prevT,
      handoffT,
      internalNext,
      input.nowMs,
      input.holdStartedMs,
      input.lane1
    );
    if (lane1Enter?.active) {
      return {
        nextTimeSec: lane1Enter.nextTimeSec,
        master: 'lane1',
        holdStartedMs: lane1Enter.holdStartedMs,
        lane0: cont0.command,
        lane1: lane1Enter.command,
      };
    }

    return {
      nextTimeSec: handoffT,
      master: 'frame',
      holdStartedMs: null,
      lane0: cont0.command,
      lane1: noopPause(input.lane1),
    };
  }

  // 2. Lane 0 was not active. If lane 1 had an active piece, lane 1 drives candidate time first;
  // otherwise internal frame clock drives candidate time.
  let baselineT = internalNext;
  let lane1MasterCandidate: MasterEvalResult | null = null;
  if (input.lane1.available && input.lane1.activePieceId) {
    const cont1 = evalContinuingMasterLane(
      lane1Pieces,
      safeOff,
      prevT,
      internalNext,
      input.nowMs,
      input.holdStartedMs,
      input.lane1
    );
    if (cont1.active) {
      lane1MasterCandidate = cont1;
      baselineT = cont1.nextTimeSec;
    } else if (cont1.endedAtSec !== null) {
      baselineT = cont1.endedAtSec;
    }
  }

  // Check whether lane 0 enters a new piece at baselineT (if so, lane 0 takes master priority).
  const enter0 = evalEnteringMasterLane(
    lane0Pieces,
    safeOff,
    prevT,
    baselineT,
    internalNext,
    input.nowMs,
    input.lane1.activePieceId ? null : input.holdStartedMs,
    input.lane0
  );
  if (enter0?.active) {
    const cmd1 = lane1MasterCandidate
      ? lane1MasterCandidate.command
      : evalSecondaryLane(lane1Pieces, safeOff, enter0.nextTimeSec, input.nowMs, input.lane1);
    return {
      nextTimeSec: enter0.nextTimeSec,
      master: 'lane0',
      holdStartedMs: enter0.holdStartedMs,
      lane0: enter0.command,
      lane1: cmd1,
    };
  }

  // Lane 0 remains in a gap: keep lane 1 as master if active, or check if lane 1 enters a piece.
  if (lane1MasterCandidate?.active) {
    return {
      nextTimeSec: lane1MasterCandidate.nextTimeSec,
      master: 'lane1',
      holdStartedMs: lane1MasterCandidate.holdStartedMs,
      lane0: noopPause(input.lane0),
      lane1: lane1MasterCandidate.command,
    };
  }

  const enter1 = evalEnteringMasterLane(
    lane1Pieces,
    safeOff,
    prevT,
    baselineT,
    internalNext,
    input.nowMs,
    input.holdStartedMs,
    input.lane1
  );
  if (enter1?.active) {
    return {
      nextTimeSec: enter1.nextTimeSec,
      master: 'lane1',
      holdStartedMs: enter1.holdStartedMs,
      lane0: noopPause(input.lane0),
      lane1: enter1.command,
    };
  }

  // Both lanes in a gap -> frame clock.
  return {
    nextTimeSec: baselineT,
    master: 'frame',
    holdStartedMs: null,
    lane0: noopPause(input.lane0),
    lane1: noopPause(input.lane1),
  };
}
