import { SET_LIST } from '../shortkit/engine/sets/registry';
import { EXPRESSION_IDS, listAnimClips, listCharacters } from '../shortkit/library';
import { FRAMING, FX_IDS, MOVE, TRANSITION } from '../shortkit/spec/schema';

export type LabSectionId =
  | 'characters'
  | 'animations'
  | 'camera'
  | 'effects'
  | 'props'
  | 'locations'
  | 'transitions'
  | 'ai-studio'
  | 'test-bench';

export interface LabSectionInfo {
  id: LabSectionId;
  title: string;
  description: string;
  href: string;
  active: boolean;
  countLabel?: string;
  readOnlyItems?: readonly string[];
}

export function getLabSections(characterCount?: number, animCount?: number): LabSectionInfo[] {
  const chars = characterCount ?? listCharacters().length;
  const anims = animCount ?? listAnimClips().length;
  const setNames = SET_LIST.map((s) => s.id);

  return [
    {
      id: 'characters',
      title: 'Characters',
      description: 'Browse, inspect expressions, and manage character packs.',
      href: '/lab/characters',
      active: true,
      countLabel: `${chars} items · ${EXPRESSION_IDS.length} expressions`,
    },
    {
      id: 'animations',
      title: 'Animations',
      description: 'Data-driven character clips, quality checks, and review player.',
      href: '/lab/animations',
      active: true,
      countLabel: `${anims} clips`,
    },
    {
      id: 'camera',
      title: 'Camera',
      description: 'Shot framing presets, moves, and track safety preview.',
      href: '/lab/camera',
      active: true,
      countLabel: `${FRAMING.length} framings · ${MOVE.length} moves`,
    },
    {
      id: 'effects',
      title: 'Effects',
      description: '2D screen bursts, analytic particles, and color mood grades.',
      href: '/lab/effects',
      active: true,
      countLabel: `${FX_IDS.length} effects`,
    },
    {
      id: 'props',
      title: 'Props',
      description: 'Hero objects and explainer inserts (charts, signs, counters).',
      href: '/lab?section=props',
      active: false,
      countLabel: 'Coming soon',
    },
    {
      id: 'locations',
      title: 'Locations',
      description: 'Modular 3D environments and time-of-day moods.',
      href: '/lab?section=locations',
      active: false,
      countLabel: `${SET_LIST.length} engine sets`,
      readOnlyItems: setNames,
    },
    {
      id: 'transitions',
      title: 'Transitions',
      description: 'Hard cuts, whips, and match transitions.',
      href: '/lab?section=transitions',
      active: false,
      countLabel: `${TRANSITION.length} engine transitions`,
      readOnlyItems: TRANSITION,
    },
    {
      id: 'ai-studio',
      title: 'AI Studio',
      description: 'Generate new library items as validated JSON data.',
      href: '/lab?section=ai-studio',
      active: false,
      countLabel: 'Coming soon',
    },
    {
      id: 'test-bench',
      title: 'Test Bench',
      description: 'Open the existing engine & script playback harness.',
      href: '/studio-test',
      active: true,
      countLabel: 'Open harness',
    },
  ];
}
