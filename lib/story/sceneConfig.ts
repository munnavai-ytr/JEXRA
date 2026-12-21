import { actorGroundD, actorPose } from '@/lib/shortkit/engine/acting/actions';
import { evalTrack } from '@/lib/shortkit/engine/camera/moves';
import { getCastMember } from '@/lib/shortkit/engine/cast/cast';
import type { DemoStory } from '@/lib/shortkit/engine/demos/types';
import type { SetSceneActor } from '@/lib/shortkit/engine/scenes/setScene';
import type { CamFrame, WordCue } from '@/lib/shortkit/engine/types';
import type { FxEvent } from '@/lib/shortkit/library/fx/types';

export interface StorySceneRuntimeConfig {
  actors: SetSceneActor[];
  words: WordCue[];
  fx: FxEvent[];
  defaultCam: (F: number) => CamFrame;
  frames: number;
}

/**
 * Mirrors buildDemoSceneActors() in components/studio/StudioTest.tsx (lines 174-196)
 * so /new does not need to import from or refactor StudioTest.tsx.
 */
export function buildSceneConfigFromStory(story: DemoStory): StorySceneRuntimeConfig {
  const actors: SetSceneActor[] = story.actors.map((track) => {
    const member = getCastMember(track.castId);
    return {
      id: track.id,
      style: member.style,
      pose: (F: number) => actorPose(track, F, story.camMid),
      ground: (F: number) => actorGroundD(track, F),
    };
  });

  return {
    actors,
    words: story.words,
    fx: story.fx ?? [],
    defaultCam: (F: number) => evalTrack(story.track, F) as CamFrame,
    frames: story.frames,
  };
}
