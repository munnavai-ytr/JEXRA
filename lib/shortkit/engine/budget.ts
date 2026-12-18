export const RESOURCE_BUDGET = {
  textures: 120,
  geometries: 450,
} as const;

export interface BudgetCheckResult {
  ok: boolean;
  reason?: string;
  textures: number;
  geometries: number;
}

export function checkResourceBudget(stats: {
  textures: number;
  geometries: number;
}): BudgetCheckResult {
  const { textures, geometries } = stats;
  const reasons: string[] = [];

  if (textures > RESOURCE_BUDGET.textures) {
    reasons.push(
      `Textures ${textures} exceeded budget (${RESOURCE_BUDGET.textures})`
    );
  }
  if (geometries > RESOURCE_BUDGET.geometries) {
    reasons.push(
      `Geometries ${geometries} exceeded budget (${RESOURCE_BUDGET.geometries})`
    );
  }

  if (reasons.length > 0) {
    return {
      ok: false,
      reason: reasons.join('; '),
      textures,
      geometries,
    };
  }

  return {
    ok: true,
    textures,
    geometries,
  };
}
