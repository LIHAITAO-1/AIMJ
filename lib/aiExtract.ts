import type { Character, Scene, Shot } from "@/lib/types";

export interface ExtractResult {
  characters: Array<Pick<Character, "name" | "description" | "ageGroup" | "gender" | "personaSummary" | "backstory">>;
  scenes: Array<Pick<Scene, "name" | "description">>;
}

function uniq<T>(arr: T[]) {
  return Array.from(new Set(arr));
}

function guessCharacterNames(script: string): string[] {
  const lineNames = Array.from(
    script.matchAll(/(?:^|\n)\s*([^\s：:\n]{1,12})\s*[：:]/g),
    (m) => m[1]
  );
  const excludes = new Set(["旁白", "系统", "镜头", "字幕"]);
  return uniq(lineNames.filter((x) => !excludes.has(x)));
}

function guessSceneNames(script: string): string[] {
  const names = Array.from(script.matchAll(/【([^】]{1,30})】/g), (m) => m[1]);
  return uniq(names);
}

function firstContext(script: string, key: string): string {
  const idx = script.indexOf(key);
  if (idx < 0) return "";
  return script.slice(Math.max(0, idx - 40), Math.min(script.length, idx + 160)).replace(/\n/g, " ");
}

export function extractCharactersAndScenes(script: string): ExtractResult {
  const text = (script || "").trim();
  if (!text) {
    return { characters: [], scenes: [] };
  }

  const names = guessCharacterNames(text).slice(0, 12);
  const characters = names.map((name) => {
    const context = firstContext(text, `${name}：`);
    return {
      name,
      description: context || `${name} 是本剧核心人物。`,
      ageGroup: "青年",
      gender: "未知",
      personaSummary: `${name} 的人物标签待完善`,
      backstory: `根据剧本自动提取：${context || `${name} 的背景故事待补充。`}`,
    };
  });

  const sceneNames = guessSceneNames(text).slice(0, 12);
  const scenes = sceneNames.map((name) => {
    const context = firstContext(text, `【${name}】`);
    return {
      name,
      description: context || `${name} 场景描述待完善。`,
    };
  });

  // 没有显式场景时兜底
  if (scenes.length === 0) {
    scenes.push({
      name: "主场景",
      description: "根据剧本文本自动提取的默认场景。",
    });
  }

  return { characters, scenes };
}

export function generateStoryboard(
  script: string,
  sceneIds: string[],
  characterIds: string[],
  chapterId: string
): Omit<Shot, "id" | "createdAt" | "updatedAt">[] {
  const chunks = (script || "")
    .split(/\n+/)
    .map((x) => x.trim())
    .filter((x) => x.length > 0)
    .slice(0, 40);

  const lines = chunks.length ? chunks : ["镜头1：根据剧本自动生成分镜"];

  return lines.map((line, idx) => ({
    chapterId,
    order: idx,
    sceneId: sceneIds[idx % Math.max(1, sceneIds.length)] || "",
    characterIds: characterIds.slice(0, Math.min(2, characterIds.length)),
    scriptLine: line.slice(0, 500),
    narration: "",
    durationMs: 3000,
    cameraNote: "自动生成运镜",
    audioUrl: "",
    videoFragmentUrl: "",
  }));
}

export function seededImageUrl(seed: string, width = 768, height = 1024) {
  return `https://picsum.photos/seed/${encodeURIComponent(seed)}/${width}/${height}`;
}

