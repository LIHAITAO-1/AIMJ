import { splitScriptToEpisodes } from "@/lib/episodeSplit";

export type StructuredDialogue = {
  character: string;
  direction: string;
  text: string;
  voiceOver?: boolean;
};

export type StructuredBeat = {
  actions: string[];
  dialogues: StructuredDialogue[];
};

export type StructuredScene = {
  timeOfDay: "日" | "夜";
  interior: "内" | "外";
  location: string;
  characters: string[];
  beats: StructuredBeat[];
};

export type StructuredEpisode = {
  title: string;
  scenes: StructuredScene[];
};

export type StructuredShortDrama = {
  episodes: StructuredEpisode[];
};

type NormalizedDramaResult = {
  data: StructuredShortDrama;
  usedGeneratedContent: boolean;
};

function cleanText(value: unknown, maxLength = 280): string {
  return String(value || "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => cleanText(value, 40)).filter(Boolean)));
}

function stringList(value: unknown, maxItems = 12): string[] {
  if (Array.isArray(value)) return unique(value.map((item) => cleanText(item))).slice(0, maxItems);
  const text = cleanText(value);
  return text ? unique(text.split(/[、，,；;\/]/)).slice(0, maxItems) : [];
}

function normalizeTimeOfDay(value: unknown, fallback: "日" | "夜" = "日"): "日" | "夜" {
  const text = cleanText(value, 20);
  if (/(夜|晚|凌晨|黄昏|傍晚)/.test(text)) return "夜";
  if (/(日|早|晨|午|白天)/.test(text)) return "日";
  return fallback;
}

function normalizeInterior(value: unknown, fallback: "内" | "外" = "内"): "内" | "外" {
  const text = cleanText(value, 20);
  if (/(外|室外|街|路|海边|天台)/.test(text)) return "外";
  if (/(内|室内|房|厅|办公室|医院|公寓)/.test(text)) return "内";
  return fallback;
}

function readDialogue(value: unknown): StructuredDialogue | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const character = cleanText(item.character || item.speaker || item.name, 30);
  const text = cleanText(item.text || item.line || item.dialogue || item.content, 180);
  if (!character || !text) return null;
  const voiceOver = item.voiceOver === true || /^(VO|OS)$/i.test(cleanText(item.type, 10));
  return {
    character,
    direction: cleanText(item.direction || item.emotion || item.action || "", 80),
    text,
    voiceOver,
  };
}

function readBeat(value: unknown, fallback: StructuredBeat): StructuredBeat {
  if (!value || typeof value !== "object") return fallback;
  const item = value as Record<string, unknown>;
  const rawActions = Array.isArray(item.actions)
    ? item.actions
    : [item.action || item.visual || item.shot || item.description].filter(Boolean);
  const actions = rawActions
    .map((action) => cleanText(action))
    .map((action) => action.replace(/^▲\s*/, ""))
    .filter(Boolean)
    .slice(0, 6);
  const dialogueValues = Array.isArray(item.dialogues)
    ? item.dialogues
    : [item.dialogue].filter(Boolean);
  const dialogues = dialogueValues.map(readDialogue).filter((dialogue): dialogue is StructuredDialogue => Boolean(dialogue));
  return {
    actions: actions.length ? actions : fallback.actions,
    dialogues: dialogues.length ? dialogues : fallback.dialogues,
  };
}

function collectDialogueCharacters(beats: StructuredBeat[]): string[] {
  return beats.flatMap((beat) => beat.dialogues.map((dialogue) => dialogue.character));
}

function readScene(value: unknown, fallback: StructuredScene): StructuredScene {
  if (!value || typeof value !== "object") return fallback;
  const item = value as Record<string, unknown>;
  const rawBeats = Array.isArray(item.beats) ? item.beats : [];
  const beats = rawBeats.length
    ? rawBeats.map((beat, index) => readBeat(beat, fallback.beats[index] || fallback.beats[0]))
    : fallback.beats;
  const characters = unique([
    ...stringList(item.characters || item.cast || item.characterNames),
    ...collectDialogueCharacters(beats),
  ]);
  return {
    timeOfDay: normalizeTimeOfDay(item.timeOfDay || item.time, fallback.timeOfDay),
    interior: normalizeInterior(item.interior || item.space || item.locationType, fallback.interior),
    location: cleanText(item.location || item.scene || item.place, 80) || fallback.location,
    characters: characters.length ? characters : fallback.characters,
    beats: beats.length ? beats : fallback.beats,
  };
}

function readEpisode(value: unknown, fallback: StructuredEpisode): StructuredEpisode {
  if (!value || typeof value !== "object") return fallback;
  const item = value as Record<string, unknown>;
  const rawScenes = Array.isArray(item.scenes) ? item.scenes : [];
  const scenes = rawScenes.length
    ? rawScenes.map((scene, index) => readScene(scene, fallback.scenes[index] || fallback.scenes[0]))
    : fallback.scenes;
  return {
    title: cleanText(item.title || item.name, 80) || fallback.title,
    scenes: scenes.length ? scenes : fallback.scenes,
  };
}

function sourceLines(source: string): string[] {
  return source
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((line) => cleanText(line, 220))
    .filter(Boolean)
    .slice(0, 10);
}

function speakerNames(source: string): string[] {
  return unique(Array.from(source.matchAll(/(?:^|\n)\s*([^\s：:\n]{1,12})\s*[（(][^\n）)]*[）)]\s*[：:]/g), (match) => match[1]));
}

// 模型不可用或结构完全失效时仍能产出可编辑、可解析的规整骨架。
export function createStructuredDramaFallback(sourceText: string, title = ""): StructuredShortDrama {
  const sourceEpisodes = splitScriptToEpisodes(sourceText);
  const episodes = (sourceEpisodes.length ? sourceEpisodes : [{ title: "", content: sourceText }])
    .slice(0, 20)
    .map((episode, episodeIndex) => {
      const lines = sourceLines(episode.content);
      const cast = speakerNames(episode.content);
      const sceneLines = lines.length ? lines : ["根据原文补充本场冲突和行动。"];
      return {
        title: cleanText(
          episodeIndex === 0 && title ? title : episode.title.replace(/^第\s*[0-9一二三四五六七八九十]+\s*集\s*/, ""),
          80,
        ) || `第${episodeIndex + 1}集`,
        scenes: sceneLines.map((line) => ({
          timeOfDay: "日" as const,
          interior: "内" as const,
          location: "待补充地点",
          characters: cast.length ? cast : ["待补充人物"],
          beats: [{ actions: [line], dialogues: [] }],
        })),
      };
    });
  return { episodes: episodes.length ? episodes : [{ title: title || "第1集", scenes: [] }] };
}

export function normalizeStructuredDrama(value: unknown, fallback: StructuredShortDrama): NormalizedDramaResult {
  if (!value || typeof value !== "object") return { data: fallback, usedGeneratedContent: false };
  const source = value as Record<string, unknown>;
  const rawEpisodes = Array.isArray(source.episodes) ? source.episodes : [];
  if (!rawEpisodes.length) return { data: fallback, usedGeneratedContent: false };
  const hasGeneratedScenes = rawEpisodes.some((episode) => {
    if (!episode || typeof episode !== "object") return false;
    const scenes = (episode as Record<string, unknown>).scenes;
    return Array.isArray(scenes) && scenes.length > 0;
  });
  const episodes = rawEpisodes
    .slice(0, 20)
    .map((episode, index) => readEpisode(episode, fallback.episodes[index] || fallback.episodes[0]))
    .filter((episode) => episode.scenes.length > 0);
  return {
    data: { episodes: episodes.length ? episodes : fallback.episodes },
    usedGeneratedContent: hasGeneratedScenes && episodes.length > 0,
  };
}

export function renderStructuredDrama(value: StructuredShortDrama): string {
  return value.episodes.map((episode, episodeIndex) => {
    const episodeNo = episodeIndex + 1;
    const title = cleanText(episode.title, 80) || `第${episodeNo}集`;
    const heading = new RegExp(`^第\\s*${episodeNo}\\s*集`).test(title)
      ? title
      : `第${episodeNo}集（${title}）`;
    const scenes = episode.scenes.map((scene, sceneIndex) => {
      const lines = [
        `${episodeNo}-${sceneIndex + 1} ${scene.timeOfDay} ${scene.interior} ${scene.location}`,
        `出场人物：${scene.characters.join("、") || "待补充人物"}`,
      ];
      scene.beats.forEach((beat) => {
        beat.actions.forEach((action) => lines.push(`▲ ${action}`));
        beat.dialogues.forEach((dialogue) => {
          const action = dialogue.direction ? `（${dialogue.direction}）` : "";
          const voiceOver = dialogue.voiceOver ? "（VO）" : action;
          lines.push(`${dialogue.character}${voiceOver}：${dialogue.text}`);
        });
      });
      return lines.join("\n");
    });
    return [heading, ...scenes].join("\n\n");
  }).join("\n\n").trim();
}
