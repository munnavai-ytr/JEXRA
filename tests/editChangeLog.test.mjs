import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendChangeLogEntry,
  buildSeekBarMarkers,
  createChangeLogEntry,
  hasWholeVideoVoiceChange,
  MAX_CHANGE_LOG_ENTRIES,
  parseStoredChangeLog,
} from '../lib/edit/changeLog.ts';
import {
  createEditHistoryBuffer,
  popLastEditSnapshot,
  pushEditSnapshot,
} from '../lib/edit/history.ts';

test('changeLog caps entries, validates stored entries, and detects whole-video voice edits', () => {
  let log = [];
  for (let i = 0; i < MAX_CHANGE_LOG_ENTRIES + 5; i += 1) {
    log = appendChangeLogEntry(
      log,
      createChangeLogEntry({
        id: `c-${i}`,
        atIso: '2026-12-28T00:00:00.000Z',
        kind: i === 32 ? 'voice' : 'look',
        title: `Edit ${i}`,
        request: `Change number ${i}`,
        range: { t0: 0, t1: 2, sceneIndex: 0 },
      })
    );
  }

  assert.equal(log.length, MAX_CHANGE_LOG_ENTRIES);
  assert.equal(log[0].id, 'c-5');
  assert.equal(hasWholeVideoVoiceChange(log), true);
  assert.equal(hasWholeVideoVoiceChange([]), false);

  const parsed = parseStoredChangeLog([
    log[0],
    { bad: true },
    { ...log[1], kind: 'not-valid' },
  ]);
  assert.ok(parsed);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, log[0].id);
});

test('buildSeekBarMarkers clamps percentages and skips entries without ranges', () => {
  const markers = buildSeekBarMarkers(
    [
      createChangeLogEntry({
        id: 'm1',
        atIso: '2026-12-28T00:00:00.000Z',
        kind: 'look',
        title: 'Brighter sky',
        request: 'Brighter sky',
        range: { t0: 2, t1: 6, sceneIndex: 1 },
      }),
      createChangeLogEntry({
        id: 'm2',
        atIso: '2026-12-28T00:00:00.000Z',
        kind: 'voice',
        title: 'Voice faster',
        request: '1.1x',
      }),
    ],
    10
  );

  assert.equal(markers.length, 1);
  assert.equal(markers[0].leftPct, 20);
  assert.equal(markers[0].widthPct, 40);
  assert.match(markers[0].ariaLabel, /Brighter sky, Scene 2/);
});

test('edit history snapshots and restores changeLog on undo', () => {
  const baseSnap = {
    label: 'Redo scene 1',
    plan: {
      v: 1,
      language: 'en',
      title: 'T',
      logline: 'L',
      format: { aspect: '9:16', durationSec: 4 },
      tone: 'calm',
      style: { look: 'Studio', palette: ['#000000', '#ffffff'], pacing: 'medium' },
      beats: [{ id: 'b1', title: 'S1', seconds: 4, narration: 'Hi', visuals: 'Box' }],
      needs: { characters: false, voice: 'none' },
      assumptions: [],
    },
    spec: {
      v: 1,
      meta: { title: 'T', durationSec: 4, fps: 30, width: 720, height: 1280, seed: 1 },
      palette: { bg: '#000000', primary: '#ffffff', accent: '#38bdf8' },
      scenes: [{ id: 's1', beatId: 'b1', start: 0, dur: 4, props: [] }],
      captions: { style: 'word', mode: 'words', words: [] },
      audio: {},
    },
    buildMeta: {
      callsUsed: 1,
      maxCalls: 6,
      fallbackBeatIds: [],
      fixed: [],
      warnings: [],
      lintWarnings: [],
      builtAt: '2026-12-28T00:00:00.000Z',
    },
    aiVoiceSpeed: 1,
    aiVoiceId: null,
    changeLog: [
      createChangeLogEntry({
        id: 'old-1',
        atIso: '2026-12-28T00:00:00.000Z',
        kind: 'caption',
        title: 'Caption edited',
        request: 'Fix typo',
        range: { t0: 0, t1: 1, sceneIndex: 0 },
      }),
    ],
  };

  let history = createEditHistoryBuffer();
  const pushed = pushEditSnapshot(history, baseSnap);
  assert.equal(pushed.pushed, true);
  history = pushed.buffer;
  const { snapshot, buffer: nextHistory } = popLastEditSnapshot(history);
  assert.ok(snapshot);
  assert.equal(snapshot.changeLog?.length, 1);
  assert.equal(snapshot.changeLog?.[0].id, 'old-1');
  assert.equal(nextHistory.entries.length, 0);
});
