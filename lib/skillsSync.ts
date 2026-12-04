import type { SkillRecord } from './types';
import { normalizeSkillCategory, normalizeSkillPlatform, SKILL_LIMITS } from './skills';

function parseTimestampMs(iso: string | undefined): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export function normalizeSkillRecord(raw: SkillRecord): SkillRecord {
  const createdAt = raw.createdAt || raw.updatedAt || new Date(0).toISOString();
  const updatedAt = raw.updatedAt || createdAt;
  return {
    id: raw.id,
    userId: raw.userId ?? null,
    name: String(raw.name || '').trim().slice(0, SKILL_LIMITS.nameMax),
    description: String(raw.description || '').trim().slice(0, SKILL_LIMITS.descriptionMax),
    category: normalizeSkillCategory(raw.category),
    targetPlatform: normalizeSkillPlatform(raw.targetPlatform),
    polishingPrompt: String(raw.polishingPrompt || '')
      .trim()
      .slice(0, SKILL_LIMITS.polishingPromptMax),
    createdAt,
    updatedAt,
    deleted: Boolean(raw.deleted),
    synced: Boolean(raw.synced),
    ...(raw.syncError ? { syncError: raw.syncError } : {}),
  };
}

export interface MergeSkillsResult {
  mergedAll: SkillRecord[];
  activeSkills: SkillRecord[];
  toPush: SkillRecord[];
}

/**
 * Pure last-write-wins merge with tombstone support:
 * - Compares updatedAt timestamps per Skill ID.
 * - If timestamps tie and either record is a tombstone (deleted: true), tombstone wins
 *   so a deleted Skill never resurrects across devices.
 * - Records whose winning copy came from an unsynced local state are returned in `toPush`.
 */
export function mergeSkillsLww(
  localRecords: SkillRecord[],
  remoteRecords: SkillRecord[]
): MergeSkillsResult {
  const localMap = new Map<string, SkillRecord>();
  for (const item of localRecords) {
    if (!item?.id) continue;
    localMap.set(item.id, normalizeSkillRecord(item));
  }

  const remoteMap = new Map<string, SkillRecord>();
  for (const item of remoteRecords) {
    if (!item?.id) continue;
    remoteMap.set(item.id, normalizeSkillRecord({ ...item, synced: true }));
  }

  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const mergedAll: SkillRecord[] = [];
  const toPush: SkillRecord[] = [];

  for (const id of allIds) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);

    if (local && !remote) {
      if (local.synced) {
        // Previously synced record that no longer exists remotely -> treat as tombstone locally
        // only if deleted flag is already true; otherwise preserve local copy as unsynced so data is never dropped silently.
        if (local.deleted) {
          mergedAll.push({ ...local, synced: true });
        } else {
          const preserved: SkillRecord = { ...local, synced: false };
          mergedAll.push(preserved);
          toPush.push(preserved);
        }
      } else {
        mergedAll.push(local);
        toPush.push(local);
      }
      continue;
    }

    if (!local && remote) {
      const cleanRemote: SkillRecord = { ...remote, synced: true };
      mergedAll.push(cleanRemote);
      continue;
    }

    if (local && remote) {
      const localMs = parseTimestampMs(local.updatedAt);
      const remoteMs = parseTimestampMs(remote.updatedAt);

      if (localMs > remoteMs) {
        // Local edit or local tombstone is newer
        const winner: SkillRecord = {
          ...local,
          synced: false,
        };
        mergedAll.push(winner);
        toPush.push(winner);
      } else if (remoteMs > localMs) {
        // Remote edit or remote tombstone is newer
        const winner: SkillRecord = {
          ...remote,
          synced: true,
          syncError: undefined,
        };
        mergedAll.push(winner);
      } else {
        // Tie: deleted tombstone always wins so deleted skills stay deleted
        const tombstoneWins = local.deleted || remote.deleted;
        const winner: SkillRecord = {
          ...(remote.deleted || !local.deleted ? remote : local),
          deleted: tombstoneWins,
          synced: local.deleted && !remote.deleted ? false : true,
          syncError: undefined,
        };
        mergedAll.push(winner);
        if (!winner.synced) {
          toPush.push(winner);
        }
      }
    }
  }

  mergedAll.sort((a, b) => parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt));
  const activeSkills = mergedAll.filter((s) => !s.deleted);

  return { mergedAll, activeSkills, toPush };
}

export function markSkillTombstone(skill: SkillRecord, nowIso = new Date().toISOString()): SkillRecord {
  return {
    ...normalizeSkillRecord(skill),
    deleted: true,
    synced: false,
    updatedAt: nowIso,
    syncError: undefined,
  };
}
