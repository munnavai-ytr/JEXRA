import {
  PACK_DIRECTOR_SECTION_CHARS,
  PACK_DIRECTOR_SECTION_LIMIT,
  PACK_PLAN_GUIDE_CHARS,
  PACK_PLAN_GUIDE_LIMIT,
  PackSnapshotSchema,
  type PackSnapshot,
  type PackV1,
} from './types';

function stripAngles(text: string): string {
  return text.replace(/[<>]/g, '').trim();
}

function trimToChars(raw: string, maxChars: number): string {
  const clean = stripAngles(raw);
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 0) return '';

  // Trim whole sentences first
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 1) {
    let acc = '';
    for (const sentence of sentences) {
      const candidate = acc ? `${acc} ${sentence}` : sentence;
      if (candidate.length <= maxChars) {
        acc = candidate;
      } else {
        break;
      }
    }
    if (acc.length > 0) {
      return acc;
    }
  }

  // Fallback: hard cut
  return clean.slice(0, maxChars).trimEnd();
}

export function composePlanGuides(pack: PackV1): string[] {
  const out: string[] = [];

  const guideText = trimToChars(pack.plan.guide, PACK_PLAN_GUIDE_CHARS);
  if (guideText) {
    out.push(guideText);
  }

  const ruleLines: string[] = [];
  if (pack.plan.structure.length > 0) {
    const flow = pack.plan.structure
      .map((s) => `${stripAngles(s.role)} ${s.share}%`)
      .join(' → ');
    ruleLines.push(`Structure: ${flow}.`);
  }
  if (pack.defaults.pacing) {
    ruleLines.push(`Preferred pacing: ${pack.defaults.pacing}.`);
  }
  if (pack.defaults.palette.length > 0) {
    ruleLines.push(`Suggested palette: ${pack.defaults.palette.join(', ')}.`);
  }
  const cleanAvoid = pack.director.avoid.map(stripAngles).filter(Boolean);
  if (cleanAvoid.length > 0) {
    ruleLines.push(`Avoid: ${cleanAvoid.join('; ')}.`);
  }

  if (ruleLines.length > 0) {
    const rulesBlock = trimToChars(`Pack rules:\n${ruleLines.join('\n')}`, PACK_PLAN_GUIDE_CHARS);
    if (rulesBlock) {
      out.push(rulesBlock);
    }
  }

  return out.slice(0, PACK_PLAN_GUIDE_LIMIT);
}

export function composeDirectorSections(pack: PackV1): string[] {
  const out: string[] = [];

  for (const rawGuide of pack.director.guides) {
    if (out.length >= PACK_DIRECTOR_SECTION_LIMIT - 1) break;
    const trimmed = trimToChars(rawGuide, PACK_DIRECTOR_SECTION_CHARS);
    if (trimmed) {
      out.push(trimmed);
    }
  }

  const tailLines: string[] = [];
  const cleanAvoid = pack.director.avoid.map(stripAngles).filter(Boolean);
  if (cleanAvoid.length > 0) {
    tailLines.push(`Avoid: ${cleanAvoid.join('; ')}.`);
  }
  if (pack.defaults.palette.length > 0) {
    tailLines.push(`Pack palette: ${pack.defaults.palette.join(', ')}.`);
  }

  if (tailLines.length > 0 && out.length < PACK_DIRECTOR_SECTION_LIMIT) {
    const tail = trimToChars(tailLines.join('\n'), PACK_DIRECTOR_SECTION_CHARS);
    if (tail) {
      out.push(tail);
    }
  }

  return out.slice(0, PACK_DIRECTOR_SECTION_LIMIT);
}

export function makePackSnapshot(pack: PackV1): PackSnapshot {
  const candidate: PackSnapshot = {
    id: pack.id,
    rev: pack.rev,
    name: stripAngles(pack.name).slice(0, 40),
    planGuides: composePlanGuides(pack),
    directorSections: composeDirectorSections(pack),
  };
  return PackSnapshotSchema.parse(candidate);
}
