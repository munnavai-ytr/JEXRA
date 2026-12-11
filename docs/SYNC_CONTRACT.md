# JEXRA Voice–Script Sync Contract (`VoiceTimeline` v1)

This document defines the single deterministic source of truth for aligning voice narration, script sentences, storyboard scenes, and runtime Canvas rendering in JEXRA.

**Core Rule:** No AI model ever guesses timestamps independently. All timing decisions read from or snap to `VoiceTimeline` v1.

---

## 1. Schema (`VoiceTimeline` v1)

```json
{
  "schemaVersion": 1,
  "duration": 12.4,
  "source": "voice",
  "sentences": [
    {
      "index": 0,
      "text": "The ocean lab went dark at midnight.",
      "start": 0,
      "end": 3.85,
      "confidence": "high",
      "words": [
        { "text": "The", "start": 0, "end": 0.42, "approximate": true },
        { "text": "ocean", "start": 0.42, "end": 1.12, "approximate": true }
      ]
    }
  ],
  "pauses": [
    { "start": 3.65, "end": 4.05 }
  ]
}
```

### Field Guarantees
- `schemaVersion`: Always `1`.
- `duration`: Total timeline duration in seconds (`> 0`). Matches decoded audio duration when `source === "voice"`.
- `source`:
  - `"voice"`: Derived deterministically from decoded WebAudio PCM (`analyzeVoice` + `alignScript`).
  - `"script"`: Derived deterministically from script sentences (`buildScriptOnlyTimeline`) using separate language speaking rates (`bn` ~1.95 wps / 11.2 cps vs `en` ~2.55 wps / 14.8 cps).
- `sentences`: Contiguous, sorted intervals covering `[0, duration]` with **zero gaps and zero overlaps** (`sentences[0].start === 0`, `sentences[i].end === sentences[i+1].start`, `sentences[last].end === duration`).
  - `confidence`:
    - `"high"`: 1-to-1 match between acoustic speech segments and script sentences.
    - `"medium"`: Unequal counts aligned by character proportion and snapped to detected pauses, or balanced script estimate.
    - `"low"`: No speech segments detected or heavy duration mismatch.
  - `words`: Proportional per-word estimates inside `[sentence.start, sentence.end]`, always flagged `approximate: true`.
- `pauses`: Real acoustic silence intervals (`[{ start, end }]`) in seconds.

---

## 2. Acoustic & Alignment Rules

1. **Analysis (`analyzeVoice` / `analyzeAudioPcm`)**:
   - Computes RMS energy in fixed **20ms** windows.
   - Determines an adaptive threshold from the noise-floor percentile (`p10`/`p20`) and active speech level (`p90`).
   - Merges silence gaps shorter than **180ms** (`0.18s`).
   - Ignores speech bursts shorter than **120ms** (`0.12s`).
2. **Script Alignment (`alignScript`)**:
   - When `segments.length === sentences.length`, maps sentences 1:1 and places cuts at pause midpoints.
   - Otherwise, distributes duration proportionally by character weight and snaps cuts to the nearest real pause midpoint.
3. **Deterministic Guard (`snapPlanScenesToTimeline` & `runSyncCheck`)**:
   - Tolerance is **150ms** (`0.15s`).
   - Any planned scene boundary drifting > `0.15s` from a timeline boundary is snapped onto the nearest valid timeline boundary while preserving order and total duration.

---

## 3. Runtime API (`api.timeline`)

Inside every `renderFrame(ctx, state, api)` sandbox program, `api.timeline` is frozen and **read-only**:

- `api.timeline.sentences` -> `readonly VoiceTimelineSentence[]`
- `api.timeline.at(t)` -> `{ index, text, progress, start, end } | null` (returns active sentence & local normalized progress `0..1`)
- `api.timeline.nextCut(t)` -> `number | null` (timestamp in seconds of next sentence boundary `> t`)
- `api.timeline.isPause(t)` -> `boolean` (`true` when `t` lies inside a detected pause interval)

---

## 4. How Another AI Should Use This

### Planner AI
1. Read the `[index] start-end: text` sentence boundaries supplied in the prompt.
2. Set every scene's `start` and `end` directly on timeline sentence boundaries (drift must stay `<= 0.15s`), and set `totalDuration` equal to `timeline.duration`.
3. Never invent overlapping scenes or leave gaps between `scenes[i].end` and `scenes[i+1].start`.

### Code Writer AI
1. Use `api.timeline.at(state.t)` and `api.timeline.nextCut(state.t)` instead of inventing conflicting cut timestamps.
2. Snap all scene transitions (`api.transition(ctx, state, state.t, sc.start, sc.end, ...)`) to `api.timeline` sentence boundaries.
3. Use `api.timeline.isPause(state.t)` to trigger natural visual breath holds, settles, or beat pivots during spoken pauses.
