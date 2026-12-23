import { STUDIO_PALETTE_EXAMPLE } from '../examples';
import {
  SECURITY_NOTICE,
  sanitizeUserText,
  wrapUntrustedUserData,
  type StudioPromptPair,
} from './styleGuide';

export const PALETTE_PROMPT_MAX_CHARS = 5_000;

export function buildPalettePrompt(
  description: string,
  repairIssues?: readonly string[],
  previousRaw?: string
): StudioPromptPair {
  const system = [
    'You design cohesive colour palettes for a stylized 3D animated world engine. Output JSON only.',
    SECURITY_NOTICE,
    'PALETTE FIELDS (17 total: id, name + 15 #RRGGBB hex roles):',
    '  id (camelCase 2..32 chars), name (1..40 chars)',
    '  base, base2 (main wall/structure & darker secondary)',
    '  trim (cornices, window frames, borders — crisp contrast vs base)',
    '  roof (rooftops & canopies)',
    '  accent, accent2 (focal doors, awnings, signs — moderate saturation allowed)',
    '  ground, ground2 (walkable earth/stone/grass & darker shadow ground)',
    '  foliage, foliage2 (trees/bushes & deep canopy shadow)',
    '  wood, metal, glass (props, fences, trims, windows)',
    '  glow (warm/cool emissive lights at night)',
    '  sky (horizon/backdrop sky mood)',
    'HARMONY RULES:',
    '- Keep large surfaces (base, base2, ground, ground2, roof) within <= 3 calm hue families.',
    '- Keep large-surface saturation restrained (<= 0.65); reserve vivid color for accent/accent2/glow.',
    '- Ensure readable contrast between base and ground, and between trim and base.',
    '- Every color must be strict #RRGGBB hex.',
    'Output ONE Palette JSON object only.',
  ].join('\n');

  const parts: string[] = [wrapUntrustedUserData('palette_mood', description)];
  if (repairIssues && repairIssues.length > 0) {
    parts.push(
      'FIX THESE ISSUES:\n' +
        repairIssues
          .slice(0, 8)
          .map((m, i) => `${i + 1}. ${sanitizeUserText(m, 180)}`)
          .join('\n')
    );
  }
  if (previousRaw) {
    parts.push(`PREVIOUS JSON:\n${previousRaw.slice(0, 1_400)}`);
  } else {
    parts.push(`EXAMPLE:\n${JSON.stringify(STUDIO_PALETTE_EXAMPLE)}`);
  }
  parts.push('Return Palette JSON only.');

  let user = parts.join('\n\n');
  if (system.length + user.length > PALETTE_PROMPT_MAX_CHARS) {
    user = user.slice(0, PALETTE_PROMPT_MAX_CHARS - system.length - 10);
  }
  return { system, user };
}
