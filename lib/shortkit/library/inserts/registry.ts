import type { InsertDef, InsertId } from './types';

export const INSERT_DEFS: readonly InsertDef[] = [
  {
    id: 'label',
    name: 'Label Tag',
    blurb: 'Rounded callout tag with arrow pointing at a world target',
    kind: 'anchored',
    defaultFrames: 45,
  },
  {
    id: 'arrow',
    name: 'Pointer Arrow',
    blurb: 'Bold hand-drawn arrow and pulsing ring on a target',
    kind: 'anchored',
    defaultFrames: 36,
  },
  {
    id: 'counter',
    name: 'Number Counter',
    blurb: 'Big animated counter rolling from start to target value',
    kind: 'hud',
    defaultFrames: 48,
  },
  {
    id: 'bar',
    name: 'Meter Bar',
    blurb: 'Game-style progress/health bar filling or draining',
    kind: 'hud',
    defaultFrames: 48,
  },
  {
    id: 'board',
    name: 'Chalk Board',
    blurb: 'Dark chalkboard card with title and up to 3 short lines',
    kind: 'card',
    defaultFrames: 60,
  },
  {
    id: 'flow',
    name: 'Flow Diagram',
    blurb: 'Step-by-step boxes connected by arrows revealing in order',
    kind: 'card',
    defaultFrames: 60,
  },
  {
    id: 'stamp',
    name: 'Comic Stamp',
    blurb: 'Huge angled impact stamp slamming into frame',
    kind: 'impact',
    defaultFrames: 30,
  },
  {
    id: 'sign',
    name: 'Wood Sign',
    blurb: 'Hanging wooden plaque dropping in with a short bounce',
    kind: 'card',
    defaultFrames: 48,
  },
];

const byId = new Map<InsertId, InsertDef>(INSERT_DEFS.map((d) => [d.id, d]));

export function listInserts(): InsertDef[] {
  return [...INSERT_DEFS];
}

export function getInsertDef(id: InsertId): InsertDef {
  return byId.get(id)!;
}

const SHORT_PHRASE: Record<InsertId, string> = {
  label: 'tag+arrow on target',
  arrow: 'pulse arrow on target',
  counter: 'animated number (from->to)',
  bar: 'HUD meter 0-100%',
  board: 'chalkboard title+3 lines',
  flow: '2-4 box arrow diagram',
  stamp: 'big comic slam word',
  sign: 'wooden text plaque',
};

/** Compact catalog text for LLM prompts (<= 500 chars). */
export function renderInsertCatalogText(): string {
  const s = INSERT_DEFS.map((d) => `${d.id}=${SHORT_PHRASE[d.id]}`).join('; ');
  return s.length <= 500 ? s : s.slice(0, 497) + '...';
}
