import { db } from "./db";
import type { Drama, Chapter, Character, Scene, Voice, Shot } from "./types";

export interface DramaExport {
  version: 1;
  exportedAt: string;
  drama: Drama;
  chapters: Chapter[];
  characters: Character[];
  scenes: Scene[];
  voices: Voice[];
  shots: Shot[];
}

export async function exportDramaToJson(dramaId: string): Promise<DramaExport> {
  const drama = await db.dramas.get(dramaId);
  const chapters = await db.chapters.where("dramaId").equals(dramaId).toArray();
  const chapterIds = chapters.map((c) => c.id);
  const [characters, scenes, voices, shots] = await Promise.all([
    db.characters.where("dramaId").equals(dramaId).toArray(),
    db.scenes.where("dramaId").equals(dramaId).toArray(),
    db.voices.where("dramaId").equals(dramaId).toArray(),
    chapterIds.length ? db.shots.where("chapterId").anyOf(chapterIds).toArray() : Promise.resolve([]),
  ]);
  if (!drama) throw new Error("漫剧不存在");
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    drama,
    chapters,
    characters,
    scenes,
    voices,
    shots,
  };
}

export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
