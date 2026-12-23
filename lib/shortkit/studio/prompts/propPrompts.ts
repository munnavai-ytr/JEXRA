import { PROP_CATEGORIES, PROP_SHAPES } from '../../library/props/types';
import { STUDIO_PROP_EXAMPLES } from '../examples';
import {
  SECURITY_NOTICE,
  sanitizeUserText,
  wrapUntrustedUserData,
  type StudioPromptPair,
} from './styleGuide';

export const PROP_PROMPT_MAX_CHARS = 9_000;

export function buildPropPrompt(
  description: string,
  repairIssues?: readonly string[],
  previousRaw?: string
): StudioPromptPair {
  const system = [
    'You design stylized 3D props as compact JSON data only (never code or URLs).',
    SECURITY_NOTICE,
    'QUALITY RULES (E4.1):',
    '- Chunky, appealing cartoon silhouettes that read clearly at phone size.',
    '- Build with 6 to 16 layered parts (never a single flat box!).',
    '- Use at least 3 distinct shape kinds from: ' + PROP_SHAPES.join(', ') + '.',
    '- Use at least 3 distinct #RRGGBB colors (base, trim/rim, accent). Optional shade2 creates smooth vertical gradient.',
    '- Give solid 3D depth (depth/width >= 0.28 unless clearly flat).',
    '- Ground bottom at y >= 0. Use lathe profiles with 3..16 [r,y] points ascending in y for vases, cups, pots, bottles, lamps.',
    'SCHEMA:',
    '{ version:1, id:"camelCase2to24", name:"1..40", blurb:"<=100 chars", category:"' +
      PROP_CATEGORIES.join('|') +
      '", tags:["<=8"], height:0.15..3.2, grip?:{mode:"one"|"two", pos?:[x,y,z]}, storyReady:false, source:"ai", parts:[{ shape, size:[x,y,z], pos:[x,y,z], rot?:[x,y,z], color:"#RRGGBB", shade2?:"#RRGGBB", sheen?:0..1, ink?:bool, round?:0.005..0.3, bevel?:0.001..0.3, tone?:"flat"|"soft"|"deep", profile?:[[r,y],...] }] }',
    'Output ONE JSON object only.',
  ].join('\n');

  const exText = STUDIO_PROP_EXAMPLES.map((p) => JSON.stringify(p)).join('\n---\n');

  const parts: string[] = [wrapUntrustedUserData('prop_description', description)];
  if (repairIssues && repairIssues.length > 0) {
    parts.push(
      'FIX THESE ISSUES:\n' +
        repairIssues
          .slice(0, 10)
          .map((m, i) => `${i + 1}. ${sanitizeUserText(m, 180)}`)
          .join('\n')
    );
  }
  if (previousRaw) {
    parts.push(`PREVIOUS JSON:\n${previousRaw.slice(0, 2_200)}`);
  } else {
    parts.push(`WORKED EXAMPLES (teapot & lantern):\n${exText}`);
  }
  parts.push('Return PropDef JSON only.');

  let user = parts.join('\n\n');
  if (system.length + user.length > PROP_PROMPT_MAX_CHARS) {
    user = user.slice(0, PROP_PROMPT_MAX_CHARS - system.length - 10);
  }
  return { system, user };
}
