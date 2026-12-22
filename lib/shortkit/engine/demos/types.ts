import type { FxEvent } from '../../library/fx/types';
import type { InsertEvent } from '../../library/inserts/types';
import type { PropTimeline } from '../../spec/propTimeline';
import type { ActorTrack } from '../acting/actions';
import type { CameraTrack } from '../camera/moves';
import type { SetHour } from '../sets/types';
import type { V3, WordCue } from '../types';

export interface DemoStory {
  id: string;
  title: string;
  subtitle: string;
  setId: string;
  hour: SetHour;
  frames: number;
  track: CameraTrack;
  camMid: V3;
  words: WordCue[];
  actors: ActorTrack[];
  props?: PropTimeline[];
  fx?: FxEvent[];
  inserts?: InsertEvent[];
  lang?: 'en' | 'bn';
  generated?: true;
}
