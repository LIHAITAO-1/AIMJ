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
  text: string;
  startSec: number;
  endSec: number;
  dialogue?: AutoDialogueSegment;
};

export type ParsedAutoScene = {
  sceneNo: string;
  time: string;
  sceneName: string;
  sourceText: string;
  characterNames: string[];
  dialogueSegments: AutoDialogueSegment[];
  beats: AutoSceneBeat[];
  estimatedDurationSec: number;
  shotIndex?: number;
  shotCount?: number;
};

export type AutoStoryboardShot = ParsedAutoScene & {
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
function parseSceneHeader(header: string, fallbackIndex: number): Omit<ParsedAutoScene, "sourceText" | "characterNames" | "dialogueSegments" | "beats" | "estimatedDurationSec" | "shotIndex" | "shotCount"> {
  const sceneNo = header.match(/(\d+[-－]\d+)/)?.[1] || `1-${fallbackIndex + 1}`;
  const time = header.match(/(日|夜|黄昏|清晨|傍晚)\s*\/\s*(内|外)/)?.[0]?.replace(/\s+/g, " ") || "日 / 内";
  const sceneName = header
    .replace(sceneNo, "")
    .replace(/(日|夜|黄昏|清晨|傍晚)\s*\/\s*(内|外)/, "")
    .trim() || "未命名场景";
  return { sceneNo, time, sceneName };
}

export function parseAutoScriptScenes(script: string, knownSceneNames: string[] = [], knownCharacterNames: string[] = []): ParsedAutoScene[] {
  const blocks = script
    .split(/(?=^###\s)/m)
    .map((block) => block.trim())
    .filter((block) => block.startsWith("### "));
  const source = blocks.length ? blocks : [script.trim()];

  return source.map((block, index) => {
    const lines = block.split(/\r?\n/).map(cleanLine).filter(Boolean);
    const header = parseSceneHeader(lines.shift()?.replace(/^###\s+/, "") || "", index);
    const castLine = lines.find((line) => /^出场人物\s*[:：]/.test(line));
    const declaredCharacters = castLine
      ? castLine.replace(/^出场人物\s*[:：]/, "").split(/[、,，\s]+/)
      : [];
    const bodyLines = lines.filter((line) => !/^出场人物\s*[:：]/.test(line) && !line.startsWith("#"));
    const sourceText = bodyLines.join("\n").trim() || "根据剧本补充分镜内容。";
    const mentionedCharacters = knownCharacterNames.filter((name) => sourceText.includes(name));
    const characterNames = unique([...declaredCharacters, ...mentionedCharacters]);
    const dialogueSegments: AutoDialogueSegment[] = [];
    const beats: AutoSceneBeat[] = [];
    let cursor = 0;
    for (const line of bodyLines) {
      const parsed = parseSpeaker(line, characterNames.length ? characterNames : knownCharacterNames);
      const seconds = estimateBeatDuration(line, parsed);
      const dialogue = parsed
        ? { characterName: parsed.name, text: parsed.text, startSec: cursor, endSec: cursor + seconds }
        : undefined;
      if (dialogue) dialogueSegments.push(dialogue);
      beats.push({ text: line, startSec: cursor, endSec: cursor + seconds, dialogue });
      cursor += seconds;
    }
    const sceneName = knownSceneNames.find((name) => name === header.sceneName || header.sceneName.includes(name)) || header.sceneName;
    return {
      ...header,
      sceneName,
      sourceText,
      characterNames,
      dialogueSegments,
      beats,
      estimatedDurationSec: Math.max(4, cursor),
    };
  });
}

// 将同一场次的连续剧情节拍打包到 15 秒以内，超出后保留同一场次并递增镜头序号。
export function splitAutoScriptScene(scene: ParsedAutoScene, maxDurationSec = 15): ParsedAutoScene[] {
  const limit = Math.max(4, Math.min(15, Math.round(maxDurationSec || 15)));
  const sourceBeats = scene.beats.length
    ? scene.beats
    : [{ text: scene.sourceText, startSec: 0, endSec: scene.estimatedDurationSec }];
  const groups: AutoSceneBeat[][] = [];
  let current: AutoSceneBeat[] = [];
  let currentDuration = 0;

  for (const beat of sourceBeats) {
    const beatDuration = Math.max(1, beat.endSec - beat.startSec);
    if (current.length && currentDuration + beatDuration > limit) {
      groups.push(current);
      current = [];
      currentDuration = 0;
    }
    current.push(beat);
    currentDuration += beatDuration;
  }
  if (current.length) groups.push(current);

  return groups.map((group, index) => {
    const startSec = group[0]?.startSec || 0;
    const endSec = group[group.length - 1]?.endSec || startSec + 4;
    const durationSec = Math.max(4, Math.round(endSec - startSec));
    const dialogueSegments = group.flatMap((beat) =>
      beat.dialogue
        ? [{ ...beat.dialogue, startSec: beat.dialogue.startSec - startSec, endSec: beat.dialogue.endSec - startSec }]
        : [],
    );
    return {
      ...scene,
      sourceText: group.map((beat) => beat.text).join("\n"),
      dialogueSegments,
      beats: group.map((beat) => ({
        ...beat,
        startSec: beat.startSec - startSec,
        endSec: beat.endSec - startSec,
        dialogue: beat.dialogue
          ? { ...beat.dialogue, startSec: beat.dialogue.startSec - startSec, endSec: beat.dialogue.endSec - startSec }
          : undefined,
      })),
      estimatedDurationSec: durationSec,
      shotIndex: index + 1,
      shotCount: groups.length,
    };
  });
}

export function splitAutoScriptScenes(scenes: ParsedAutoScene[], maxDurationSec = 15): ParsedAutoScene[] {
  return scenes.flatMap((scene) => splitAutoScriptScene(scene, maxDurationSec));
}

// 将一个场景均匀分配到连续子镜头中，并使用该场景的实际时长。
function timeline(total: number, count: number): Array<{ start: number; end: number }> {
  const safeCount = Math.max(1, count);
  return Array.from({ length: safeCount }, (_, index) => ({
    start: Math.round((index * total) / safeCount),
    end: Math.round(((index + 1) * total) / safeCount),
  }));
}

export function buildAutoStoryboardPrompt(scene: ParsedAutoScene, durationSec?: number, visualMode: "live-action" | "anime" = "live-action"): AutoStoryboardShot {
  const total = Math.max(4, Math.min(15, Math.round(durationSec || scene.estimatedDurationSec || 4)));
  const dialogueCount = scene.dialogueSegments.length;
  const hasNonDialogueBeat = scene.beats.some((beat) => !beat.dialogue);
  const hasSpeakerChange = new Set(scene.dialogueSegments.map((item) => item.characterName)).size > 1;
  // 连续对白保持稳定节奏，多人轮流说话时允许一次必要的对应人物切镜。
  const count = dialogueCount
    ? dialogueCount <= 2
      ? hasSpeakerChange || (hasNonDialogueBeat && scene.beats.length >= 3) ? 2 : 1
      : Math.min(3, Math.max(2, Math.ceil(dialogueCount / 2)))
    : scene.beats.length > 1 ? 2 : 1;
  const slots = timeline(total, count);
  const cast = scene.characterNames.length ? scene.characterNames : ["无"].filter(Boolean);
  const anime = visualMode === "anime"
    ? "二维动漫表现，清晰线稿与赛璐璐光影，角色比例和服装设定稳定，强调眼神、眨眼、口型、发丝和衣物的有限动画，不使用真人皮肤或摄影质感。"
    : "电影化写实表现，保持角色形象、服装、空间和光影连续。";
  // 逐段生成镜头、动作、台词和音效；镜头数量由剧情转折决定，不按台词机械切分。
  const subshots: AutoSubshot[] = slots.map((slot, index) => {
    // 台词只按开始时间归属一个子镜头，避免一句跨越切点时被重复写入后续镜头。
    const dialogues = scene.dialogueSegments.filter((item) =>
      item.startSec >= slot.start
      && (item.startSec < slot.end || (index === slots.length - 1 && item.startSec <= slot.end)),
    );
    const slotBeats = scene.beats.filter((beat) =>
      beat.startSec >= slot.start
      && (beat.startSec < slot.end || (index === slots.length - 1 && beat.startSec <= slot.end)),
    );
    const actionTexts = slotBeats
      .map((beat) => {
        if (!beat.dialogue) return beat.text;
        const separator = Math.max(beat.text.lastIndexOf("："), beat.text.lastIndexOf(":"));
        return separator > 0 ? beat.text.slice(0, separator).trim() : "";
      })
      .filter(Boolean);
    const isDialogueShot = dialogues.length > 0;
    const shotTypes = count === 1
      ? [isDialogueShot ? "双人中近景" : "建立镜头"]
      : ["建立镜头", isDialogueShot ? "过肩切镜" : "中景衔接", "反应近景"];
    const cameras = count === 1
      ? [isDialogueShot ? "固定机位，50mm" : "固定机位，35mm"]
      : ["固定机位，35mm", "固定机位，50mm", "必要时轻微推镜，50mm"];
    return {
      index: index + 1,
      startSec: slot.start,
      endSec: slot.end,
      shotType: shotTypes[Math.min(index, shotTypes.length - 1)],
      camera: cameras[Math.min(index, cameras.length - 1)],
      visual: index === 0
        ? `建立当前画面的空间关系、站位与光线${actionTexts.length ? `；${actionTexts.join("；")}` : ""}。`
        : `承接上一镜头的动作方向、视线和光影${actionTexts.length ? `；${actionTexts.join("；")}` : ""}。`,
      action: slotBeats.length
        ? slotBeats.map((beat) => beat.dialogue
          ? `${beat.dialogue.characterName}保持当前站位完成对白反应`
          : beat.text).join("；")
        : "保持上一动作和视线连续，静默角色留在画面中作出自然反应。",
      dialogue: dialogues.length
        ? dialogues.map((item) => `${item.characterName}：${item.text}`).join("；")
        : "无",
      sfx: "环境底噪、衣物摩擦声；根据动作补充纸张或脚步声。",
    };
  });
  const promptLines = [
    `【分镜${scene.shotIndex || 1}${scene.shotCount && scene.shotCount > 1 ? `（同场次共${scene.shotCount}镜）` : ""}（0-${total}秒）】`,
    `连续性：人物站位、物体位置、朝向、光影、视线和动作方向保持连续。${anime}`,
    AUTO_DIALOGUE_SUBTITLE_RULE,
    "",
    ...subshots.map((shot) => [
      `镜头${shot.index}（${shot.startSec}-${shot.endSec}秒）`,
      `景别运镜：${shot.shotType}，${shot.camera}。`,
      `画面内容：${shot.visual}`,
      `动作时序：${shot.action}`,
      `台词：${shot.dialogue}`,
      `音效：${shot.sfx}`,
    ].join("\n")),
  ];
  const prompt = promptLines.join("\n");
  return {
    ...scene,
    durationSec: total,
    prompt: compactStoryboardPrompt(prompt),
    subshots,
    imagePrompt: `${anime}${scene.sceneName}，${cast.join("、")}，${scene.sourceText}`,
    videoPrompt: `${anime}${compactStoryboardPrompt(prompt)}`,
  };
}
