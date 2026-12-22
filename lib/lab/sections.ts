import { SET_LIST } from '../shortkit/engine/sets/registry';
import {
  EXPRESSION_IDS,
  INSERT_DEFS,
  listAnimClips,
  listCharacters,
  listProps,
  listWorlds,
} from '../shortkit/library';
import { FRAMING, FX_IDS, MOVE, TRANSITION } from '../shortkit/spec/schema';

export type LabSectionId =
  | 'characters'
  | 'animations'
  | 'camera'
  | 'effects'
  | 'props'
  | 'inserts'
  | 'worlds'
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

export function getLabSections(
  characterCount?: number,
  animCount?: number,
  propCount?: number,
  worldCount?: number
): LabSectionInfo[] {
  const chars = characterCount ?? listCharacters().length;
  const anims = animCount ?? listAnimClips().length;
  const props = propCount ?? listProps().length;
  const worlds = worldCount ?? listWorlds().length;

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
      description: 'Procedural 3D hero objects, hand grips, and prop-act tests.',
      href: '/lab/props',
      active: true,
      countLabel: `${props} props`,
    },
    {
      id: 'inserts',
      title: 'Inserts',
      description: '2D explainer cards, counters, bars, flowcharts, and stamps.',
      href: '/lab/inserts',
      active: true,
      countLabel: `${INSERT_DEFS.length} templates`,
    },
    {
      id: 'worlds',
      title: 'Worlds',
      description: 'Open-ended data-only scenes, procedural geometry, and JSON tester.',
      href: '/lab/worlds',
      active: true,
      countLabel: `${worlds} worlds · ${SET_LIST.length} legacy sets`,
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
