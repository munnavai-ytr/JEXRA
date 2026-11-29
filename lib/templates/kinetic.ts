import { SceneItem, SceneLayer } from '@/lib/sceneSchema';
import {
  clampStr,
  makeHeaderAccentLayers,
  makeTemplateBackground,
  parseHighlightRuns,
  resolveAnimDuration,
  stripAsterisks,
  TemplateBuildContext,
} from './shared';

const VALID_ICONS = new Set([
  'ear', 'mic', 'play', 'star', 'check', 'cross', 'bulb', 'clock', 'book',
  'heart', 'lock', 'moon', 'chart', 'user', 'phone', 'globe', 'arrow',
  'target', 'trophy', 'fire', 'sparkles', 'warning', 'question', 'coin',
]);

function pickIcon(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (VALID_ICONS.has(clean)) return clean;
  }
  return fallback;
}

export function buildKineticScene(
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const idx = ctx.sceneIndex ?? 0;
  const sceneKey = `kin_${idx + 1}_${templateId}`;
  const duration = ctx.duration ?? 3.6;
  const { palette, aspect, pace } = ctx;
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  const isLandscape = aspect === '16:9';

  const bg = makeTemplateBackground(palette, 'dots', idx);
  const layers: SceneLayer[] = [
    {
      id: `${sceneKey}_particles`,
      type: 'particles',
      x: 0.5,
      y: 0.5,
      color: palette.accent,
      opacity: 0.4,
      start: 0,
      end: duration,
      animations: [{ preset: 'fadeIn', start: 0, duration: 0.6, easing: 'easeOut' }],
    },
    ...makeHeaderAccentLayers(sceneKey, palette, aspect, pace, duration),
  ];

  switch (templateId) {
    case 'hook': {
      const rawText = clampStr(slots.text, 90, 'Start Here');
      const runs = parseHighlightRuns(rawText, palette.text, 800, palette.accent);
      layers.push(
        {
          id: `${sceneKey}_text`,
          type: 'text',
          text: stripAsterisks(rawText),
          runs,
          fontSize: isPortrait ? 84 : isLandscape ? 72 : 76,
          fontWeight: 800,
          color: palette.text,
          align: 'center',
          maxWidth: 0.84,
          lineHeight: 1.24,
          x: 0.5,
          y: 0.48,
          anchor: 'center',
          start: 0,
          end: duration,
          animations: [
            { preset: 'wordByWord', start: 0.05, duration: resolveAnimDuration(1.35, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_underline`,
          type: 'line',
          x: 0.5,
          y: isPortrait ? 0.72 : 0.78,
          w: isLandscape ? 0.24 : 0.34,
          h: 0.006,
          anchor: 'center',
          fill: palette.accent,
          glow: palette.accent,
          start: 0.2,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.2, duration: resolveAnimDuration(0.65, pace), easing: 'easeOut' },
          ],
        }
      );
      break;
    }

    case 'statement': {
      const rawText = clampStr(slots.text, 120, 'Make every second count');
      const runs = parseHighlightRuns(rawText, palette.text, 700, palette.accent, palette.accent);
      layers.push(
        {
          id: `${sceneKey}_accent_rail`,
          type: 'line',
          x: 0.09,
          y: 0.34,
          x2: 0.09,
          y2: 0.66,
          stroke: palette.accent,
          strokeWidth: 7,
          start: 0,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.05, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_text`,
          type: 'text',
          text: stripAsterisks(rawText),
          runs,
          fontSize: isPortrait ? 62 : isLandscape ? 54 : 58,
          fontWeight: 700,
          color: palette.text,
          align: 'left',
          maxWidth: 0.76,
          lineHeight: 1.32,
          x: 0.14,
          y: 0.5,
          anchor: 'topLeft', // adjusted below to vertically centered left block
          start: 0.05,
          end: duration,
          animations: [
            { preset: 'slideUp', start: 0.05, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
            { preset: 'highlightSweep', start: resolveAnimDuration(0.45, pace), duration: resolveAnimDuration(0.75, pace), easing: 'easeInOut' },
          ],
        }
      );
      // Adjust y and anchor so text sits vertically centered beside the rail
      const lastLayer = layers[layers.length - 1];
      lastLayer.x = 0.53;
      lastLayer.y = 0.5;
      lastLayer.anchor = 'center';
      break;
    }

    case 'list': {
      const title = clampStr(slots.title, 54, '');
      const rawItems = Array.isArray(slots.items) ? slots.items : [];
      const items = rawItems
        .slice(0, 4)
        .map((it) => clampStr(it, 64, ''))
        .filter(Boolean);
      const safeItems = items.length > 0 ? items : ['Point One', 'Point Two', 'Point Three'];

      if (title) {
        layers.push({
          id: `${sceneKey}_title`,
          type: 'text',
          text: stripAsterisks(title),
          runs: parseHighlightRuns(title, palette.text, 800, palette.accent),
          fontSize: isPortrait ? 48 : 42,
          fontWeight: 800,
          color: palette.text,
          align: isLandscape ? 'left' : 'center',
          maxWidth: 0.84,
          x: isLandscape ? 0.08 : 0.5,
          y: isPortrait ? 0.16 : 0.15,
          anchor: isLandscape ? 'topLeft' : 'center',
          start: 0,
          end: duration,
          animations: [
            { preset: 'slideDown', start: 0, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
          ],
        });
      }

      const startY = title ? (isPortrait ? 0.30 : 0.30) : (isPortrait ? 0.24 : 0.22);
      const endY = 0.84;
      const stepY = safeItems.length > 1 ? (endY - startY) / (safeItems.length - 1) : 0;

      if (isLandscape && safeItems.length === 4) {
        // 2x2 grid in landscape 16:9
        const positions = [
          { x: 0.09, y: 0.36 },
          { x: 0.52, y: 0.36 },
          { x: 0.09, y: 0.62 },
          { x: 0.52, y: 0.62 },
        ];
        safeItems.forEach((item, i) => {
          const pos = positions[i];
          const delay = resolveAnimDuration(0.15 + i * 0.32, pace);
          layers.push(
            {
              id: `${sceneKey}_card_${i}`,
              type: 'shape',
              shape: 'roundRect',
              x: pos.x,
              y: pos.y,
              w: 0.39,
              h: 0.2,
              anchor: 'topLeft',
              fill: palette.card,
              radius: 20,
              opacity: 0.92,
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.42, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_dot_${i}`,
              type: 'shape',
              shape: 'circle',
              x: pos.x + 0.045,
              y: pos.y + 0.1,
              w: 0.044,
              h: 0.078,
              anchor: 'center',
              fill: palette.accent,
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.4, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_num_${i}`,
              type: 'text',
              text: String(i + 1),
              fontSize: 28,
              fontWeight: 800,
              color: '#09090b',
              align: 'center',
              maxWidth: 0.06,
              x: pos.x + 0.045,
              y: pos.y + 0.1,
              anchor: 'center',
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.4, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_item_${i}`,
              type: 'text',
              text: stripAsterisks(item),
              runs: parseHighlightRuns(item, palette.text, 600, palette.accent),
              fontSize: 30,
              fontWeight: 600,
              color: palette.text,
              align: 'left',
              maxWidth: 0.28,
              x: pos.x + 0.085,
              y: pos.y + 0.1,
              anchor: 'center',
              start: delay,
              end: duration,
              animations: [
                { preset: 'slideLeft', start: delay, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            }
          );
          // Fix left alignment anchor on item text
          const txtL = layers[layers.length - 1];
          txtL.x = pos.x + 0.22;
          txtL.y = pos.y + 0.1;
          txtL.anchor = 'center';
        });
      } else {
        safeItems.forEach((item, i) => {
          const rowY = safeItems.length === 1 ? 0.5 : startY + i * stepY;
          const delay = resolveAnimDuration(0.15 + i * 0.35, pace);
          layers.push(
            {
              id: `${sceneKey}_row_bg_${i}`,
              type: 'shape',
              shape: 'roundRect',
              x: 0.5,
              y: rowY,
              w: 0.84,
              h: isPortrait ? 0.105 : 0.13,
              anchor: 'center',
              fill: palette.card,
              radius: 22,
              opacity: 0.9,
              start: delay,
              end: duration,
              animations: [
                { preset: 'slideUp', start: delay, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            },
            {
              id: `${sceneKey}_dot_${i}`,
              type: 'shape',
              shape: 'circle',
              x: isLandscape ? 0.13 : 0.155,
              y: rowY,
              w: isLandscape ? 0.044 : 0.075,
              h: isLandscape ? 0.078 : 0.045,
              anchor: 'center',
              fill: palette.accent,
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.42, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_num_${i}`,
              type: 'text',
              text: String(i + 1),
              fontSize: isPortrait ? 30 : 26,
              fontWeight: 800,
              color: '#09090b',
              align: 'center',
              maxWidth: 0.08,
              x: isLandscape ? 0.13 : 0.155,
              y: rowY,
              anchor: 'center',
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.42, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_item_${i}`,
              type: 'text',
              text: stripAsterisks(item),
              runs: parseHighlightRuns(item, palette.text, 600, palette.accent),
              fontSize: isPortrait ? 36 : 32,
              fontWeight: 600,
              color: palette.text,
              align: 'left',
              maxWidth: 0.64,
              x: isLandscape ? 0.51 : 0.55,
              y: rowY,
              anchor: 'center',
              start: delay,
              end: duration,
              animations: [
                { preset: 'slideLeft', start: delay, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            }
          );
        });
      }
      break;
    }

    case 'quote': {
      const text = clampStr(slots.text, 140, 'Small steps every day create lasting change.');
      const author = clampStr(slots.author, 48, '');
      const runs = parseHighlightRuns(text, palette.text, 600, palette.accent);

      layers.push(
        {
          id: `${sceneKey}_mark`,
          type: 'text',
          text: '“',
          fontSize: isPortrait ? 150 : 128,
          fontWeight: 800,
          color: palette.accent,
          opacity: 0.45,
          align: 'center',
          maxWidth: 0.3,
          x: 0.5,
          y: isPortrait ? 0.25 : 0.22,
          anchor: 'center',
          start: 0,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0, duration: resolveAnimDuration(0.5, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_quote`,
          type: 'text',
          text: stripAsterisks(text),
          runs,
          italic: true,
          fontSize: isPortrait ? 50 : 44,
          fontWeight: 600,
          color: palette.text,
          align: 'center',
          maxWidth: 0.82,
          lineHeight: 1.32,
          x: 0.5,
          y: 0.49,
          anchor: 'center',
          start: 0.1,
          end: duration,
          animations: [
            { preset: 'slideUp', start: 0.1, duration: resolveAnimDuration(0.65, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_divider`,
          type: 'line',
          x: 0.5,
          y: isPortrait ? 0.72 : 0.75,
          w: 0.18,
          h: 0.005,
          anchor: 'center',
          fill: palette.accent2,
          start: 0.25,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.25, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
          ],
        }
      );

      if (author) {
        layers.push({
          id: `${sceneKey}_author`,
          type: 'text',
          text: `— ${author}`,
          fontSize: isPortrait ? 30 : 26,
          fontWeight: 600,
          color: palette.muted,
          align: 'center',
          maxWidth: 0.76,
          x: 0.5,
          y: isPortrait ? 0.79 : 0.83,
          anchor: 'center',
          start: 0.35,
          end: duration,
          animations: [
            { preset: 'fadeIn', start: 0.35, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
          ],
        });
      }
      break;
    }

    case 'emphasis': {
      const word = clampStr(slots.word, 28, '100%');
      const sub = clampStr(slots.sub, 84, '');
      layers.push(
        {
          id: `${sceneKey}_halo`,
          type: 'shape',
          shape: 'circle',
          x: 0.5,
          y: sub ? 0.44 : 0.5,
          w: isLandscape ? 0.26 : 0.46,
          h: isLandscape ? 0.46 : 0.26,
          anchor: 'center',
          stroke: palette.accent,
          strokeWidth: 4,
          opacity: 0.35,
          start: 0,
          end: duration,
          animations: [
            { preset: 'zoomIn', start: 0, duration: resolveAnimDuration(0.6, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_word`,
          type: 'text',
          text: stripAsterisks(word),
          fontSize: isPortrait ? 120 : 108,
          fontWeight: 800,
          color: palette.accent,
          glow: palette.accent,
          align: 'center',
          maxWidth: 0.84,
          x: 0.5,
          y: sub ? 0.44 : 0.5,
          anchor: 'center',
          start: 0.05,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.05, duration: resolveAnimDuration(0.55, pace), easing: 'backOut' },
            { preset: 'pulse', start: 0.65, duration: 1.5, easing: 'easeInOut' },
          ],
        }
      );

      if (sub) {
        layers.push({
          id: `${sceneKey}_sub`,
          type: 'text',
          text: stripAsterisks(sub),
          runs: parseHighlightRuns(sub, palette.text, 600, palette.accent2),
          fontSize: isPortrait ? 38 : 34,
          fontWeight: 600,
          color: palette.text,
          align: 'center',
          maxWidth: 0.8,
          x: 0.5,
          y: isPortrait ? 0.68 : 0.75,
          anchor: 'center',
          start: 0.3,
          end: duration,
          animations: [
            { preset: 'slideUp', start: 0.3, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
          ],
        });
      }
      break;
    }

    case 'cta':
    default: {
      const text = clampStr(slots.text, 80, 'Start Today');
      const sub = clampStr(slots.sub, 84, '');
      const iconName = pickIcon(slots.icon, 'sparkles');
      const runs = parseHighlightRuns(text, palette.text, 800, palette.accent);

      layers.push(
        {
          id: `${sceneKey}_icon_badge`,
          type: 'shape',
          shape: 'circle',
          x: 0.5,
          y: isPortrait ? 0.3 : 0.26,
          w: isLandscape ? 0.1 : 0.16,
          h: isLandscape ? 0.18 : 0.095,
          anchor: 'center',
          fill: palette.card,
          stroke: palette.accent,
          strokeWidth: 3,
          start: 0,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_icon`,
          type: 'icon',
          name: iconName,
          size: isPortrait ? 64 : 56,
          color: palette.accent,
          strokeWidth: 2.2,
          x: 0.5,
          y: isPortrait ? 0.3 : 0.26,
          start: 0.05,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.05, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
            { preset: 'float', start: 0.5, duration: 2, easing: 'easeInOut' },
          ],
        },
        {
          id: `${sceneKey}_text`,
          type: 'text',
          text: stripAsterisks(text),
          runs,
          fontSize: isPortrait ? 64 : 56,
          fontWeight: 800,
          color: palette.text,
          align: 'center',
          maxWidth: 0.84,
          x: 0.5,
          y: 0.5,
          anchor: 'center',
          start: 0.12,
          end: duration,
          animations: [
            { preset: 'zoomIn', start: 0.12, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_bar`,
          type: 'line',
          x: 0.5,
          y: isPortrait ? 0.65 : 0.69,
          w: 0.26,
          h: 0.006,
          anchor: 'center',
          fill: palette.accent,
          start: 0.25,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.25, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
          ],
        }
      );

      if (sub) {
        layers.push({
          id: `${sceneKey}_sub`,
          type: 'text',
          text: stripAsterisks(sub),
          fontSize: isPortrait ? 32 : 28,
          fontWeight: 500,
          color: palette.muted,
          align: 'center',
          maxWidth: 0.8,
          x: 0.5,
          y: isPortrait ? 0.74 : 0.8,
          anchor: 'center',
          start: 0.35,
          end: duration,
          animations: [
            { preset: 'fadeIn', start: 0.35, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
          ],
        });
      }
      break;
    }
  }

  return {
    id: `scene_${idx + 1}`,
    duration,
    background: bg,
    narration: ctx.narration ?? '',
    transitionOut: ctx.transitionOut ?? { type: 'fade', duration: 0.4 },
    layers,
    template: templateId,
    slots,
  };
}
