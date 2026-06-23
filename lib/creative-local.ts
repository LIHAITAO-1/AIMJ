import { db } from "@/lib/db";
import type { Chapter, Character, Drama, Scene, Shot, Voice, Work } from "@/lib/types";

export type CreativeSnapshot = {
  dramas: Drama[];
  chapters: Chapter[];
  characters: Character[];
  scenes: Scene[];
  voices: Voice[];
  shots: Shot[];
  works: Work[];
};

export const EMPTY_CREATIVE_SNAPSHOT: CreativeSnapshot = {
  dramas: [],
  chapters: [],
  characters: [],
  scenes: [],
  voices: [],
  shots: [],
  works: [],
};

let creativeWriteSuspended = 0;

export function isCreativeWriteSuspended(): boolean {
  return creativeWriteSuspended > 0;
}

export async function withCreativeWriteSuspended<T>(task: () => Promise<T>): Promise<T> {
  creativeWriteSuspended += 1;
  try {
    return await task();
  } finally {
    creativeWriteSuspended = Math.max(0, creativeWriteSuspended - 1);
  }
}

export async function readLocalCreativeSnapshot(userId: string): Promise<CreativeSnapshot> {
  const dramas = await db.dramas.where("userId").equals(userId).sortBy("createdAt");
  const dramaIds = dramas.map((item) => item.id);
  if (!dramaIds.length) {
    return { ...EMPTY_CREATIVE_SNAPSHOT };
  }

  const [chapters, characters, scenes, voices, works] = await Promise.all([
    db.chapters.where("dramaId").anyOf(dramaIds).sortBy("createdAt"),
    db.characters.where("dramaId").anyOf(dramaIds).sortBy("createdAt"),
    db.scenes.where("dramaId").anyOf(dramaIds).sortBy("createdAt"),
    db.voices.where("dramaId").anyOf(dramaIds).sortBy("createdAt"),
    db.works.where("dramaId").anyOf(dramaIds).sortBy("createdAt"),
  ]);

  const chapterIds = chapters.map((item) => item.id);
  const shots = chapterIds.length ? await db.shots.where("chapterId").anyOf(chapterIds).sortBy("createdAt") : [];

  return {
    dramas,
    chapters,
    characters,
    scenes,
    voices,
    shots,
    works,
  };
}

export async function replaceLocalCreativeSnapshot(userId: string, snapshot: CreativeSnapshot): Promise<void> {
  await withCreativeWriteSuspended(async () => {
    const current = await readLocalCreativeSnapshot(userId);
    const currentDramaIds = current.dramas.map((item) => item.id);
    const currentChapterIds = current.chapters.map((item) => item.id);

    await db.transaction("rw", db.tables, async () => {
      if (currentChapterIds.length) {
        await db.shots.where("chapterId").anyOf(currentChapterIds).delete();
      }
      if (currentDramaIds.length) {
        await db.works.where("dramaId").anyOf(currentDramaIds).delete();
        await db.voices.where("dramaId").anyOf(currentDramaIds).delete();
        await db.scenes.where("dramaId").anyOf(currentDramaIds).delete();
        await db.characters.where("dramaId").anyOf(currentDramaIds).delete();
        await db.chapters.where("dramaId").anyOf(currentDramaIds).delete();
        await db.dramas.where("userId").equals(userId).delete();
      }

      if (snapshot.dramas.length) await db.dramas.bulkPut(snapshot.dramas);
      if (snapshot.chapters.length) await db.chapters.bulkPut(snapshot.chapters);
      if (snapshot.characters.length) await db.characters.bulkPut(snapshot.characters);
      if (snapshot.scenes.length) await db.scenes.bulkPut(snapshot.scenes);
      if (snapshot.voices.length) await db.voices.bulkPut(snapshot.voices);
      if (snapshot.shots.length) await db.shots.bulkPut(snapshot.shots);
      if (snapshot.works.length) await db.works.bulkPut(snapshot.works);
    });
  });
}

function byUpdatedAt<T extends { id: string; updatedAt: string }>(items: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    const existing = map.get(item.id);
    if (!existing || new Date(item.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
      map.set(item.id, item);
    }
  }
  return map;
}

function mergeEntityList<T extends { id: string; createdAt: string; updatedAt: string }>(localItems: T[], remoteItems: T[]): T[] {
  const mergedMap = new Map<string, T>();
  for (const [id, item] of Array.from(byUpdatedAt(remoteItems).entries())) {
    mergedMap.set(id, item);
  }
  for (const [id, item] of Array.from(byUpdatedAt(localItems).entries())) {
    mergedMap.set(id, item);
  }
  return Array.from(mergedMap.values()).sort(
    (a, b) => new Date(a.createdAt ?? a.updatedAt).getTime() - new Date(b.createdAt ?? b.updatedAt).getTime(),
  );
}

export function mergeCreativeSnapshots(localSnapshot: CreativeSnapshot, remoteSnapshot: CreativeSnapshot): CreativeSnapshot {
  return {
    dramas: mergeEntityList(localSnapshot.dramas, remoteSnapshot.dramas),
    chapters: mergeEntityList(localSnapshot.chapters, remoteSnapshot.chapters),
    characters: mergeEntityList(localSnapshot.characters, remoteSnapshot.characters),
    scenes: mergeEntityList(localSnapshot.scenes, remoteSnapshot.scenes),
    voices: mergeEntityList(localSnapshot.voices, remoteSnapshot.voices),
    shots: mergeEntityList(localSnapshot.shots, remoteSnapshot.shots),
    works: mergeEntityList(localSnapshot.works, remoteSnapshot.works),
  };
}
