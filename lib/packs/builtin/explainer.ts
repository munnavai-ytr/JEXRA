import type { PackV1, StoredPack } from '../types';

export const PACK_EXPLAINER: PackV1 = {
  v: 1,
  id: 'explainer-how-it-works',
  rev: 1,
  name: 'How it works',
  summary: 'Cartoon-shaded 3D explainer of how a thing works.',
  whenToUse:
    'Explaining how a machine, device, system or natural process works, step by step.',
  defaults: {
    durationSec: 30,
    pacing: 'medium',
    palette: ['#0f172a', '#38bdf8', '#f59e0b', '#f8fafc', '#22c55e'],
  },
  plan: {
    guide:
      'One object or system explained in cause-and-effect order. Open with a hook question or the most surprising fact in 3 seconds or less, then show the whole object, then open it up part by part following the energy or signal path, then give the payoff (why it matters) and a one-line close. One mechanism idea per beat; the narration names the part the viewer is looking at. Short plain sentences. Numbers only when spoken. Visuals show one hero object per beat; parts are highlighted by motion, spacing and colour, never by text.',
    structure: [
      { role: 'hook', share: 12 },
      { role: 'overview', share: 16 },
      { role: 'mechanism', share: 50 },
      { role: 'payoff', share: 14 },
      { role: 'close', share: 8 },
    ],
  },
  director: {
    guides: [
      'Look: cartoon-shaded 3D. Chunky rounded primitives, bold colours from the palette, outline true on hero parts, one soft key light plus ambient fill, plain gradient background. Hero centred; parts laid out along one axis so the eye follows the flow.',
      'Motion: slow camera dolly or orbit in every scene. Moving parts use spin, orbit or pulse at readable speeds. Highlight a part with pulse and the accent colour and by separating it from the others. Exploded layouts come from offsetting primitives along Y or X.',
      'Depth and polish: keep parts inside x -1.6..1.6; use a ground only when the object stands on a surface; at most two effects per scene (vignette, optional bloom for glowing parts).',
    ],
    avoid: [
      'text, labels or numbers in the scene',
      'camera cuts that hide the hero',
      'more than one new part per second',
    ],
  },
};

export const STORED_PACK_EXPLAINER: StoredPack = {
  pack: PACK_EXPLAINER,
  origin: 'builtin',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  updatedAtIso: '2026-01-01T00:00:00.000Z',
};
