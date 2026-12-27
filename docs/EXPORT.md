# JEXRA MP4 Export (`lib/export`)

In-browser vertical 9:16 MP4 export (H.264 video + AAC/Opus voice + burned-in captions). Zero server cost and nothing leaves the user's device.

## Pipeline

```text
ExportCard (Preview step, lazy-loads browser modules on open/start)
  → lib/export/plan.ts (frame schedule, tier table, timestamps, fps clamp 24|30)
  → lib/export/browser/support.ts (probe WebCodecs H.264 + AAC/Opus configs)
  → lib/export/browser/exportMp4.ts:
      1. Dedicated hidden WebGL2 renderer (createVideoRenderer, dpr=1)
      2. Warm Bengali/caption fonts (document.fonts.ready + warm draw)
      3. Frame loop: renderAt(t) → composite GL + drawCaptions(shared options)
         → VideoFrame → VideoEncoder (back-pressure queue <= 8) → close()
      4. Optional voice (from IndexedDB): decode → gain + hard limit ±0.98
         → linear resample (48/44.1 kHz) → offset/pad → 1 s AudioData chunks
      5. Lazy-loaded mp4-muxer@5.2.2 (ArrayBufferTarget, fastStart in-memory)
      6. finalize() → Blob (video/mp4) → Save / Share / inline preview
```

## Codec & Bitrate Table

| Tier | Resolution | Bitrate | H.264 Preference |
| --- | --- | --- | --- |
| Best (`high`) | 1080×1920 | 8.0 Mbps | `avc1.640032` → `4d0032` → `640028` → `4d0028` → `42E01F` |
| Fast (`medium`) | 720×1280 | 4.5 Mbps | `avc1.640028` → `4d0028` → `42E01F` |
| Lite (`low`) | 540×960 | 3.0 Mbps | `avc1.640028` → `4d0028` → `42E01F` |

- Hardware acceleration: `'prefer-hardware'` first, then `'no-preference'`.
- Keyframes every `fps * 2` frames (2 s).
- FPS rule: `spec.meta.fps < 27` snaps to `24`; otherwise `30`.
- Audio: AAC-LC (`mp4a.40.2`, 96 kbps mono / 128 kbps stereo) at 48 kHz (then 44.1 kHz); Opus fallback if AAC is unsupported.

## Memory & Cleanup Notes
- Every `VideoFrame` and `AudioData` is closed immediately after `encode()`.
- Back-pressure yields whenever `encoder.encodeQueueSize > 8`.
- The event loop yields every 4 frames so progress paints and Cancel stays responsive.
- On completion, cancel, or error: encoders close, export renderer disposes, canvases zero out, and wake lock releases.

## Honest Estimate Method
- Opening the Export card (or switching quality) runs a GPU-synced calibration: 20 frames (first 5 warm-up discarded) wrapped with `renderer.syncGpu()`, plus 6 test encodes.
- Estimates round up and display as a range (`about 35–55 s`, `about 1–2 min`).
- Default quality chooses Best (1080p) only when calibrated ≥ 20 fps; otherwise Fast (720p).
- Measured timings cache in memory per tier for sharper subsequent estimates.

## Fallbacks & Browser Support
- **Resolution fallback**: encoder configure failure steps down automatically once (`1080p → 720p → 540p`).
- **Audio fallback**: missing voice blob exports silent with a notice; missing AAC falls back to Opus with a notice.
- **Browser support**: best on Chrome/Edge (Android and desktop) with WebCodecs H.264 support. Older Safari/Firefox versions without H.264 `VideoEncoder` show a calm notice and keep Preview working.

## Copy Strategy & Picture Verification
- Export WebGL→2D frame capture uses `lib/export/browser/frameSource.ts` with a 4-step fallback chain (`S1` attached `1px×1px` GL canvas + `drawImage` → `S2` detached canvas + `drawImage` → `S3` `createImageBitmap` → `S4` `gl.readPixels` Y-flip).
- Pre-export probes sample a 7×9 grid in the top 62% of frames at `firstSceneMid` and `durationSec / 2` before drawing captions; if a copy strategy reads blank while `S4` or `palette.bg` confirms picture exists, that context is explicitly disposed (`WEBGL_lose_context`) and the chain steps forward, caching the working strategy per tier for the session.
- Every 45th exported frame checks a 15-point pre-caption sentinel; ≥ 80% blank sentinels or all-blank strategies abort with `ExportError('render_blank')` so an empty MP4 is never delivered as success.
- Calibration shares `createExportFrameSource` and a global GPU serializer so on-screen preview (paused via `forcePause`), calibration, and export never overlap excess WebGL contexts.
- Both completed and failed cards offer collapsible, copy-ready diagnostics (`Details`) containing codec, strategy, probe/sentinel summary, frame timing, and browser family (never prompts, script text, or keys).

## Privacy & What's Next
- Rendering, encoding, muxing, and saving happen 100% on-device. Filenames use Unicode-safe slugs (preserving Bengali).
- Next stages: AI/TTS voice (F6c) and visual packs (F7).
