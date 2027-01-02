# Graphics Compatibility & Safe Graphics Mode

JEXRA avoids Android Chrome compositor corruption during WebGL playback and AI voice / MP4 export work through four safeguards:

1. **Opaque Fixed Chrome**: Fixed/sticky surfaces (`AppShell` bottom nav, `ToastContainer`, `PlanStep` footer, `SubScreenShell` header) use opaque solid surfaces without `backdrop-filter: blur(...)` or permanent `will-change` hints.
2. **Pause Preview During Heavy Work & Sheets**: `PreviewStep` passes `forcePause` to `VideoPreviewPlayer` while generating/aligning voice, exporting MP4, or showing modal bottom sheets. No continuous CSS `animate-spin` or GPU progress transitions run during voice or export jobs; `VoiceCard` uses a 1 s JS elapsed counter and discrete stepped progress bars.
3. **Stage Isolation (`VideoPreviewPlayer`)**: The 9:16 preview stage is wrapped with `isolation: isolate; contain: layout paint;` over un-transformed WebGL/2D canvases.
4. **Safe Graphics Mode & Graphics Info (`Settings -> Advanced -> Developer`)**:
   - Available to every user (non-admin inclusive).
   - Stored in `localStorage` (`jexra_safe_gfx_v1`) and applied before first paint as `html[data-gfx="safe"]` by `app/layout.tsx`, disabling animations/transitions/backdrop-filter and limiting `VideoPreviewPlayer` to one frame per user action (no `requestAnimationFrame` loop) with the stats HUD collapsed by default.
   - Displays a copyable **Graphics info** report (browser version, device memory/cores/DPR/screen, WebGL2 unmasked vendor/renderer via `WEBGL_debug_renderer_info`, texture/renderbuffer limits, WebCodecs availability, and session `webglcontextlost`/`webglcontextrestored` counts).
