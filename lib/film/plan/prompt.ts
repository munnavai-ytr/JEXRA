// Builds privacy-safe director LLM prompts (only chosen set catalog, cast table, and shot list).
import { getCatalog, renderCatalogText } from '../../shortkit/spec/catalog.ts';
import type { ChatMessage } from '../../shortkit/llm/openrouter.ts';
import { getCastLook } from '../castLooks.ts';
import {
  FILM_PLAN_LIMITS,
  type CastSlot,
  type FilmCharacter,
  type FilmHour,
  type FilmScene,
  type FilmSetId,
  type Lang,
  type PlannedShot,
} from '../types.ts';

export interface BuildDirectorMessagesInput {
  scene: FilmScene;
  skeleton: PlannedShot[];
  cast: CastSlot[];
  characters: FilmCharacter[];
  setId: FilmSetId;
  hour: FilmHour;
  language: Lang;
  isFirstSceneOfVideo?: boolean;
  note?: string;
  repair?: {
    previousRaw: string;
    issues: string[];
  };
}

function renderSingleSetCatalog(setId: FilmSetId): string {
  const full = getCatalog();
  const filteredSets = full.sets.filter((s) => s.id === setId);
  const chosenSet = filteredSets[0];
  const baseText = renderCatalogText({
    ...full,
    sets: filteredSets.length > 0 ? filteredSets : full.sets.slice(0, 1),
    // Keep only cast blurbs relevant via our cast table in user prompt
    cast: [],
  });
  const anchorPosLines = chosenSet
    ? [
        '',
        'ANCHOR COORDINATES (x, z in meters — use to keep actors >= 1 m apart and walks <= 1.8 m/s):',
        ...chosenSet.anchors.map(
          (a) => `- ${a.id}: (${a.pos[0].toFixed(2)}, ${a.pos[2].toFixed(2)})`
        ),
      ]
    : [];
  return [baseText, ...anchorPosLines].join('\n');
}

export function buildDirectorMessages(input: BuildDirectorMessagesInput): ChatMessage[] {
  const { scene, skeleton, cast, characters, setId, hour, language, isFirstSceneOfVideo, note } =
    input;
  const charById = new Map(characters.map((c) => [c.id, c]));
  const localByCharId = new Map<string, string>();
  for (const slot of cast) {
    if (slot.characterId) localByCharId.set(slot.characterId, slot.localId);
  }

  const catalogBlock = renderSingleSetCatalog(setId);

  const systemPrompt = `You are the DIRECTOR of a 3D cartoon engine.
The editor has already cut the voice into shots with fixed durations and subtitles. Do NOT change durations or text.
For every shot choose the camera and acting so the picture illustrates what is being said.
Output ONLY a single JSON object (no markdown fences, no prose, no comments).

${catalogBlock}

OUTPUT SHAPE:
{
  "starts": { "<localId>": "<anchorId>", ... },
  "props"?: [{ "id": "<propInstanceId>", "prop": "<propId>", "at"?: "<anchorId>", "heldBy"?: "<localId>", "hand"?: "R"|"L", "yaw"?: -360..360, "scale"?: 0.7..1.6 }],
  "shots": [
    {
      "i": 0,
      "framing": "wide" | "medium" | "close" | "extreme" | "drone" | "ots",
      "focus": "<localId>" | "<anchorId>" | "group",
      "from"?: "<localId>",
      "side": "left" | "center" | "right",
      "height": "low" | "eye" | "high",
      "move": "push" | "pull" | "arcL" | "arcR" | "drift" | "shake" | "truckL" | "truckR" | "craneUp" | "craneDown" | "zoomIn" | "zoomOut" | "dutch" | "handheld" | "orbit" | "punch" | "dollyZoom",
      "transition": "cut" | "whip",
      "acts": [{ "actor": "<localId>", "do": "<act>", "to"?: "<anchorId|localId|propInstanceId>", "at"?: 0..0.9, "span"?: 0.1..1, "side"?: "L"|"R", "style"?: "run"|"sneak"|"crawl" }],
      "fx"?: [{ "id": "<fxId>", "on"?: "<localId|anchorId|propInstanceId>", "at"?: 0..0.95, "span"?: 0.05..1, "intensity"?: 0.2..1.5 }],
      "insert"?: [{ "id": "<insertId>", "text"?: "<short>", "lines"?: ["<short>"], "nodes"?: ["<step>"], "value"?: { "from": 0, "to": 100, "prefix"?: "", "suffix"?: "%" }, "on"?: "<localId|anchorId|propInstanceId>", "at"?: 0..0.9, "span"?: 0.1..1, "pos"?: "top"|"center"|"bottom", "tone"?: "info"|"warn"|"good" }]
    }
  ]
}

CINEMATOGRAPHY GUIDE:
- Vary shot sizes and moves; never repeat the same framing twice in a row.
- Open scenes with "drone" or "wide" using "push", "orbit", or "craneDown" (avoid frantic moves on drone shots).
- Two-character conversations: use "ots" with "from" set to the listener and "focus" set to the speaker.
- Big reactions/reveals: use "extreme" or "close" paired with "punch" (max 2 per scene) or "dollyZoom".
- Tension/unease: try "dutch" or "handheld" (at most 2 shots in a row).
- Motion/energy: use "truckL"/"truckR", "craneUp"/"craneDown", or "orbit" to keep the camera alive.
- Calm narration: prefer "drift", "push", "pull", "zoomIn", or "zoomOut".

EFFECTS GUIDE:
- Use effects selectively: at most ~40% of shots should have "fx", and max 2 effects per shot.
- Impacts/surprises: "flash" or "impact" (with "on" actor/anchor); motion bursts: "speedLines" or "focusVignette".
- Physical beats: "dust" (running/fall), "sparks" (metal/hit), "splash" (water), "smoke", "confetti" (win).
- Rare big beats: max 1 "explosion" and max 1 "rain" per scene.
- Mood grades ("gradeWarm", "gradeCold", "gradeDanger", "gradeNight"): at most 1 grade per shot.
- Put "on" only on an actor id, anchor id, or prop instance id when the effect belongs at a point in the world.

ACTING GUIDE:
- Aim for 1–2 expressive acts per shot (max 4); put reactions on the listening or reacting character.
- Confusion/question: shrug, thinking. Confidence/attitude: handsOnHips, armsCrossed, salute, bow.
- Praise/joy: clap, cheer, laugh. Frustration/fail: facepalm, angryFist, cry, dizzy.
- Shock/danger: jumpBack, freezeShock, panic, duck, diveCover. Urgency/stealth: walk with style "run", "sneak", or "crawl".
- Interaction/action: pointForward, beckon, push, pull, pressButton, crouch, trip, pickUp, holdUp, throw, hitDown, pour, lookThrough, usePhone, climbLadder, drop.
- Use "at" (0..0.9) to hit the right beat in the sentence. Avoid repeating the same act back-to-back in one scene.
- Use "fallBack" / "diveCover" sparingly; if a character falls, follow with "getUp" in a later shot (never start on the ground).

PROPS GUIDE:
- Add 1–2 story props in "props" when the dialogue/narration centers on an object (loaf, bucket, phone, binoculars, hammer, moneyStack, etc.).
- Set either "at" (anchor id) or "heldBy" (localId) on each prop. Give each prop a short lowercase "id" (e.g. "bread", "myphone").
- Use prop acts (pickUp, holdUp, hitDown, pour, lookThrough, usePhone, climbLadder) with "to" = the prop's instance "id".
- For "pickUp", place the character near that prop's anchor (or walk them there first). "throw" takes the target actor/anchor in "to"; "drop" takes nothing.

EXPLAINER GUIDE:
- Add at most 1–3 explainer inserts in a scene (max 1 per shot, max 5 total) for key explanations, stats, reveals, or comic beats.
- Use "label"/"arrow" with "on" to call out a character/prop; "counter"/"bar" for numbers/progress; "board"/"sign" for 1–3 bullet facts; "flow" for 2–4 short steps; "stamp" for a big impact word.
- Keep text ultra-short and distinct from the spoken subtitle; avoid overlapping subtitles (prefer "top" or "center"). Use ${language === 'bn' ? 'Bengali script (বাংলা)' : 'English'} for insert text.

DIRECTOR & ENGINE RULES:
- "talk" is NOT an act: dialogue speakers talk automatically.
- "walk" MUST have "to" set to a set anchor ID (never an actor ID), walk speed <= 1.8 m/s (check anchor coordinates; give longer walks large spans or skip the walk), and two walks for the same actor must never overlap.
- "point", "look", and "turn" MUST include "to" (either an anchor ID or a local actor ID).
- Never give two actors the same "walk" destination anchor or the same "starts" anchor (keep actors at least 1 m apart).
- Never use the same framing twice in a row. When there are 6+ shots include at least one "close" and one "wide".
- Use "shake" sparingly for impact/surprise beats. Max 4 "whip" transitions per scene (ignored on shot 0).
- Pacing here is voice-driven (shots are 1.5–4 s), so prefer smooth moves and gentle framing changes over frantic cuts.
- Dialogue shots: set "focus" to the speaking actor's localId (or "group"). Narration shots: focus the character the narration is about, a relevant anchor, or "group".
- Extras (marked extra=true) are background people: they may walk, look, or wave, never speak.
${isFirstSceneOfVideo ? '- This is the opening scene of the video: shot 0 should be an establishing "medium" or "wide" shot.\n' : ''}- Do not invent anchor IDs, actor IDs, prop IDs, insert IDs, act names, or fx names. Return every shot index i from 0 to ${Math.max(0, skeleton.length - 1)}.`;

  const castLines = cast.map((slot) => {
    const look = getCastLook(slot.castId);
    if (slot.extra) {
      return `- ${slot.localId}: (background extra, extra=true) look=${slot.castId} (${look.blurb})`;
    }
    const ch = slot.characterId ? charById.get(slot.characterId) : undefined;
    const label = ch ? `${ch.name}, role=${ch.role}` : 'character';
    return `- ${slot.localId}: ${label}, look=${slot.castId} (${look.blurb})`;
  });

  const shotLines = skeleton.map((sh) => {
    const speakerLocal = sh.speakerId ? localByCharId.get(sh.speakerId) : undefined;
    const kindLabel =
      sh.kind === 'dialogue' && speakerLocal ? `dialogue by ${speakerLocal}` : 'narration';
    return `- i=${sh.i} (${sh.seconds.toFixed(1)}s) [${kindLabel}]: "${sh.text}"`;
  });

  const userParts = [
    `Scene: "${scene.title}" | Set: ${setId} | Hour: ${hour}${scene.mood ? ` | Mood: ${scene.mood}` : ''} | Language: ${language}`,
    '',
    'CAST IN THIS SCENE:',
    ...castLines,
    '',
    'SHOT LIST (fixed timing & spoken words — do not change):',
    ...shotLines,
  ];

  const cleanNote = note?.trim().slice(0, FILM_PLAN_LIMITS.maxNoteChars);
  if (cleanNote) {
    userParts.push('', `User direction note: ${cleanNote}`);
  }

  userParts.push('', 'Return ONLY the JSON object.');

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userParts.join('\n') },
  ];

  if (input.repair) {
    messages.push({
      role: 'assistant',
      content: input.repair.previousRaw.slice(0, 8000),
    });
    messages.push({
      role: 'user',
      content: [
        'Your previous JSON had these issues. Fix ALL of them and return ONLY the corrected JSON object:',
        ...input.repair.issues.map((m) => `- ${m}`),
      ].join('\n'),
    });
  }

  return messages;
}
