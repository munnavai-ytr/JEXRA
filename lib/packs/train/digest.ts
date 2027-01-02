import type { VideoPlan } from '@/lib/engine/plan/types';
import type { Scene, SpecNode, Vec3Anim, VideoSpec } from '@/lib/engine/spec/types';

export const MAX_VIDEO_DIGEST_CHARS = 2500;

function clip(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function roundOne(value: number): number {
  return Math.round(value * 10) / 10;
}

function walkNodes(nodes: readonly SpecNode[], visit: (node: SpecNode) => void): void {
  for (const node of nodes) {
    visit(node);
    if (node.children && node.children.length > 0) {
      walkNodes(node.children, visit);
    }
  }
}

function vec3Distance(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function measureVec3Travel(anim: Vec3Anim): number {
  if (Array.isArray(anim)) return 0;
  const keys = anim.keys;
  if (keys.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < keys.length; i += 1) {
    total += vec3Distance(keys[i - 1].v, keys[i].v);
  }
  return roundOne(total);
}

function cameraMotionLabel(scene: Scene): string {
  const travel = roundOne(
    measureVec3Travel(scene.camera.pos) + measureVec3Travel(scene.camera.target)
  );
  const camBehaviors = (scene.camera.behaviors ?? []).map((b) => b.type);
  const moveWord =
    travel >= 8 ? 'large' : travel >= 2.5 ? 'medium' : travel > 0 ? 'subtle' : 'static';
  const suffix = camBehaviors.length > 0 ? ` + ${Array.from(new Set(camBehaviors)).join(',')}` : '';
  return `${moveWord} (dist ${travel}${suffix})`;
}

function summarizeScene(scene: Scene, index: number): string {
  const moduleCounts = new Map<string, number>();
  const shapes = new Set<string>();
  const behaviors = new Set<string>();
  let nodeCount = 0;

  walkNodes(scene.nodes, (node) => {
    nodeCount += 1;
    moduleCounts.set(node.module, (moduleCounts.get(node.module) ?? 0) + 1);
    const shapeProp = node.props?.shape;
    if (typeof shapeProp === 'string' && shapeProp.trim()) {
      shapes.add(shapeProp.trim().slice(0, 24));
    }
    if (node.behaviors) {
      for (const b of node.behaviors) {
        behaviors.add(b.type);
      }
    }
  });

  const effects = Array.from(new Set((scene.effects ?? []).map((e) => e.module))).sort();
  const sortedModules = Array.from(moduleCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([mod, count]) => `${mod}x${count}`);

  const parts: string[] = [
    `S${index + 1} (${roundOne(scene.dur)}s, ${nodeCount} nodes)`,
  ];
  if (scene.transitionIn) {
    parts.push(`in:${scene.transitionIn.type}`);
  }
  if (sortedModules.length > 0) {
    parts.push(`mods:[${sortedModules.slice(0, 6).join(', ')}]`);
  }
  if (shapes.size > 0) {
    parts.push(`shapes:[${Array.from(shapes).sort().slice(0, 6).join(', ')}]`);
  }
  if (behaviors.size > 0) {
    parts.push(`beh:[${Array.from(behaviors).sort().join(', ')}]`);
  }
  if (effects.length > 0) {
    parts.push(`fx:[${effects.slice(0, 4).join(', ')}]`);
  }
  parts.push(`cam:${cameraMotionLabel(scene)}`);

  return parts.join(' ');
}

/**
 * Pure, deterministic summary of a finished project for pack training.
 * Contains no IDs, API keys, or timestamps and never exceeds 2500 characters.
 */
export function digestProjectForTraining(plan: VideoPlan, spec: VideoSpec): string {
  const lines: string[] = [
    `Title: ${clip(plan.title, 60)}`,
    `Logline: ${clip(plan.logline, 160)}`,
    `Tone: ${clip(plan.tone, 60)}`,
    `Style: pacing=${plan.style.pacing}, look=${clip(plan.style.look, 140)}`,
    `Palette: ${plan.style.palette.slice(0, 5).map((c) => clip(c, 20)).join(', ') || 'none'}`,
    `Beats (${plan.beats.length}):`,
  ];

  plan.beats.forEach((beat, idx) => {
    const nar = beat.narration.trim() ? clip(beat.narration, 80) : '(silent)';
    const vis = clip(beat.visuals, 120);
    lines.push(
      `  ${idx + 1}. ${clip(beat.title, 40)} (${roundOne(beat.seconds)}s) | nar: ${nar} | vis: ${vis}`
    );
  });

  lines.push(`Scenes (${spec.scenes.length}):`);
  spec.scenes.forEach((scene, idx) => {
    lines.push(`  ${summarizeScene(scene, idx)}`);
  });

  const full = lines.join('\n');
  if (full.length <= MAX_VIDEO_DIGEST_CHARS) return full;

  return `${full.slice(0, MAX_VIDEO_DIGEST_CHARS - 1).trimEnd()}…`;
}
