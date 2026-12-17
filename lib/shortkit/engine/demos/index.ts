import { canyonDemo } from './canyonDemo';
import { pirateDemo } from './pirateDemo';
import { townDemo } from './townDemo';
import type { DemoStory } from './types';

export const DEMO_LIST: DemoStory[] = [pirateDemo, townDemo, canyonDemo];

export const DEMOS: Record<string, DemoStory> = Object.fromEntries(
  DEMO_LIST.map((d) => [d.id, d])
);

export function getDemo(id: string): DemoStory {
  const found = DEMOS[id];
  if (!found) {
    throw new Error(
      `Unknown demo "${id}". Available demos: ${DEMO_LIST.map((d) => d.id).join(', ')}`
    );
  }
  return found;
}

export type { DemoStory };
export { pirateDemo, townDemo, canyonDemo };
