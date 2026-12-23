import {
  describeGenerator,
  listGenerators,
} from '../../library/worlds/generators';
import { PALETTE_IDS } from '../../library/worlds/palettes';
import { describeTemplates } from '../../library/worlds/templates';
import type { WorldDef } from '../../library/worlds/types';
import { STUDIO_WORLD_EXAMPLES } from '../examples';
import type { StudioWorldRecipe } from '../recipe';
import {
  SECURITY_NOTICE,
  WORLD_RECIPE_CONTRACT,
  WORLD_STYLE_GUIDE,
  promptTotalChars,
  sanitizeUserText,
  wrapUntrustedUserData,
  type StudioPromptPair,
} from './styleGuide';

export const WORLD_PROMPT_CAPS = {
  plan: 4_500,
  compose: 13_000,
  repair: 11_000,
  improve: 9_000,
} as const;

export interface PlanPromptInput {
  description: string;
  hintIndoor?: boolean;
  preferredHour?: 'afternoon' | 'dawn' | 'night';
  topMatches?: readonly { id: string; score: number }[];
}

export function buildPlanPrompt(input: PlanPromptInput): StudioPromptPair {
  const genList = listGenerators()
    .map((g) => g.id)
    .join(', ');
  const tplSummary = describeTemplates();
  const palList = PALETTE_IDS.join(', ');

  const system = [
    'You are a 3D set planner for a stylized animated film engine.',
    SECURITY_NOTICE,
    'Pick a compact plan JSON only (no markdown):',
    '{ "mode": "customise"|"compose", "base"?: "<templateId>", "palette": "<paletteId>", "lighting": { "base": "day"|"night"|"dawn"|"indoor", "weather": "clear"|"overcast"|"foggy"|"dusk"|"storm" }, "hours": ["afternoon"|"dawn"|"night"], "generators": ["<genId>", ...] (3..8 max) }',
    'Choose "customise" when a template matches well; choose "compose" when the scene needs a fresh layout.',
  ].join('\n');

  const hints: string[] = [];
  if (input.hintIndoor !== undefined) hints.push(`indoorHint: ${input.hintIndoor}`);
  if (input.preferredHour) hints.push(`hourHint: ${input.preferredHour}`);
  if (input.topMatches && input.topMatches.length > 0) {
    hints.push(
      `suggestedTemplates: ${input.topMatches
        .slice(0, 3)
        .map((m) => `${m.id}(${m.score.toFixed(2)})`)
        .join(', ')}`
    );
  }

  let user = [
    wrapUntrustedUserData('user_description', input.description),
    hints.length > 0 ? hints.join(' | ') : '',
    `TEMPLATES:\n${tplSummary}`,
    `GENERATORS:\n${genList}`,
    `PALETTES:\n${palList}`,
    'Return plan JSON only.',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (system.length + user.length > WORLD_PROMPT_CAPS.plan) {
    const budget = Math.max(200, WORLD_PROMPT_CAPS.plan - system.length - 10);
    user = user.slice(0, budget);
  }
  return { system, user };
}

export function summarizeWorldForPrompt(world: WorldDef, maxChars = 2_800): string {
  const nodeLines = world.nodes.slice(0, 28).map((n) => {
    const id = n.id ? `id=${n.id} ` : '';
    const pos = 'pos' in n && n.pos ? `pos=[${n.pos.map((v) => Number(v.toFixed(1))).join(',')}]` : '';
    if (n.t === 'prop') return `  - prop ${id}prop=${n.prop} ${pos}`;
    if (n.t === 'ref') return `  - ref ${id}gen=${n.gen ?? n.generator} ${pos}`;
    return `  - ${n.t} ${id}${pos}`;
  });
  const anchorLines = world.anchors
    .slice(0, 10)
    .map((a) => `${a.id}[${a.pos.map((v) => Number(v.toFixed(1))).join(',')}]`)
    .join(', ');
  const mats = Object.keys(world.materials).slice(0, 16).join(', ');
  const summary = [
    `BASE TEMPLATE: ${world.id} (${world.name})`,
    `bounds: x=[${world.bounds.x.join(',')}], z=[${world.bounds.z.join(',')}]`,
    `palette: ${typeof world.palette === 'string' ? world.palette : world.palette?.id ?? 'warmTown'}`,
    `lighting: ${world.lighting?.base ?? 'day'} / ${world.lighting?.weather ?? 'clear'}`,
    `hours: ${world.hours.join(', ')}`,
    `materials: ${mats}`,
    `anchors: ${anchorLines}`,
    `nodes (${world.nodes.length}):`,
    ...nodeLines,
  ].join('\n');
  return summary.length <= maxChars ? summary : summary.slice(0, maxChars - 3) + '...';
}

export interface ComposePromptInput {
  description: string;
  mode: 'customise' | 'compose';
  baseWorld?: WorldDef;
  paletteId?: string;
  lightingBase?: 'day' | 'night' | 'dawn' | 'indoor';
  weather?: 'clear' | 'overcast' | 'foggy' | 'dusk' | 'storm';
  hours?: ('afternoon' | 'dawn' | 'night')[];
  chosenGenerators: readonly string[];
}

function compactExample(idx: number): string {
  const ex = STUDIO_WORLD_EXAMPLES[idx];
  if (!ex) return '';
  return `DESC: "${ex.description}"\nRECIPE: ${JSON.stringify(ex.recipe)}`;
}

export function buildComposePrompt(input: ComposePromptInput): StudioPromptPair {
  const system = [
    'You are a stylized 3D world builder that outputs compact JSON recipes only.',
    SECURITY_NOTICE,
    WORLD_STYLE_GUIDE,
    '',
    WORLD_RECIPE_CONTRACT,
  ].join('\n');

  const uniqueGens = [...new Set(input.chosenGenerators)].slice(0, 10);
  const fullGenDocs = uniqueGens
    .map((id) => describeGenerator(id))
    .filter((d): d is string => Boolean(d));

  const baseSummary =
    input.mode === 'customise' && input.baseWorld
      ? summarizeWorldForPrompt(input.baseWorld, 2_800)
      : '';

  const exA = input.mode === 'customise' ? compactExample(0) : compactExample(1);
  const exB = input.mode === 'customise' ? compactExample(2) : compactExample(3);
  let examplesBlock = `EXAMPLES:\n${exA}\n---\n${exB}`;
  if (examplesBlock.length > 2_500) {
    examplesBlock = `EXAMPLE:\n${exA}`.slice(0, 2_450);
  }

  const planLine = [
    `mode=${input.mode}`,
    input.baseWorld ? `base=${input.baseWorld.id}` : '',
    input.paletteId ? `palette=${input.paletteId}` : '',
    input.lightingBase ? `lighting=${input.lightingBase}` : '',
    input.weather ? `weather=${input.weather}` : '',
    input.hours && input.hours.length > 0 ? `hours=${input.hours.join(',')}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const assemble = (genBlock: string, exBlock: string, baseBlock: string) =>
    [
      wrapUntrustedUserData('user_description', input.description),
      `PLAN: ${planLine}`,
      baseBlock,
      genBlock ? `AVAILABLE GENERATORS:\n${genBlock}` : '',
      `AVAILABLE PALETTES: ${PALETTE_IDS.join(', ')}`,
      exBlock,
      'Output one valid WorldRecipe JSON object only.',
    ]
      .filter(Boolean)
      .join('\n\n');

  let user = assemble(fullGenDocs.join('\n'), examplesBlock, baseSummary);

  // Auto-trim to respect hard cap
  if (system.length + user.length > WORLD_PROMPT_CAPS.compose) {
    user = assemble(fullGenDocs.join('\n'), `EXAMPLE:\n${exA}`.slice(0, 1_400), baseSummary);
  }
  if (system.length + user.length > WORLD_PROMPT_CAPS.compose) {
    user = assemble(fullGenDocs.slice(0, 6).join('\n'), '', baseSummary.slice(0, 1_800));
  }
  if (system.length + user.length > WORLD_PROMPT_CAPS.compose) {
    const budget = Math.max(300, WORLD_PROMPT_CAPS.compose - system.length - 10);
    user = user.slice(0, budget);
  }

  return { system, user };
}

export interface RepairPromptInput {
  description: string;
  previousRaw: string;
  issues: readonly string[];
  chosenGenerators?: readonly string[];
}

export function buildRepairPrompt(input: RepairPromptInput): StudioPromptPair {
  const system = [
    'You repair an invalid WorldRecipe JSON so it strictly matches the contract and passes all checks.',
    SECURITY_NOTICE,
    WORLD_RECIPE_CONTRACT,
  ].join('\n');

  const issueText = input.issues
    .slice(0, 12)
    .map((msg, i) => `${i + 1}. ${sanitizeUserText(msg, 220)}`)
    .join('\n');

  const genDocs = (input.chosenGenerators ?? [])
    .slice(0, 8)
    .map((id) => describeGenerator(id))
    .filter((d): d is string => Boolean(d))
    .join('\n');

  const prevBudget = Math.max(800, WORLD_PROMPT_CAPS.repair - system.length - issueText.length - genDocs.length - 900);
  const clippedPrev = input.previousRaw.slice(0, Math.min(4_500, prevBudget));

  let user = [
    wrapUntrustedUserData('user_description', input.description),
    `ISSUES TO FIX:\n${issueText}`,
    genDocs ? `GENERATOR SPECS:\n${genDocs}` : '',
    `PREVIOUS JSON:\n${clippedPrev}`,
    'Return the fixed WorldRecipe JSON object only.',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (promptTotalChars({ system, user }) > WORLD_PROMPT_CAPS.repair) {
    user = user.slice(0, WORLD_PROMPT_CAPS.repair - system.length - 10);
  }
  return { system, user };
}

export interface ImprovePromptInput {
  description: string;
  recipe: StudioWorldRecipe;
  score: number;
  weakParts: readonly string[];
  tips: readonly string[];
}

export function buildImprovePrompt(input: ImprovePromptInput): StudioPromptPair {
  const system = [
    'You polish an already-valid WorldRecipe JSON to raise visual quality, depth layering, clutter, and lighting life.',
    SECURITY_NOTICE,
    WORLD_STYLE_GUIDE,
    'Keep the same mode, base (if customise), valid bounds, and JSON contract. Return ONE WorldRecipe JSON object only.',
  ].join('\n');

  const tipsText = input.tips.slice(0, 8).map((t) => `- ${sanitizeUserText(t, 180)}`).join('\n');
  const recipeJson = JSON.stringify(input.recipe);
  const maxRecipeChars = Math.max(600, WORLD_PROMPT_CAPS.improve - system.length - tipsText.length - 900);

  let user = [
    wrapUntrustedUserData('user_description', input.description),
    `CURRENT SCORE: ${Math.round(input.score)}/100`,
    input.weakParts.length > 0 ? `WEAK AREAS: ${input.weakParts.join(', ')}` : '',
    tipsText ? `IMPROVEMENT TIPS:\n${tipsText}` : '',
    `CURRENT RECIPE:\n${recipeJson.slice(0, maxRecipeChars)}`,
    'Return an improved WorldRecipe JSON object only.',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (promptTotalChars({ system, user }) > WORLD_PROMPT_CAPS.improve) {
    user = user.slice(0, WORLD_PROMPT_CAPS.improve - system.length - 10);
  }
  return { system, user };
}
