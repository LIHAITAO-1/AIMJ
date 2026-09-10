export type AutoDialogueSegment = {
  characterName: string;
  text: string;
  startSec: number;
  endSec: number;
};

export type AutoSubshot = {
  index: number;
  startSec: number;
  endSec: number;
  shotType: string;
  camera: string;
  visual: string;
  action: string;
  dialogue: string;
  sfx: string;
};

export type AutoSceneBeat = {
  beatId: string;
  sortKey: string;
  text: string;
  startSec: number;
  endSec: number;
  dialogue?: AutoDialogueSegment;
};

export type ParsedAutoScene = {
  episodeNo: number;
  episodeId: string;
  scriptSceneId: string;
  sortKey: string;
  formatMode: "strict" | "compat";
  sceneNo: string;
  time: string;
  sceneName: string;
  sceneNames: string[];
  sourceText: string;
  characterNames: string[];
  dialogueSegments: AutoDialogueSegment[];
  beats: AutoSceneBeat[];
  estimatedDurationSec: number;
  shotIndex?: number;
  shotCount?: number;
};

export type AutoScriptParseIssue = {
  line: number;
  message: string;
};

export type AutoScriptParseResult = {
  formatMode: "strict" | "compat";
  scenes: ParsedAutoScene[];
  issues: AutoScriptParseIssue[];
};

export type AutoStoryboardShot = ParsedAutoScene & {
  /** 当前单镜头对应的剧情节拍 ID，旧数据可能缺失。 */
  beatIds?: string[];
  durationSec: number;
  prompt: string;
  subshots: AutoSubshot[];
  imagePrompt: string;
  videoPrompt: string;
};

// 对白由音频和后期字幕处理，正文只保留视频模型必须知道的字幕约束。
export const AUTO_DIALOGUE_SUBTITLE_RULE =
  "画面文字：不生成台词字幕、对白文字或气泡；剧本明确要求的标牌、通知、书本、手机/电脑界面文字可按剧情保留。";

// 清理分镜正文中的重复元数据，避免表格同时展示结构化字段和同样的标题信息。
export function compactStoryboardPrompt(value: string): string {
  const withoutInlineMetadata = value.replace(
    /(?:^|[；;\n])\s*(?:场景时间|出镜人物|人物声音)\s*[：:][^；;\n]*(?:[；;\n]|$)/g,
    "",
  );
  return withoutInlineMetadata
    .split(/\r?\n/)
    .filter((line) => !/^\s*(场景时间|出镜人物|人物声音)\s*[：:]/.test(line.trim()))
    .join("\n")
    .trim();
}

// 去重并清理角色名，确保剧本声明的角色不会重复进入分镜角色栏。
function unique(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

// 仅统一格式差异，不改变场景名称本身，避免把两个地点按包含关系合并。
export function normalizeAutoSceneName(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

function slug(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w\u4e00-\u9fff-]/g, "")
    .slice(0, 80) || "untitled";
}

function chineseNumber(value: string): number | null {
  if (/^\d+$/.test(value)) return Number(value);
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (value === "十") return 10;
  if (/^[一二三四五六七八九]十[一二三四五六七八九]?$/.test(value)) {
    const [ten, one] = value.split("十");
    return digits[ten] * 10 + (one ? digits[one] : 0);
  }
  if (/^十[一二三四五六七八九]$/.test(value)) return 10 + digits[value[1]];
  return null;
}

function normalizeCharacterName(value: string): string {
  return value
    .replace(/[（(][^)）]*[）)]/g, "")
    .replace(/^(画外|VO|OS)\s*/i, "")
    .trim();
}

function sceneNamesFromHeader(value: string): string[] {
  return unique(value
    .split(/[\/／]/)
    .map((part) => part
      .replace(/[（(][^)）]*(交叉|蒙太奇|闪回|回忆)[^)）]*[）)]/g, "")
      .replace(/^\s*(蒙太奇|闪回|回忆|交叉)\s*/g, "")
      .trim())
    .filter(Boolean));
}

function cleanLine(value: string): string {
  return value.replace(/^[-*]\s*/, "").trim();
}

function parseSpeaker(line: string, characterNames: string[]): { name: string; text: string } | null {
  const separator = Math.max(line.lastIndexOf("："), line.lastIndexOf(":"));
  if (separator < 1) return null;
  const text = line.slice(separator + 1).trim().replace(/[“”「」『』]/g, "");
  if (!text || /^(无|无台词|暂无)$/i.test(text)) return null;
  const before = line.slice(0, separator);
  const name = characterNames.find((candidate) => before.includes(candidate));
  return name ? { name, text } : null;
}

// 根据对白字数和动作描述估算剧情节拍时长，避免所有分镜都退回到 15 秒。
function estimateBeatDuration(line: string, dialogue: { name: string; text: string } | null): number {
  const compactLine = line.replace(/\s/g, "");
  if (!dialogue) return Math.max(2, Math.min(6, Math.ceil(compactLine.length / 16)));

  const separator = Math.max(line.lastIndexOf("："), line.lastIndexOf(":"));
  const actionText = separator >= 0
    ? line.slice(0, separator).replace(dialogue.name, "").replace(/把|将|向|对|地|着/g, "")
    : "";
  const speechSeconds = Math.max(2, Math.min(7, Math.ceil(dialogue.text.replace(/\s/g, "").length / 4)));
  const actionSeconds = actionText.replace(/\s/g, "").length > 2 ? 2 : 1;
  return Math.min(9, speechSeconds + actionSeconds);
}

// 解析场景标题中的编号、时间和地点，兼容没有标准标题的旧剧本。
function parseSceneHeader(header: string, fallbackIndex: number): Pick<ParsedAutoScene, "sceneNo" | "time" | "sceneName" | "sceneNames"> {
  const sceneNo = header.match(/(\d+[-－]\d+)/)?.[1] || `1-${fallbackIndex + 1}`;
  const timeMatch = header.match(/(日|夜|黄昏|清晨|傍晚)\s*[\/／]?\s*(内|外)/);
  const time = timeMatch ? `${timeMatch[1]} / ${timeMatch[2]}` : "日 / 内";
  const locationText = header
    .replace(sceneNo, "")
    .replace(/(日|夜|黄昏|清晨|傍晚)\s*[\/／]?\s*(内|外)/, "")
    .trim();
  const sceneNames = sceneNamesFromHeader(locationText);
  return { sceneNo, time, sceneName: sceneNames[0] || "未命名场景", sceneNames: sceneNames.length ? sceneNames : ["未命名场景"] };
}

function buildScene(input: {
  episodeNo: number;
  sceneNo: string;
  time: string;
  sceneNames: string[];
  sourceText: string;
  characterNames: string[];
  bodyLines: Array<{ text: string; line: number }>;
  formatMode: "strict" | "compat";
  sceneIndex: number;
}): ParsedAutoScene {
  const episodeId = `E${String(input.episodeNo).padStart(3, "0")}`;
  const scriptSceneId = `${episodeId}-${input.sceneNo}`;
  const [sceneMajorRaw, sceneMinorRaw] = input.sceneNo.split("-");
  const sceneMajor = Number(sceneMajorRaw);
  const sceneMinor = Number(sceneMinorRaw);
  const sortKey = `${String(input.episodeNo).padStart(4, "0")}:${String(Number.isFinite(sceneMajor) ? sceneMajor : input.sceneIndex).padStart(4, "0")}:${String(Number.isFinite(sceneMinor) ? sceneMinor : input.sceneIndex).padStart(4, "0")}:${String(input.sceneIndex).padStart(4, "0")}`;
  const dialogueSegments: AutoDialogueSegment[] = [];
  const beats: AutoSceneBeat[] = [];
  let cursor = 0;
  for (let index = 0; index < input.bodyLines.length; index += 1) {
    const line = input.bodyLines[index].text;
    const parsed = parseSpeaker(line, input.characterNames);
    const seconds = estimateBeatDuration(line, parsed);
    const dialogue = parsed
      ? { characterName: parsed.name, text: parsed.text, startSec: cursor, endSec: cursor + seconds }
      : undefined;
    if (dialogue) dialogueSegments.push(dialogue);
    beats.push({
      beatId: `${scriptSceneId}-B${String(index + 1).padStart(3, "0")}`,
      sortKey: `${sortKey}:${String(index + 1).padStart(4, "0")}`,
      text: line,
      startSec: cursor,
      endSec: cursor + seconds,
      dialogue,
    });
    cursor += seconds;
  }
  return {
    episodeNo: input.episodeNo,
    episodeId,
    scriptSceneId,
    sortKey,
    formatMode: input.formatMode,
    sceneNo: input.sceneNo,
    time: input.time,
    sceneName: input.sceneNames[0] || "未命名场景",
    sceneNames: input.sceneNames,
    sourceText: input.sourceText || "根据剧本补充分镜内容。",
    characterNames: unique(input.characterNames),
    dialogueSegments,
    beats,
    estimatedDurationSec: Math.max(4, cursor),
  };
}

const EPISODE_HEADER = /^\s*第\s*([\d一二三四五六七八九十两]+)\s*集(?:\s*[（(].*[）)])?\s*$/;
const SCRIPT_SCENE_HEADER = /^\s*(\d+)\s*[-－]\s*(\d+)\s+(日|夜|黄昏|清晨|傍晚)\s*[\/／]?\s*(内|外)\s+(.+)$/;

export function parseAutoScript(script: string, knownCharacterNames: string[] = []): AutoScriptParseResult {
  const lines = script.replace(/\r\n/g, "\n").split("\n");
  const strictCandidate = lines.some((line) => EPISODE_HEADER.test(line)) || lines.some((line) => SCRIPT_SCENE_HEADER.test(line));
  if (!strictCandidate) return parseCompatibleScript(script, knownCharacterNames);

  const issues: AutoScriptParseIssue[] = [];
  const scenes: ParsedAutoScene[] = [];
  const seen = new Set<string>();
  let episodeNo: number | null = null;
  let current: {
    sceneNo: string;
    time: string;
    sceneNames: string[];
    bodyLines: Array<{ text: string; line: number }>;
    declaredCharacters: string[];
    startLine: number;
  } | null = null;

  const flush = () => {
    if (!current || episodeNo === null) return;
    const key = `${episodeNo}:${current.sceneNo}`;
    if (seen.has(key)) issues.push({ line: current.startLine, message: `第 ${episodeNo} 集场次 ${current.sceneNo} 重复` });
    else seen.add(key);
    if (!current.bodyLines.length) issues.push({ line: current.startLine, message: `场次 ${current.sceneNo} 缺少 ▲ 剧情节拍` });
    scenes.push(buildScene({
      episodeNo,
      sceneNo: current.sceneNo,
      time: current.time,
      sceneNames: current.sceneNames,
      sourceText: current.bodyLines.map((item) => item.text).join("\n"),
      characterNames: unique([...current.declaredCharacters, ...knownCharacterNames.filter((name) => current?.bodyLines.some((item) => item.text.includes(name)))]),
      bodyLines: current.bodyLines,
      formatMode: "strict",
      sceneIndex: scenes.length + 1,
    }));
    current = null;
  };

  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const episodeMatch = raw.match(EPISODE_HEADER);
    if (episodeMatch) {
      flush();
      const parsed = chineseNumber(episodeMatch[1]);
      if (!parsed) issues.push({ line: lineNo, message: "无法识别集数" });
      else episodeNo = parsed;
      return;
    }
    const sceneMatch = raw.match(SCRIPT_SCENE_HEADER);
    if (sceneMatch) {
      flush();
      if (episodeNo === null) issues.push({ line: lineNo, message: "场次必须位于“第 N 集”标题之后" });
      const sceneNo = `${sceneMatch[1]}-${sceneMatch[2]}`;
      const sceneNames = sceneNamesFromHeader(sceneMatch[5]);
      if (!sceneNames.length) issues.push({ line: lineNo, message: `场次 ${sceneNo} 缺少地点` });
      current = {
        sceneNo,
        time: `${sceneMatch[3]} / ${sceneMatch[4]}`,
        sceneNames: sceneNames.length ? sceneNames : ["未命名场景"],
        bodyLines: [],
        declaredCharacters: [],
        startLine: lineNo,
      };
      return;
    }
    if (!current) return;
    const cast = raw.match(/^\s*出场人物\s*[:：]\s*(.+)$/);
    if (cast) {
      current.declaredCharacters = unique(cast[1].split(/[、,，]/).map(normalizeCharacterName));
      return;
    }
    const beat = raw.match(/^\s*▲\s*(.+)$/);
    if (beat) current.bodyLines.push({ text: beat[1].trim(), line: lineNo });
  });
  flush();
  if (!scenes.length) issues.push({ line: 1, message: "未解析到有效场次" });
  return { formatMode: "strict", scenes, issues };
}

function parseCompatibleScript(script: string, knownCharacterNames: string[] = [], knownSceneNames: string[] = []): AutoScriptParseResult {
  const blocks = script
    .split(/(?=^###\s)/m)
    .map((block) => block.trim())
    .filter((block) => block.startsWith("### "));
  const source = blocks.length ? blocks : [script.trim()];

  const scenes = source.map((block, index) => {
    const lines = block.split(/\r?\n/).map(cleanLine).filter(Boolean);
    const header = parseSceneHeader(lines.shift()?.replace(/^###\s+/, "") || "", index);
    const castLine = lines.find((line) => /^出场人物\s*[:：]/.test(line));
    const declaredCharacters = castLine
      ? castLine.replace(/^出场人物\s*[:：]/, "").split(/[、,，\s]+/).map(normalizeCharacterName)
      : [];
    const bodyLines = lines.filter((line) => !/^出场人物\s*[:：]/.test(line) && !line.startsWith("#"));
    const sourceText = bodyLines.join("\n").trim() || "根据剧本补充分镜内容。";
    const mentionedCharacters = knownCharacterNames.filter((name) => sourceText.includes(name));
    const characterNames = unique([...declaredCharacters, ...mentionedCharacters]);
    const sceneName = knownSceneNames.find((name) => normalizeAutoSceneName(name) === normalizeAutoSceneName(header.sceneName)) || header.sceneName;
    const episodeNo = Number(header.sceneNo.split("-")[0]) || 1;
    return buildScene({
      episodeNo,
      sceneNo: header.sceneNo,
      time: header.time,
      sceneNames: unique([sceneName, ...header.sceneNames]),
      sourceText,
      characterNames,
      bodyLines: bodyLines.map((text, bodyIndex) => ({ text, line: bodyIndex + 1 })),
      formatMode: "compat",
      sceneIndex: index + 1,
    });
  });
  return { formatMode: "compat", scenes, issues: [] };
}

export function parseAutoScriptScenes(script: string, knownSceneNames: string[] = [], knownCharacterNames: string[] = []): ParsedAutoScene[] {
  const parsed = parseAutoScript(script, knownCharacterNames);
  return parsed.scenes.map((scene) => {
    const mappedNames = scene.sceneNames.map((name) =>
      knownSceneNames.find((known) => normalizeAutoSceneName(known) === normalizeAutoSceneName(name)) || name,
    );
    return { ...scene, sceneNames: unique(mappedNames), sceneName: mappedNames[0] || scene.sceneName };
  });
}

// 场次标题中的地点是分镜绑定的权威来源，不能因实体模型漏提或改名而丢失。
export function extractScriptSceneAssetNames(script: string): string[] {
  return unique(
    parseAutoScriptScenes(script)
      .flatMap((scene) => scene.sceneNames)
      .map((name) => name.trim())
      .filter((name) => name && name !== "未命名场景"),
  );
}

// 将场次中的每个剧情节拍拆成独立分镜，15 秒只作为单镜头接口上限。
export function splitAutoScriptScene(scene: ParsedAutoScene, _maxDurationSec = 15): ParsedAutoScene[] {
  // 每个剧情节拍独立生成一个分镜，不再为了凑满 15 秒合并多个节拍。
  const sourceBeats = scene.beats.length
    ? scene.beats
    : [{
        beatId: `${scene.scriptSceneId}-B001`,
        sortKey: `${scene.sortKey}:0001`,
        text: scene.sourceText,
        startSec: 0,
        endSec: scene.estimatedDurationSec,
      }];

  return sourceBeats.map((beat, index) => {
    const durationSec = Math.max(4, Math.min(15, Math.round(beat.endSec - beat.startSec)));
    const dialogueSegments = beat.dialogue
      ? [{ ...beat.dialogue, startSec: 0, endSec: Math.max(1, beat.dialogue.endSec - beat.dialogue.startSec) }]
      : [];
    return {
      ...scene,
      sourceText: beat.text,
      dialogueSegments,
      beats: [{ ...beat, startSec: 0, endSec: durationSec, dialogue: dialogueSegments[0] }],
      estimatedDurationSec: durationSec,
      shotIndex: index + 1,
      shotCount: sourceBeats.length,
    };
  });
}

export function splitAutoScriptScenes(scenes: ParsedAutoScene[], maxDurationSec = 15): ParsedAutoScene[] {
  return scenes.flatMap((scene) => splitAutoScriptScene(scene, maxDurationSec));
}

// 新分镜规则：一个剧情节拍对应一个独立镜头，提示词不再包含嵌套镜头。
export function buildAutoStoryboardPrompt(
  scene: ParsedAutoScene,
  durationSec?: number,
  visualMode: "live-action" | "anime" = "live-action",
): AutoStoryboardShot {
  const total = Math.max(4, Math.min(15, Math.round(durationSec || scene.estimatedDurationSec || 4)));
  const beat = scene.beats[0];
  const dialogue = scene.dialogueSegments[0];
  const beatText = beat?.text || scene.sourceText || "根据剧本完成当前镜头动作";
  const dialogueSeparator = beat?.dialogue
    ? Math.max(beatText.lastIndexOf("："), beatText.lastIndexOf(":"))
    : -1;
  const beatActionText = dialogueSeparator > 0
    ? beatText
      .slice(0, dialogueSeparator)
      .replace(beat?.dialogue?.characterName || "", "")
      .replace(/[（(](?:画外|VO|OS)[^）)]*[）)]/gi, "")
      .trim()
    : "";
  const visualText = beat?.dialogue && !beatActionText
    ? `${beat.dialogue.characterName}保持当前站位并自然反应`
    : beatActionText || beatText;
  const action = beat?.dialogue
    ? `${beatActionText ? `${beatActionText}；` : ""}${beat.dialogue.characterName}完成对白并做出自然反应`
    : beatText;
  const shotType = dialogue ? "中近景" : "建立镜头";
  const camera = dialogue ? "固定机位，50mm" : "固定机位，35mm";
  const anime = visualMode === "anime"
    ? "二维动画表现，清晰线稿与赛璐璐光影，保持角色比例、发型、服装和动作风格统一。"
    : "电影化写实表现，保持角色外貌、服装、空间关系和光影连续。";
  const dialogueText = dialogue ? `${dialogue.characterName}：${dialogue.text}` : "无";
  const prompt = [
    `【分镜${scene.shotIndex || 1}${scene.shotCount && scene.shotCount > 1 ? `（同场次共${scene.shotCount}镜）` : ""}（0-${total}秒）】`,
    `连续性：本镜头内部保持人物站位、物体位置、朝向、视线和光影稳定。${anime}`,
    AUTO_DIALOGUE_SUBTITLE_RULE,
    `景别运镜：${shotType}，${camera}。`,
    `画面内容：${visualText}。`,
    `动作时序：0-${total}秒，${action}。一个镜头只执行当前剧情节拍，不加入其他镜头或场景切换。`,
    `台词：${dialogueText}。`,
    "音效：环境底噪、衣物摩擦声；根据当前动作补充必要的纸张、脚步或道具声音。",
  ].join("\n");
  const canonicalSubshot: AutoSubshot = {
    index: 1,
    startSec: 0,
    endSec: total,
    shotType,
    camera,
    visual: visualText,
    action,
    dialogue: dialogueText,
    sfx: "环境底噪、衣物摩擦声；根据当前动作补充必要声音。",
  };
  const compactPrompt = compactStoryboardPrompt(prompt);
  const imagePrompt = `${anime}${scene.sceneName}。${scene.characterNames.join("、") || "无指定人物"}。${visualText}`;
  return {
    ...scene,
    beatIds: scene.beats.map((item) => item.beatId),
    durationSec: total,
    prompt: compactPrompt,
    // 新结果只保留一个兼容子镜头，旧项目仍可读取该字段。
    subshots: [canonicalSubshot],
    imagePrompt,
    videoPrompt: `${anime}${compactPrompt}`,
  };
}
