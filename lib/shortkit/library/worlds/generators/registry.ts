import type { GeneratorCategory, GeneratorDef, ParamSpec } from './types';

const registryMap = new Map<string, GeneratorDef>();

export function registerGenerator<P extends Record<string, unknown>>(def: GeneratorDef<P>): void {
  registryMap.set(def.id, def as unknown as GeneratorDef);
}

export function getGenerator(id: string): GeneratorDef | undefined {
  return registryMap.get(id);
}

export function listGenerators(category?: GeneratorCategory): GeneratorDef[] {
  const all = [...registryMap.values()];
  if (!category) return all;
  return all.filter((g) => g.category === category);
}

export function listGeneratorCategories(): GeneratorCategory[] {
  const set = new Set<GeneratorCategory>();
  for (const g of registryMap.values()) set.add(g.category);
  return [...set];
}

function formatParamShort(name: string, spec: ParamSpec): string {
  switch (spec.type) {
    case 'number':
      return `${name}:${spec.int ? 'int' : 'num'}[${spec.min}..${spec.max}]=${spec.default}`;
    case 'enum':
      return `${name}:${spec.options.join('|')}=${spec.default}`;
    case 'boolean':
      return `${name}:bool=${spec.default}`;
    case 'color':
      return `${name}:hex=${spec.default}`;
    case 'text':
      return `${name}:str<=${spec.max}`;
  }
}

/** Concise LLM-ready generator summary (guaranteed <= 500 chars). */
export function describeGenerator(id: string): string {
  const g = registryMap.get(id);
  if (!g) return '';
  const paramStr = Object.entries(g.params)
    .map(([k, s]) => formatParamShort(k, s))
    .join(', ');
  const out = `${g.id} v${g.version} (${g.category}): ${g.blurb} Params: ${paramStr || 'none'}`;
  return out.length <= 500 ? out : `${out.slice(0, 497)}...`;
}

export function describeAllGenerators(): string {
  return listGenerators()
    .map((g) => describeGenerator(g.id))
    .join('\n');
}
