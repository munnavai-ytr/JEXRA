import { InputAnalysis } from '../analysis';
import { COMPONENT_CATALOG } from '../components';
import { BRAIN_CORE, PLAN_CONTRACT, SHOTS_CONTRACT } from './core';

export interface BrainModule {
  id: string;
  when: (analysis: InputAnalysis) => boolean;
  prompt: string;
}

export const DATA_AND_UI_MODULE: BrainModule = {
  id: 'DATA_AND_UI',
  when: (analysis) => analysis.hasNumbers || analysis.isHowTo,
  prompt: `DATA & UI DIRECTION:
- Use "stat" or "chart" when the input highlights numbers, trends, or growth. Keep numbers tied to the user's brief (or frame clearly as a 0-100% scale).
- For software, website, or step-by-step clicks/typing workflows, show "ui-demo" with crisp localized UI labels, a cursor fx ("type" or "click"), and a gentle zoom focus cue.
- Mix "steps", "flow", "checklist", "compare", and "ui-demo" so instructional beats never feel repetitive.`,
};

export const BRAIN_MODULES: BrainModule[] = [DATA_AND_UI_MODULE];

/**
 * Generates a concise (~500-750 token) prompt guide of every valid Tree container
 * and leaf component directly from COMPONENT_CATALOG (zero pixel coordinates).
 */
export function describeComponentsForPrompt(): string {
  const groups: Record<string, string[]> = {
    container: [],
    text: [],
    data: [],
    structure: [],
    visual: [],
    ui: [],
  };

  for (const desc of COMPONENT_CATALOG) {
    groups[desc.category]?.push(`${desc.name}(${desc.props})`);
  }

  return [
    'FREE TREE COMPONENTS (use node.n + node.p + optional id/c; max depth 4, never invent unknown names):',
    `Containers: ${groups.container.join(', ')}`,
    `Text: ${groups.text.join(', ')}`,
    `Data: ${groups.data.join(', ')}`,
    `Structure: ${groups.structure.join(', ')}`,
    `Visuals: ${groups.visual.join(', ')}`,
    `UI: ${groups.ui.join(', ')}`,
  ].join('\n');
}

export interface BuiltBrain {
  systemInstruction: string;
  activeModules: string[];
}

export function buildBrain(
  analysis: InputAnalysis,
  options: { mode?: 'plan' | 'shots' | 'rewrite'; includeComponents?: boolean } = {}
): BuiltBrain {
  const mode = options.mode ?? 'shots';
  const includeComponents = options.includeComponents ?? mode !== 'plan';
  const sections: string[] = [BRAIN_CORE];
  const activeModules: string[] = [];

  for (const mod of BRAIN_MODULES) {
    if (mod.when(analysis)) {
      sections.push(mod.prompt);
      activeModules.push(mod.id);
    }
  }

  if (mode === 'plan') {
    sections.push(PLAN_CONTRACT);
  } else if (mode === 'rewrite') {
    sections.push(SHOTS_CONTRACT);
    if (includeComponents) {
      sections.push(describeComponentsForPrompt());
    }
    sections.push(
      'REWRITE MODE: Return ONLY valid JSON {"shots":[...]} replacing the numbered shots in exact order. Keep all visible text strictly in the target language.'
    );
  } else {
    sections.push(SHOTS_CONTRACT);
    if (includeComponents) {
      sections.push(describeComponentsForPrompt());
    }
  }

  return {
    systemInstruction: sections.join('\n\n'),
    activeModules,
  };
}
