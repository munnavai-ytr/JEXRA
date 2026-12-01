import { CameraKeyframe, LayerMotionKeyframe, SceneLayer } from '@/lib/sceneSchema';
import { sizeFor } from './tokens';
import { Box, ComponentCompileContext, ShotFxItem } from './types';
import { aspectY, boxCenter, clamp, nextId } from './components/helpers';

const CURSOR_PATH_D = 'M 16 8 L 16 80 L 34 62 L 48 90 L 58 85 L 44 58 L 70 58 Z';

export function compileShotFx(
  fxList: ShotFxItem[] | undefined,
  ctx: ComponentCompileContext
): { extraLayers: SceneLayer[]; camera?: CameraKeyframe[] } {
  if (!Array.isArray(fxList) || fxList.length === 0) {
    return { extraLayers: [] };
  }

  const extraLayers: SceneLayer[] = [];
  const motionKeyframes: LayerMotionKeyframe[] = [];
  const cameraKeyframes: CameraKeyframe[] = [];
  let cursorInitPos: { x: number; y: number } | null = null;

  for (const fx of fxList) {
    const t = clamp(Number(fx.t) || 0.6, 0.1, Math.max(0.3, ctx.duration - 0.25));

    // Focus camera zoom toward a target node
    const focusId = fx.focus || (fx.zoom ? fx.to : undefined);
    if (focusId) {
      const targetBox: Box | undefined = ctx.nodeBoxes.get(focusId);
      if (targetBox) {
        const { cx, cy } = boxCenter(targetBox);
        const zoom = clamp(Number(fx.zoom) || 1.68, 1.32, 2.15);
        if (cameraKeyframes.length === 0) {
          cameraKeyframes.push({ t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: 'easeInOut' });
        }
        cameraKeyframes.push({
          t: Math.max(0.15, t - 0.25),
          zoom,
          cx: clamp(cx, 0.15, 0.85),
          cy: clamp(cy, 0.15, 0.85),
          easing: 'easeInOut',
        });
      }
    }

    // Cursor move / click / type
    if (fx.to && (fx.act === 'move' || fx.act === 'click' || fx.act === 'type' || !fx.focus)) {
      const targetBox = ctx.nodeBoxes.get(fx.to);
      if (!targetBox) continue;
      const { cx, cy } = boxCenter(targetBox);

      if (!cursorInitPos) {
        cursorInitPos = {
          x: clamp(cx + 0.16, 0.15, 0.88),
          y: clamp(cy + 0.16, 0.15, 0.88),
        };
        motionKeyframes.push({
          t: Math.max(0.05, t - 0.45),
          x: cursorInitPos.x,
          y: cursorInitPos.y,
          easing: 'easeOut',
        });
      }

      motionKeyframes.push({
        t,
        x: cx,
        y: cy,
        easing: 'easeInOut',
      });

      if (fx.act === 'click') {
        extraLayers.push({
          id: nextId(ctx, 'fx_ripple'),
          type: 'shape',
          shape: 'circle',
          x: cx,
          y: cy,
          w: 0.088,
          h: aspectY(0.088, ctx.width, ctx.height),
          stroke: ctx.look.accent,
          strokeWidth: sizeFor('stroke', ctx),
          anchor: 'center',
          start: t,
          end: Math.min(ctx.duration, t + 0.75),
          animations: [{ preset: 'ripple', start: t, duration: 0.55, easing: 'easeOut' }],
        });
        extraLayers.push({
          id: nextId(ctx, 'fx_hl'),
          type: 'shape',
          shape: 'roundRect',
          x: cx,
          y: cy,
          w: targetBox.w + 0.015,
          h: targetBox.h + 0.015,
          radius: sizeFor('radius-xs', ctx),
          stroke: ctx.look.accent,
          strokeWidth: sizeFor('stroke-thin', ctx),
          anchor: 'center',
          start: t,
          end: ctx.duration,
          animations: [{ preset: 'pulse', start: t, duration: 0.9, easing: 'easeInOut' }],
        });
      }
    }
  }

  // Return camera smoothly to full frame with a calm 0.8s ending hold
  if (cameraKeyframes.length > 0 && ctx.duration > 2.2) {
    const settleT = clamp(
      Math.max(cameraKeyframes[cameraKeyframes.length - 1].t + 0.35, ctx.duration - 0.8),
      0.5,
      ctx.duration
    );
    cameraKeyframes.push({
      t: settleT,
      zoom: 1.0,
      cx: 0.5,
      cy: 0.5,
      easing: 'easeInOut',
    });
    if (settleT < ctx.duration) {
      cameraKeyframes.push({
        t: ctx.duration,
        zoom: 1.0,
        cx: 0.5,
        cy: 0.5,
        easing: 'linear',
      });
    }
  }

  // Build crisp vector cursor layer on top of everything
  if (motionKeyframes.length > 0 && cursorInitPos) {
    extraLayers.push({
      id: nextId(ctx, 'fx_cursor'),
      type: 'path',
      d: CURSOR_PATH_D,
      viewBox: '0 0 100 100',
      size: sizeFor('cursor', ctx),
      fill: '#FFFFFF',
      stroke: '#0F172A',
      strokeWidth: sizeFor('stroke', ctx),
      lineCap: 'round',
      x: cursorInitPos.x,
      y: cursorInitPos.y,
      anchor: 'center',
      motion: motionKeyframes,
      start: Math.max(0.05, motionKeyframes[0].t),
      end: ctx.duration,
      animations: [{ preset: 'popIn', start: Math.max(0.05, motionKeyframes[0].t), duration: 0.25, easing: 'backOut' }],
    });
  }

  return {
    extraLayers,
    camera: cameraKeyframes.length > 0 ? cameraKeyframes : undefined,
  };
}
