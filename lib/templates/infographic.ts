import { SceneItem, SceneLayer } from '@/lib/sceneSchema';
import {
  clampStr,
  isBengaliLang,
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

export function buildInfographicScene(
  templateId: string,
  slots: Record<string, unknown>,
  ctx: TemplateBuildContext
): SceneItem {
  const idx = ctx.sceneIndex ?? 0;
  const sceneKey = `inf_${idx + 1}_${templateId}`;
  const duration = ctx.duration ?? 3.8;
  const { palette, aspect, pace, language } = ctx;
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  const isLandscape = aspect === '16:9';
  const isBn = isBengaliLang(language);

  const bg = makeTemplateBackground(palette, 'grid', idx);
  const layers: SceneLayer[] = [
    ...makeHeaderAccentLayers(sceneKey, palette, aspect, pace, duration),
  ];

  switch (templateId) {
    case 'title': {
      const title = clampStr(slots.title, 76, 'Key Insights');
      const subtitle = clampStr(slots.subtitle, 96, '');
      const iconName = pickIcon(slots.icon, 'chart');
      const runs = parseHighlightRuns(title, palette.text, 800, palette.accent);

      if (isLandscape) {
        layers.push(
          {
            id: `${sceneKey}_card`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: 0.52,
            w: 0.84,
            h: 0.58,
            anchor: 'center',
            fill: palette.card,
            radius: 32,
            shadow: { blur: 24, color: 'rgba(0,0,0,0.16)', y: 10 },
            start: 0,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_icon_ring`,
            type: 'shape',
            shape: 'circle',
            x: 0.23,
            y: 0.52,
            w: 0.14,
            h: 0.25,
            anchor: 'center',
            fill: palette.bg[0],
            stroke: palette.accent,
            strokeWidth: 4,
            start: 0.08,
            end: duration,
            animations: [
              { preset: 'popIn', start: 0.08, duration: resolveAnimDuration(0.5, pace), easing: 'backOut' },
            ],
          },
          {
            id: `${sceneKey}_icon`,
            type: 'icon',
            name: iconName,
            size: 72,
            color: palette.accent,
            strokeWidth: 2.2,
            x: 0.23,
            y: 0.52,
            start: 0.12,
            end: duration,
            animations: [
              { preset: 'popIn', start: 0.12, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
            ],
          },
          {
            id: `${sceneKey}_title`,
            type: 'text',
            text: stripAsterisks(title),
            runs,
            fontSize: 56,
            fontWeight: 800,
            color: palette.text,
            align: 'left',
            maxWidth: 0.5,
            x: 0.61,
            y: subtitle ? 0.44 : 0.52,
            anchor: 'center',
            start: 0.15,
            end: duration,
            animations: [
              { preset: 'slideLeft', start: 0.15, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
            ],
          }
        );

        if (subtitle) {
          layers.push({
            id: `${sceneKey}_sub`,
            type: 'text',
            text: stripAsterisks(subtitle),
            fontSize: 28,
            fontWeight: 500,
            color: palette.muted,
            align: 'left',
            maxWidth: 0.5,
            x: 0.61,
            y: 0.65,
            anchor: 'center',
            start: 0.28,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.28, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          });
        }
      } else {
        layers.push(
          {
            id: `${sceneKey}_card`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: 0.51,
            w: 0.84,
            h: isPortrait ? 0.52 : 0.64,
            anchor: 'center',
            fill: palette.card,
            radius: 32,
            shadow: { blur: 24, color: 'rgba(0,0,0,0.16)', y: 10 },
            start: 0,
            end: duration,
            animations: [
              { preset: 'slideUp', start: 0, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_icon_ring`,
            type: 'shape',
            shape: 'circle',
            x: 0.5,
            y: isPortrait ? 0.34 : 0.3,
            w: 0.19,
            h: isPortrait ? 0.11 : 0.18,
            anchor: 'center',
            fill: palette.bg[0],
            stroke: palette.accent,
            strokeWidth: 4,
            start: 0.1,
            end: duration,
            animations: [
              { preset: 'popIn', start: 0.1, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
            ],
          },
          {
            id: `${sceneKey}_icon`,
            type: 'icon',
            name: iconName,
            size: 68,
            color: palette.accent,
            strokeWidth: 2.2,
            x: 0.5,
            y: isPortrait ? 0.34 : 0.3,
            start: 0.12,
            end: duration,
            animations: [
              { preset: 'popIn', start: 0.12, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
            ],
          },
          {
            id: `${sceneKey}_title`,
            type: 'text',
            text: stripAsterisks(title),
            runs,
            fontSize: isPortrait ? 60 : 54,
            fontWeight: 800,
            color: palette.text,
            align: 'center',
            maxWidth: 0.74,
            x: 0.5,
            y: 0.51,
            anchor: 'center',
            start: 0.18,
            end: duration,
            animations: [
              { preset: 'slideUp', start: 0.18, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_rule`,
            type: 'line',
            x: 0.5,
            y: isPortrait ? 0.62 : 0.65,
            w: 0.22,
            h: 0.005,
            anchor: 'center',
            fill: palette.accent,
            start: 0.25,
            end: duration,
            animations: [
              { preset: 'drawOn', start: 0.25, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          }
        );

        if (subtitle) {
          layers.push({
            id: `${sceneKey}_sub`,
            type: 'text',
            text: stripAsterisks(subtitle),
            fontSize: 30,
            fontWeight: 500,
            color: palette.muted,
            align: 'center',
            maxWidth: 0.72,
            x: 0.5,
            y: isPortrait ? 0.69 : 0.74,
            anchor: 'center',
            start: 0.32,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.32, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          });
        }
      }
      break;
    }

    case 'stat': {
      const numVal = typeof slots.value === 'number' && Number.isFinite(slots.value)
        ? slots.value
        : Number(slots.value) || 3;
      const prefix = clampStr(slots.prefix, 8, '');
      const suffix = clampStr(slots.suffix, 10, '');
      const label = clampStr(slots.label, 80, 'Faster Results');
      const iconName = pickIcon(slots.icon, 'chart');

      layers.push(
        {
          id: `${sceneKey}_card`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: 0.51,
          w: 0.84,
          h: isPortrait ? 0.52 : 0.66,
          anchor: 'center',
          fill: palette.card,
          radius: 32,
          shadow: { blur: 24, color: 'rgba(0,0,0,0.16)', y: 10 },
          start: 0,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_ring`,
          type: 'shape',
          shape: 'circle',
          x: 0.5,
          y: isPortrait ? 0.42 : 0.42,
          w: isLandscape ? 0.22 : 0.42,
          h: isLandscape ? 0.39 : 0.24,
          anchor: 'center',
          stroke: palette.accent,
          strokeWidth: 4,
          opacity: 0.35,
          start: 0.08,
          end: duration,
          animations: [
            { preset: 'zoomIn', start: 0.08, duration: resolveAnimDuration(0.6, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_icon`,
          type: 'icon',
          name: iconName,
          size: 46,
          color: palette.accent2,
          x: isLandscape ? 0.84 : 0.8,
          y: isPortrait ? 0.30 : 0.26,
          start: 0.15,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.15, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_counter`,
          type: 'text',
          counter: {
            from: 0,
            to: numVal,
            prefix,
            suffix,
            digits: isBn ? 'bn' : 'en',
          },
          fontSize: isPortrait ? 112 : 96,
          fontWeight: 800,
          color: palette.accent,
          align: 'center',
          maxWidth: 0.74,
          x: 0.5,
          y: 0.42,
          anchor: 'center',
          start: 0.1,
          end: duration,
          animations: [
            { preset: 'countUp', start: 0.1, duration: resolveAnimDuration(1.15, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_underline`,
          type: 'line',
          x: 0.5,
          y: isPortrait ? 0.58 : 0.62,
          w: 0.28,
          h: 0.006,
          anchor: 'center',
          fill: palette.accent,
          start: 0.2,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.2, duration: resolveAnimDuration(0.55, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_label`,
          type: 'text',
          text: stripAsterisks(label),
          runs: parseHighlightRuns(label, palette.text, 700, palette.accent),
          fontSize: isPortrait ? 40 : 34,
          fontWeight: 700,
          color: palette.text,
          align: 'center',
          maxWidth: 0.72,
          x: 0.5,
          y: isPortrait ? 0.67 : 0.73,
          anchor: 'center',
          start: 0.25,
          end: duration,
          animations: [
            { preset: 'slideUp', start: 0.25, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
          ],
        }
      );
      break;
    }

    case 'compare': {
      const leftTitle = clampStr(slots.leftTitle, 32, 'Before');
      const rightTitle = clampStr(slots.rightTitle, 32, 'After');
      const leftPts = (Array.isArray(slots.leftPoints) ? slots.leftPoints : [])
        .slice(0, 3)
        .map((p) => clampStr(p, 48, ''))
        .filter(Boolean);
      const rightPts = (Array.isArray(slots.rightPoints) ? slots.rightPoints : [])
        .slice(0, 3)
        .map((p) => clampStr(p, 48, ''))
        .filter(Boolean);

      const lPoints = leftPts.length > 0 ? leftPts : ['Old way'];
      const rPoints = rightPts.length > 0 ? rightPts : ['New way'];

      if (isLandscape || aspect === '1:1') {
        // Side-by-side cards
        const cardW = 0.39;
        const cardH = isLandscape ? 0.64 : 0.58;
        const cardY = 0.52;
        layers.push(
          {
            id: `${sceneKey}_left_card`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.275,
            y: cardY,
            w: cardW,
            h: cardH,
            anchor: 'center',
            fill: palette.card,
            stroke: palette.muted,
            strokeWidth: 2,
            radius: 26,
            start: 0,
            end: duration,
            animations: [
              { preset: 'slideRight', start: 0, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_left_title`,
            type: 'text',
            text: leftTitle,
            fontSize: 38,
            fontWeight: 800,
            color: palette.muted,
            align: 'center',
            maxWidth: 0.34,
            x: 0.275,
            y: cardY - cardH * 0.32,
            anchor: 'center',
            start: 0.08,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.08, duration: resolveAnimDuration(0.4, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_left_pts`,
            type: 'text',
            text: lPoints.map((p) => `• ${p}`).join('\n'),
            fontSize: 28,
            fontWeight: 500,
            color: palette.text,
            align: 'left',
            maxWidth: 0.32,
            lineHeight: 1.4,
            x: 0.275,
            y: cardY + cardH * 0.08,
            anchor: 'center',
            start: 0.16,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.16, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_right_card`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.725,
            y: cardY,
            w: cardW,
            h: cardH,
            anchor: 'center',
            fill: palette.card,
            stroke: palette.accent,
            strokeWidth: 3.5,
            radius: 26,
            start: 0.12,
            end: duration,
            animations: [
              { preset: 'slideLeft', start: 0.12, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_right_title`,
            type: 'text',
            text: rightTitle,
            fontSize: 38,
            fontWeight: 800,
            color: palette.accent,
            align: 'center',
            maxWidth: 0.34,
            x: 0.725,
            y: cardY - cardH * 0.32,
            anchor: 'center',
            start: 0.2,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.2, duration: resolveAnimDuration(0.4, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_right_pts`,
            type: 'text',
            text: rPoints.map((p) => `✓ ${p}`).join('\n'),
            fontSize: 28,
            fontWeight: 600,
            color: palette.text,
            align: 'left',
            maxWidth: 0.32,
            lineHeight: 1.4,
            x: 0.725,
            y: cardY + cardH * 0.08,
            anchor: 'center',
            start: 0.26,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.26, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            ],
          }
        );
      } else {
        // Vertical stacked cards for 9:16 / 4:5
        layers.push(
          {
            id: `${sceneKey}_top_card`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: 0.29,
            w: 0.84,
            h: 0.32,
            anchor: 'center',
            fill: palette.card,
            stroke: palette.muted,
            strokeWidth: 2,
            radius: 28,
            start: 0,
            end: duration,
            animations: [
              { preset: 'slideDown', start: 0, duration: resolveAnimDuration(0.48, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_left_title`,
            type: 'text',
            text: leftTitle,
            fontSize: 40,
            fontWeight: 800,
            color: palette.muted,
            align: 'center',
            maxWidth: 0.74,
            x: 0.5,
            y: 0.19,
            anchor: 'center',
            start: 0.08,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.08, duration: resolveAnimDuration(0.4, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_left_pts`,
            type: 'text',
            text: lPoints.map((p) => `• ${p}`).join('\n'),
            fontSize: 32,
            fontWeight: 500,
            color: palette.text,
            align: 'center',
            maxWidth: 0.74,
            lineHeight: 1.38,
            x: 0.5,
            y: 0.32,
            anchor: 'center',
            start: 0.15,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.15, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_bottom_card`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.5,
            y: 0.72,
            w: 0.84,
            h: 0.32,
            anchor: 'center',
            fill: palette.card,
            stroke: palette.accent,
            strokeWidth: 3.5,
            radius: 28,
            start: 0.15,
            end: duration,
            animations: [
              { preset: 'slideUp', start: 0.15, duration: resolveAnimDuration(0.48, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_right_title`,
            type: 'text',
            text: rightTitle,
            fontSize: 40,
            fontWeight: 800,
            color: palette.accent,
            align: 'center',
            maxWidth: 0.74,
            x: 0.5,
            y: 0.62,
            anchor: 'center',
            start: 0.22,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.22, duration: resolveAnimDuration(0.4, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_right_pts`,
            type: 'text',
            text: rPoints.map((p) => `✓ ${p}`).join('\n'),
            fontSize: 32,
            fontWeight: 600,
            color: palette.text,
            align: 'center',
            maxWidth: 0.74,
            lineHeight: 1.38,
            x: 0.5,
            y: 0.75,
            anchor: 'center',
            start: 0.28,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: 0.28, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
            ],
          }
        );
      }

      // VS Badge in exact center
      layers.push(
        {
          id: `${sceneKey}_vs_circle`,
          type: 'shape',
          shape: 'circle',
          x: 0.5,
          y: 0.51,
          w: isLandscape ? 0.08 : 0.14,
          h: isLandscape ? 0.14 : 0.08,
          anchor: 'center',
          fill: palette.accent,
          shadow: { blur: 16, color: 'rgba(0,0,0,0.28)', y: 4 },
          start: 0.2,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.2, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_vs_text`,
          type: 'text',
          text: 'VS',
          fontSize: 28,
          fontWeight: 800,
          color: '#FFFFFF',
          align: 'center',
          maxWidth: 0.12,
          x: 0.5,
          y: 0.51,
          anchor: 'center',
          start: 0.22,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.22, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        }
      );
      break;
    }

    case 'bars': {
      const title = clampStr(slots.title, 56, '');
      const rawItems = Array.isArray(slots.items) ? slots.items : [];
      const items = rawItems.slice(0, 5).map((it, i) => {
        const rec = (it && typeof it === 'object' ? it : {}) as { label?: unknown; value?: unknown };
        const rawVal = Number(rec.value);
        const value = Number.isFinite(rawVal) ? Math.min(100, Math.max(5, Math.round(rawVal))) : 60;
        return {
          label: clampStr(rec.label, 38, `Metric ${i + 1}`),
          value,
        };
      });
      const safeItems =
        items.length > 0
          ? items
          : [
              { label: 'Speed', value: 85 },
              { label: 'Clarity', value: 72 },
              { label: 'Focus', value: 90 },
            ];

      if (title) {
        layers.push({
          id: `${sceneKey}_title`,
          type: 'text',
          text: stripAsterisks(title),
          runs: parseHighlightRuns(title, palette.text, 800, palette.accent),
          fontSize: isPortrait ? 46 : 40,
          fontWeight: 800,
          color: palette.text,
          align: 'left',
          maxWidth: 0.84,
          x: 0.08,
          y: isPortrait ? 0.15 : 0.15,
          anchor: 'topLeft',
          start: 0,
          end: duration,
          animations: [
            { preset: 'slideDown', start: 0, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
          ],
        });
      }

      const startY = title ? 0.3 : 0.22;
      const endY = 0.84;
      const stepY = safeItems.length > 1 ? (endY - startY) / (safeItems.length - 1) : 0;
      const trackW = 0.84;
      const barH = isPortrait ? 0.028 : 0.042;

      safeItems.forEach((item, i) => {
        const rowY = safeItems.length === 1 ? 0.5 : startY + i * stepY;
        const delay = resolveAnimDuration(0.12 + i * 0.22, pace);
        const fillColor = i % 2 === 0 ? palette.accent : palette.accent2;
        const fillW = Math.max(0.05, (item.value / 100) * trackW);

        layers.push(
          {
            id: `${sceneKey}_lbl_${i}`,
            type: 'text',
            text: item.label,
            fontSize: isPortrait ? 30 : 26,
            fontWeight: 600,
            color: palette.text,
            align: 'left',
            maxWidth: 0.65,
            x: 0.08,
            y: rowY - 0.042,
            anchor: 'topLeft',
            start: delay,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: delay, duration: resolveAnimDuration(0.38, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_val_${i}`,
            type: 'text',
            counter: {
              from: 0,
              to: item.value,
              suffix: '%',
              digits: isBn ? 'bn' : 'en',
            },
            fontSize: isPortrait ? 30 : 26,
            fontWeight: 800,
            color: fillColor,
            align: 'right',
            maxWidth: 0.2,
            x: 0.92,
            y: rowY - 0.042,
            anchor: 'topRight',
            start: delay,
            end: duration,
            animations: [
              { preset: 'countUp', start: delay, duration: resolveAnimDuration(0.85, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_track_${i}`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.08,
            y: rowY + 0.008,
            w: trackW,
            h: barH,
            anchor: 'topLeft',
            fill: palette.card,
            radius: 14,
            opacity: 0.85,
            start: delay,
            end: duration,
            animations: [
              { preset: 'fadeIn', start: delay, duration: resolveAnimDuration(0.3, pace), easing: 'easeOut' },
            ],
          },
          {
            id: `${sceneKey}_bar_${i}`,
            type: 'shape',
            shape: 'roundRect',
            x: 0.08,
            y: rowY + 0.008,
            w: fillW,
            h: barH,
            anchor: 'topLeft',
            fill: fillColor,
            radius: 14,
            start: delay + 0.05,
            end: duration,
            animations: [
              { preset: 'growBar', start: delay + 0.05, duration: resolveAnimDuration(0.85, pace), easing: 'easeOut' },
            ],
          }
        );
      });
      break;
    }

    case 'steps': {
      const title = clampStr(slots.title, 54, '');
      const rawSteps = Array.isArray(slots.steps) ? slots.steps : [];
      const steps = rawSteps
        .slice(0, 4)
        .map((s) => clampStr(s, 62, ''))
        .filter(Boolean);
      const safeSteps = steps.length > 0 ? steps : ['Step 1', 'Step 2', 'Step 3'];

      if (title) {
        layers.push({
          id: `${sceneKey}_title`,
          type: 'text',
          text: stripAsterisks(title),
          runs: parseHighlightRuns(title, palette.text, 800, palette.accent),
          fontSize: isPortrait ? 46 : 40,
          fontWeight: 800,
          color: palette.text,
          align: 'center',
          maxWidth: 0.84,
          x: 0.5,
          y: isPortrait ? 0.15 : 0.15,
          anchor: 'center',
          start: 0,
          end: duration,
          animations: [
            { preset: 'slideDown', start: 0, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
          ],
        });
      }

      if (isLandscape) {
        // Horizontal cards across 16:9
        const count = safeSteps.length;
        const margin = 0.08;
        const gap = 0.025;
        const cardW = (1 - margin * 2 - gap * (count - 1)) / count;

        layers.push({
          id: `${sceneKey}_conn`,
          type: 'line',
          x: margin + cardW * 0.5,
          y: 0.38,
          x2: 1 - margin - cardW * 0.5,
          y2: 0.38,
          stroke: palette.accent,
          strokeWidth: 4,
          opacity: 0.4,
          start: 0.1,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.1, duration: resolveAnimDuration(0.9, pace), easing: 'easeOut' },
          ],
        });

        safeSteps.forEach((step, i) => {
          const cx = margin + i * (cardW + gap) + cardW / 2;
          const delay = resolveAnimDuration(0.15 + i * 0.3, pace);
          layers.push(
            {
              id: `${sceneKey}_card_${i}`,
              type: 'shape',
              shape: 'roundRect',
              x: cx,
              y: 0.58,
              w: cardW,
              h: 0.44,
              anchor: 'center',
              fill: palette.card,
              radius: 24,
              shadow: { blur: 16, color: 'rgba(0,0,0,0.12)', y: 6 },
              start: delay,
              end: duration,
              animations: [
                { preset: 'slideUp', start: delay, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            },
            {
              id: `${sceneKey}_badge_${i}`,
              type: 'shape',
              shape: 'circle',
              x: cx,
              y: 0.38,
              w: 0.055,
              h: 0.098,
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
              fontSize: 28,
              fontWeight: 800,
              color: '#FFFFFF',
              align: 'center',
              maxWidth: 0.06,
              x: cx,
              y: 0.38,
              anchor: 'center',
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.42, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_txt_${i}`,
              type: 'text',
              text: stripAsterisks(step),
              runs: parseHighlightRuns(step, palette.text, 600, palette.accent),
              fontSize: 28,
              fontWeight: 600,
              color: palette.text,
              align: 'center',
              maxWidth: cardW - 0.04,
              x: cx,
              y: 0.62,
              anchor: 'center',
              start: delay + 0.05,
              end: duration,
              animations: [
                { preset: 'fadeIn', start: delay + 0.05, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            }
          );
        });
      } else {
        const startY = title ? 0.3 : 0.24;
        const endY = 0.83;
        const stepY = safeSteps.length > 1 ? (endY - startY) / (safeSteps.length - 1) : 0;

        layers.push({
          id: `${sceneKey}_conn`,
          type: 'line',
          x: 0.16,
          y: startY,
          x2: 0.16,
          y2: endY,
          stroke: palette.accent,
          strokeWidth: 4,
          opacity: 0.4,
          start: 0.1,
          end: duration,
          animations: [
            { preset: 'drawOn', start: 0.1, duration: resolveAnimDuration(0.9, pace), easing: 'easeOut' },
          ],
        });

        safeSteps.forEach((step, i) => {
          const rowY = safeSteps.length === 1 ? 0.5 : startY + i * stepY;
          const delay = resolveAnimDuration(0.14 + i * 0.32, pace);
          layers.push(
            {
              id: `${sceneKey}_card_${i}`,
              type: 'shape',
              shape: 'roundRect',
              x: 0.56,
              y: rowY,
              w: 0.68,
              h: isPortrait ? 0.11 : 0.14,
              anchor: 'center',
              fill: palette.card,
              radius: 22,
              shadow: { blur: 14, color: 'rgba(0,0,0,0.12)', y: 5 },
              start: delay,
              end: duration,
              animations: [
                { preset: 'slideLeft', start: delay, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            },
            {
              id: `${sceneKey}_badge_${i}`,
              type: 'shape',
              shape: 'circle',
              x: 0.16,
              y: rowY,
              w: isPortrait ? 0.085 : 0.075,
              h: isPortrait ? 0.048 : 0.075,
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
              fontSize: 28,
              fontWeight: 800,
              color: '#FFFFFF',
              align: 'center',
              maxWidth: 0.08,
              x: 0.16,
              y: rowY,
              anchor: 'center',
              start: delay,
              end: duration,
              animations: [
                { preset: 'popIn', start: delay, duration: resolveAnimDuration(0.42, pace), easing: 'backOut' },
              ],
            },
            {
              id: `${sceneKey}_txt_${i}`,
              type: 'text',
              text: stripAsterisks(step),
              runs: parseHighlightRuns(step, palette.text, 600, palette.accent),
              fontSize: isPortrait ? 34 : 30,
              fontWeight: 600,
              color: palette.text,
              align: 'left',
              maxWidth: 0.58,
              x: 0.56,
              y: rowY,
              anchor: 'center',
              start: delay + 0.04,
              end: duration,
              animations: [
                { preset: 'fadeIn', start: delay + 0.04, duration: resolveAnimDuration(0.45, pace), easing: 'easeOut' },
              ],
            }
          );
        });
      }
      break;
    }

    case 'takeaway':
    default: {
      const text = clampStr(slots.text, 120, 'Remember this key insight');
      const iconName = pickIcon(slots.icon, 'bulb');
      const runs = parseHighlightRuns(text, palette.text, 700, palette.accent, palette.accent);

      layers.push(
        {
          id: `${sceneKey}_card`,
          type: 'shape',
          shape: 'roundRect',
          x: 0.5,
          y: 0.52,
          w: 0.84,
          h: isPortrait ? 0.44 : 0.56,
          anchor: 'center',
          fill: palette.card,
          stroke: palette.accent,
          strokeWidth: 3,
          radius: 32,
          shadow: { blur: 24, color: 'rgba(0,0,0,0.16)', y: 10 },
          start: 0,
          end: duration,
          animations: [
            { preset: 'zoomIn', start: 0, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
          ],
        },
        {
          id: `${sceneKey}_icon_badge`,
          type: 'shape',
          shape: 'circle',
          x: 0.5,
          y: isPortrait ? 0.3 : 0.24,
          w: isLandscape ? 0.095 : 0.16,
          h: isLandscape ? 0.17 : 0.09,
          anchor: 'center',
          fill: palette.accent,
          start: 0.1,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.1, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_icon`,
          type: 'icon',
          name: iconName,
          size: 54,
          color: '#FFFFFF',
          strokeWidth: 2.3,
          x: 0.5,
          y: isPortrait ? 0.3 : 0.24,
          start: 0.12,
          end: duration,
          animations: [
            { preset: 'popIn', start: 0.12, duration: resolveAnimDuration(0.45, pace), easing: 'backOut' },
          ],
        },
        {
          id: `${sceneKey}_text`,
          type: 'text',
          text: stripAsterisks(text),
          runs,
          fontSize: isPortrait ? 48 : 44,
          fontWeight: 700,
          color: palette.text,
          align: 'center',
          maxWidth: 0.74,
          lineHeight: 1.32,
          x: 0.5,
          y: 0.55,
          anchor: 'center',
          start: 0.2,
          end: duration,
          animations: [
            { preset: 'slideUp', start: 0.2, duration: resolveAnimDuration(0.5, pace), easing: 'easeOut' },
            { preset: 'highlightSweep', start: resolveAnimDuration(0.55, pace), duration: resolveAnimDuration(0.65, pace), easing: 'easeInOut' },
          ],
        }
      );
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
