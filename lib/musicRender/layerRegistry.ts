import { drawAnimatedProceduralScene } from '@/services/images/proceduralArt';
import { drawTransformedSceneSurface } from './camera';
import { characterLayerRenderer } from './characterLayer';
import { drawDeterministicParticles } from './particles';
import type { MusicLayerKind, MusicLayerRenderer } from './types';

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const imageLayerRenderer: MusicLayerRenderer = {
  kind: 'image',
  draw(ctx, state) {
    const {
      width,
      height,
      visual,
      camera,
      palette,
      scene,
      sceneIndex,
      t,
      sceneProgress,
      beatPulse,
      lowEndMode,
    } = state;

    if (visual?.surface) {
      drawTransformedSceneSurface(ctx, visual.surface, width, height, camera);
      // Subtle section palette harmony wash over uploaded/AI images so palette contrast carries through
      ctx.save();
      ctx.globalAlpha = 0.1;
      const wash = ctx.createLinearGradient(0, 0, width, height);
      wash.addColorStop(0, palette[1] || '#1E293B');
      wash.addColorStop(1, palette[2] || '#D97706');
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      return;
    }

    // Live animated multi-layer parallax procedural renderer (zero stored full-res surfaces)
    drawAnimatedProceduralScene(ctx, {
      seed: scene.sceneSeed || `${scene.id}:${scene.imagePrompt}`,
      mood: scene.mood,
      palette,
      width,
      height,
      style: scene.proceduralStyle,
      sceneIndex,
      t,
      sceneProgress,
      beatPulse,
      camera,
      lowEndMode,
    });
  },
};

const particlesLayerRenderer: MusicLayerRenderer = {
  kind: 'particles',
  draw(ctx, state) {
    drawDeterministicParticles({
      ctx,
      effects: state.scene.effects,
      seed: hashString(state.scene.id) + state.sceneIndex * 31,
      t: state.t,
      beatPulse: state.beatPulse,
      energy: state.scene.energy,
      width: state.width,
      height: state.height,
      lowEndMode: state.lowEndMode,
      palette: state.palette,
    });
  },
};

export function createDefaultMusicLayerRegistry(): Map<
  MusicLayerKind,
  MusicLayerRenderer
> {
  const registry = new Map<MusicLayerKind, MusicLayerRenderer>();
  registry.set('image', imageLayerRenderer);
  registry.set('character', characterLayerRenderer);
  registry.set('particles', particlesLayerRenderer);
  return registry;
}

export function drawOrderedSceneLayers(
  registry: Map<MusicLayerKind, MusicLayerRenderer>,
  kinds: MusicLayerKind[],
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  state: Parameters<MusicLayerRenderer['draw']>[1]
): void {
  for (const kind of kinds) {
    const layer = registry.get(kind);
    if (layer) {
      layer.draw(ctx, state);
    }
  }
}
