import { canyonDemo } from './canyonDemo';
import { pirateDemo } from './pirateDemo';
import { townDemo } from './townDemo';
import type { DemoStory } from './types';

export const DEMO_LIST: DemoStory[] = [pirateDemo, townDemo, canyonDemo];

export const DEMOS: Record<string, DemoStory> = Object.fromEntries(
  DEMO_LIST.map((d) => [d.id, d])
);

const registeredDemos = new Map<string, DemoStory>();

export function registerDemo(story: DemoStory): void {
  registeredDemos.set(story.id, story);
}

export function unregisterDemo(id: string): void {
  registeredDemos.delete(id);
}

export function listDemos(): DemoStory[] {
  const out: DemoStory[] = [...DEMO_LIST];
  for (const story of registeredDemos.values()) {
    if (!DEMOS[story.id]) {
      out.push(story);
    }
  }
  return out;
}

export function getDemo(id: string): DemoStory {
  const found = registeredDemos.get(id) ?? DEMOS[id];
  if (!found) {
    const avail = listDemos().map((d) => d.id).join(', ');
    throw new Error(`Unknown demo "${id}". Available demos: ${avail}`);
  }
  return found;
}

export type { DemoStory };
export { pirateDemo, townDemo, canyonDemo };
