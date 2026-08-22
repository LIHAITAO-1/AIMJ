import type { Character, Scene, Shot } from "@/lib/types";

export interface ExtractResult {
  characters: Array<Pick<Character, "name" | "description" | "ageGroup" | "gender" | "personaSummary" | "backstory">>;
  scenes: Array<Pick<Scene, "name" | "description">>;
  props: Array<{ name: string; description: string }>;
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

// 从显式“道具”行和常见物件词中提取基础道具，供 AI 不可用时继续完成资产初始化。
function guessPropNames(script: string): string[] {
  const explicit = Array.from(
    script.matchAll(/(?:道具|物品|关键道具)\s*[：:]\s*([^\n]+)/g),
    (match) => match[1].split(/[、,，和及\s]+/),
  ).flat();
  const common = [
    "手机", "汽车", "车", "钥匙", "笔记本", "报名表", "书包", "雨伞", "手表",
    "相机", "电脑", "耳机", "钱包", "文件", "信", "照片", "奖杯", "剑", "枪",
    "自行车", "摩托车", "咖啡", "水杯", "药瓶", "项链", "戒指",
  ].filter((name) => script.includes(name));
  return uniq([...explicit, ...common].map((name) => name.trim()).filter((name) => name.length > 0 && name.length <= 20)).slice(0, 30);
}

function firstContext(script: string, key: string): string {
  const idx = script.indexOf(key);
  if (idx < 0) return "";
  return script.slice(Math.max(0, idx - 40), Math.min(script.length, idx + 160)).replace(/\n/g, " ");
}

export function extractCharactersAndScenes(script: string): ExtractResult {
  const text = (script || "").trim();
  if (!text) {
    return { characters: [], scenes: [], props: [] };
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
  const props = guessPropNames(text).map((name) => ({
    name,
    description: `${name} 作为剧本中的固定道具，保持材质、颜色、尺寸、磨损和摆放关系前后一致。`,
  }));

  // 没有显式场景时兜底
  if (scenes.length === 0) {
    scenes.push({
      name: "主场景",
      description: "根据剧本文本自动提取的默认场景。",
    });
  }

  return { characters, scenes, props };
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
    durationMs: 5000,
    cameraNote: "自动生成运镜",
    audioUrl: "",
    videoFragmentUrl: "",
  }));
}

export function seededImageUrl(seed: string, width = 768, height = 1024) {
  return `https://picsum.photos/seed/${encodeURIComponent(seed)}/${width}/${height}`;
}
