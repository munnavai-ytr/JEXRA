# JEXRA Motion System (M1)

Light, Telegram-style UI motion designed for mid/low-tier mobile GPUs: every UI surface feels responsive without taxing video rendering.

## Core Principles

1. **Compositor-only properties**: Keyframes and transitions animate only `transform`, `translate`, `scale`, `rotate`, `opacity`, `stroke-dashoffset`, and `visibility` (plus flat colour switches on controls). Never `width`, `height`, `top`, `left`, `grid-template-rows`, `box-shadow`, `filter`, or `backdrop-filter`.
2. **Short bounds (90–400 ms)**: Entrances run 180–240 ms, exits run 140–160 ms, tactile press runs 100 ms down / 140 ms release, and error shake finishes in 360 ms. No endless loops except `.jx-shimmer` and active spinners.
3. **Scoped `will-change`**: Applied solely to `.jx-shimmer` and `.jx-toast-enter`, never across lists or cards.
4. **Decoupled from video safety**:
   - **UI animations switch** (`jexra_ui_motion_v1` → `html[data-motion="off"]`, default ON) + `@media (prefers-reduced-motion: reduce)` control all UI chrome motion across the app.
   - **Safe graphics mode** (`html[data-gfx="safe"]`) and **Low-End Device Mode** (`.low-end-mode`) keep `backdrop-filter: none` everywhere and keep **video surfaces** (`.jx-video-zone`) completely still—while leaving app chrome, navigation, sheets, Home, Profile, Settings, and `/new` Idea/Plan/Build animated.

## Timing & Easing Tokens (`app/jx-motion.css`)

| Token | Value | Use |
| --- | --- | --- |
| `--jx-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Sheets, routes, stagger reveals, press release |
| `--jx-ease-spring` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | Active nav icons, checkmarks, switch thumbs |
| `--jx-ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | Sheet/toast/banner exits |

## Classes & Triggers

- **Global press**: `:where(button, [role="button"], summary, a[data-jx-press]):active` uses CSS `scale: 0.96` (opt out via `data-no-press="true"` on timeline clips, ruler marks, playhead, and canvas targets).
- **Route transitions**: `.jx-route-enter` wraps non-`/new` main routes (`Home`, `Profile`, `Settings`).
- **In-flow step transitions**: `.jx-slide-x-fwd` / `.jx-slide-x-back` animate forward/back step switches inside `/new` without remounting the shell or running inside `.jx-video-zone` when Safe graphics / Low-End mode is active.
- **Sheets & confirmations**: `.jx-backdrop-enter` / `.jx-backdrop-exit` (180 ms / 150 ms) and `.jx-sheet-enter` / `.jx-sheet-exit` (200 ms / 160 ms) run inside `BottomSheetFrame`, `ConfirmBottomSheet`, and `ProfileActionSheets`, respecting `busy`.
- **Toasts & offline banner**: `.jx-toast-enter` (220 ms) / `.jx-toast-exit` (140 ms on manual close); `.jx-slide-down` / `.jx-slide-down-exit` for the offline banner and filter bar.
- **Staggers & states**: `.jx-stagger` (`calc(min(var(--i, 0), 8) * 35ms)` cap at 8 items), `.jx-pop` (spring pop on active tab icons and status icons), `.jx-check-draw` (stroke draw on SVG checks), `.jx-chevron` (`data-open="true"` → 90° rotation), `.jx-shake` (360 ms mount shake on `PlanErrorCard`), and `.jx-accordion-enter` (compositor slide-fade reveal on accordion open).

## Intentionally Omitted

- **Progress bar width animations**: Replaced `width` transitions with GPU `transform: scaleX()` from `origin-left`.
- **Height / `grid-template-rows` accordions**: `SmoothAccordion` animates opacity + `translate3d` on open rather than reflowing rows every frame.
- **Long list staggers**: Capped at 8 items (`--i` 0–7) to avoid queued delays.
- **Blur / shadow / glow transitions**: Prohibited for mobile WebGL/compositor headroom.
