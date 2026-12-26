import { roundOneDecimal, VideoPlan } from './types';

export function diffPlans(previous: VideoPlan, next: VideoPlan): string[] {
  const changes: string[] = [];

  if (previous.title !== next.title) {
    changes.push(`Title updated to "${next.title}"`);
  }
  if (previous.logline !== next.logline) {
    changes.push('Logline updated');
  }
  if (previous.style.pacing !== next.style.pacing) {
    changes.push(`Pacing changed from ${previous.style.pacing} to ${next.style.pacing}`);
  }
  if (previous.tone !== next.tone) {
    changes.push(`Tone changed to "${next.tone}"`);
  }
  if (previous.needs.voice !== next.needs.voice) {
    changes.push(`Voice changed from ${previous.needs.voice} to ${next.needs.voice}`);
  }
  if (previous.needs.characters !== next.needs.characters) {
    changes.push(
      next.needs.characters ? 'Characters marked as needed' : 'Characters marked as not needed'
    );
  }

  const prevDur = roundOneDecimal(previous.format.durationSec);
  const nextDur = roundOneDecimal(next.format.durationSec);
  if (prevDur !== nextDur) {
    changes.push(`Duration changed from ${prevDur}s to ${nextDur}s`);
  }

  if (previous.beats.length !== next.beats.length) {
    changes.push(`Beats changed from ${previous.beats.length} to ${next.beats.length}`);
  } else {
    let editedBeats = 0;
    for (let i = 0; i < previous.beats.length; i += 1) {
      const a = previous.beats[i];
      const b = next.beats[i];
      if (
        a.title !== b.title ||
        a.seconds !== b.seconds ||
        a.narration !== b.narration ||
        a.visuals !== b.visuals ||
        (a.camera ?? '') !== (b.camera ?? '')
      ) {
        editedBeats += 1;
      }
    }
    if (editedBeats > 0) {
      changes.push(`Updated ${editedBeats} beat${editedBeats === 1 ? '' : 's'}`);
    }
  }

  if (changes.length === 0) {
    changes.push('No major structural changes detected');
  }

  return changes;
}
