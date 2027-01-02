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
      4. Optional voice (from IndexedDB): decode → fade envelope → gain + hard limit ±0.98
         → linear resample (48/44.1 kHz) → offset/pad → 1 s AudioData chunks
      5. Lazy-loaded mp4-muxer@5.2.2 (ArrayBufferTarget, fastStart in-memory)
      6. finalize() → Blob (video/mp4) → Save / Share / inline preview
```

## Voice Fade

- Optional `fadeInSec` and `fadeOutSec` live on `spec.audio.voice` (range `0..3 s`, step `0.1 s`; `0` or absent means Off).
- The fade belongs to the voice file itself (not the timeline) and never changes video length, scene lengths, caption timing, or voice offset.
- Export applies `applyFadeEnvelope()` from `lib/engine/voice/fade.ts` on raw decoded samples before gain scaling and hard limiting. When both fades are `0`, the original sample buffer is returned unchanged.
- Live Preview uses the same `fadeGainAt()` function against the `<audio>` element's own `currentTime` and `duration`.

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
- Preview draws captions onto a separate transparent overlay canvas (`clear: true`), whereas export draws directly onto the rendered composite canvas (`clear: false`) so `clearRect` never wipes the copied 3D scene.
- Pre-export probes sample a 7×9 top-62% grid pre-caption (`S1`–`S4` check), while export sentinels run post-caption on frame 0 and every 45th frame before `new VideoFrame(...)`; blank frames abort with `ExportError('render_blank')`.
- Calibration shares `createExportFrameSource` and a global GPU serializer so on-screen preview (paused via `forcePause`), calibration, and export never overlap excess WebGL contexts.
- Both completed and failed cards offer collapsible, copy-ready diagnostics (`Details`) containing codec, strategy, pre-caption probe, `sentinel: post-caption`, frame timing, and browser family.

## Privacy & What's Next
- Rendering, encoding, muxing, and saving happen 100% on-device. Filenames use Unicode-safe slugs (preserving Bengali).
- Next stages: AI/TTS voice (F6c) and visual packs (F7).
