import { NextRequest, NextResponse } from "next/server";
import { languageModelChatJson } from "@/lib/language-model";
import { normalizeLanguageModel } from "@/lib/language-model-types";
import {
  AUTO_DIALOGUE_SUBTITLE_RULE,
  buildAutoStoryboardPrompt,
  compactStoryboardPrompt,
  parseAutoScript,
  parseAutoScriptScenes,
  splitAutoScriptScenes,
  type AutoStoryboardShot,
} from "@/lib/auto-storyboard";
import { STORYBOARD_DIRECTOR_CONTRACT, hasExactBeatIds } from "@/lib/storyboard-director-skill";

type Req = {
  script: string;
  sceneNo?: string;
  sceneNames: string[];
  sceneCatalog?: Array<{ name: string; description?: string }>;
  characterNames: string[];
  stylePrompt?: string;
  // targetDurationSec 是旧客户端字段，现仅作为最大时长兼容读取。
  targetDurationSec?: number;
  maxDurationSec?: number;
  visualMode?: "live-action" | "anime";
  languageModel?: unknown;
};

type ShotOut = Partial<AutoStoryboardShot> & {
  scriptSceneId?: string;
  beatIds?: string[];
  scriptLine?: string;
  cameraNote?: string;
  storyDescription?: string;
  shotType?: string;
  angle?: string;
  movement?: string;
  lens?: string;
  visualDescription?: string;
  actionDescription?: string;
  sfx?: string;
  bgm?: string;
  dialogue?: string;
};

type Resp = { shots: ShotOut[] };

const MIN_SHOT_DURATION = 4;
const MAX_SHOT_DURATION = 15;
const STORYBOARD_BATCH_SIZE = 4;

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function clampDuration(value: unknown): number {
  const duration = Number(value);
  return Number.isFinite(duration)
    ? Math.max(MIN_SHOT_DURATION, Math.min(MAX_SHOT_DURATION, Math.round(duration)))
    : MAX_SHOT_DURATION;
}

// 时长是每条分镜的剧情估算值，15 秒只作为模型和接口允许的上限。
function normalizeShotDuration(value: unknown, fallback: number): number {
  const duration = Number(value);
  return Number.isFinite(duration)
    ? Math.max(MIN_SHOT_DURATION, Math.min(MAX_SHOT_DURATION, Math.round(duration)))
    : Math.max(MIN_SHOT_DURATION, Math.min(MAX_SHOT_DURATION, Math.round(fallback)));
}

function parseTimeRange(value: unknown, fallbackStart: number, fallbackEnd: number): [number, number] {
  if (typeof value !== "string") return [fallbackStart, fallbackEnd];
  const match = value.match(/(\d+(?:\.\d+)?)\s*[-至~]\s*(\d+(?:\.\d+)?)/);
  return match ? [Number(match[1]), Number(match[2])] : [fallbackStart, fallbackEnd];
}

// 兼容模型使用 time 字符串或 startSec/endSec 数字字段的两种时间格式。
function parseSourceTime(source: Record<string, unknown>, index: number, span = 5): [number, number] {
  const startSec = Number(source.startSec);
  const endSec = Number(source.endSec);
  if (Number.isFinite(startSec) && Number.isFinite(endSec)) return [startSec, endSec];
  return parseTimeRange(source.time, index * span, index * span + span);
}

function normalizeSubshots(
  value: unknown,
  fallback: AutoStoryboardShot["subshots"],
  durationSec: number,
): AutoStoryboardShot["subshots"] {
  if (!Array.isArray(value)) return fallback;
  const result = value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const [rawStart, rawEnd] = parseSourceTime(source, index);
    const startSec = Math.max(0, Math.min(durationSec, rawStart));
    const endSec = Math.max(startSec, Math.min(durationSec, rawEnd));
    const visual = String(source.visual || source.description || source.visualDescription || "").trim();
    const camera = String(source.camera || source.cameraNote || "").trim();
    if (!visual || !camera || endSec <= startSec) return [];
    return [{
      index: Number(source.index || source.subshotNo) || index + 1,
      startSec,
      endSec,
      shotType: String(source.shotType || source.type || "连续镜头"),
      camera,
      visual,
      action: String(source.action || source.actionDescription || "动作自然衔接"),
      dialogue: String(source.dialogue || "无"),
      sfx: String(source.sfx || "环境音效"),
    }];
  });
  if (!result.length || result[0].startSec > 0.5) return fallback;
  const lastEnd = result[result.length - 1].endSec;
  return lastEnd >= durationSec - 0.5 ? result : fallback;
}

// 将结构化台词按子镜头开始时间唯一分配，避免模型把同一句台词复制到多个镜头。
function attachCanonicalDialogue(
  subshots: AutoStoryboardShot["subshots"],
  dialogueSegments: AutoStoryboardShot["dialogueSegments"],
): AutoStoryboardShot["subshots"] {
  return subshots.map((subshot, index) => {
    const assigned = dialogueSegments.filter((segment) =>
      segment.startSec >= subshot.startSec
      && (segment.startSec < subshot.endSec
        || (index === subshots.length - 1 && segment.startSec <= subshot.endSec)),
    );
    return {
      ...subshot,
      dialogue: assigned.length
        ? assigned.map((segment) => `${segment.characterName}：${segment.text}`).join("；")
        : "无",
    };
  });
}

// 当模型重新估算整条分镜时，同步缩放台词时间，保证配音时间线仍与视频时长一致。
function scaleDialogueSegments(
  segments: AutoStoryboardShot["dialogueSegments"],
  sourceDuration: number,
  targetDuration: number,
): AutoStoryboardShot["dialogueSegments"] {
  if (!segments.length || sourceDuration <= 0 || sourceDuration === targetDuration) return segments;
  const scale = targetDuration / sourceDuration;
  return segments.map((segment) => ({
    ...segment,
    startSec: Math.max(0, Math.min(targetDuration, Math.round(segment.startSec * scale * 10) / 10)),
    endSec: Math.max(0, Math.min(targetDuration, Math.round(segment.endSec * scale * 10) / 10)),
  }));
}

// 统计正文中完整台词行的出现次数，防止同一句台词被模型复制到多个子镜头。
function normalizeDialogueText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s“”「」『』"'，。！？；：、（）()【】《》〈〉…,.!?;:]/g, "")
    .trim();
}

// 第四层节奏保护：限制连续对白中的装饰性运镜，避免模型为每句台词机械切镜。
function hasReasonableShotRhythm(
  subshots: AutoStoryboardShot["subshots"],
  fallback: AutoStoryboardShot,
): boolean {
  if (subshots.length <= 1) return true;
  if (fallback.dialogueSegments.length <= 2 && subshots.length > 2) return false;
  if (subshots.length > 4) return false;
  const cameraMotionPattern = /推镜|拉远|横移|摇镜|环绕|跟拍|升降|变焦|旋转|推进|拉近/;
  const motionCount = subshots.filter((subshot) => cameraMotionPattern.test(subshot.camera)).length;
  return motionCount <= Math.max(1, Math.ceil(subshots.length / 2));
}

function hasSingleShotStructure(
  prompt: string,
  subshots: AutoStoryboardShot["subshots"],
  fallback: AutoStoryboardShot,
): boolean {
  if (subshots.length > 1 || fallback.beats.length !== 1) return false;
  // 防止模型在单个提示词中重新嵌套多个镜头。
  const shotHeaders = prompt.match(/(?:镜头|分镜)\s*[0-9一二三四五六七八九十]+/g) || [];
  const timeRanges = prompt.match(/\d+(?:\.\d+)?\s*[-至]\s*\d+(?:\.\d+)?\s*秒/g) || [];
  // 标题和动作时序可能重复同一个范围，只拒绝不同的时间段。
  return new Set(shotHeaders).size <= 1
    && new Set(timeRanges.map((value) => value.replace(/\s/g, ""))).size <= 1;
}

// 第一层质量保护：检查分镜正文是否具备视频模型需要的完整结构，而不是只判断非空。
function validatePromptQuality(
  prompt: string,
  fallback: AutoStoryboardShot,
  subshots?: AutoStoryboardShot["subshots"],
  characterNames: string[] = [],
  dialogueSegments: AutoStoryboardShot["dialogueSegments"] = [],
): boolean {
  const compact = prompt.replace(/\s/g, "");
  const minimumLength = Math.max(60, Math.min(180, Math.floor(fallback.prompt.replace(/\s/g, "").length * 0.2)));
  // 结构化字段和 prompt 都是模型的合法输出位置，统一作为质量校验输入，避免重复要求模型复制台词。
  const structuredText = (subshots || []).flatMap((subshot) => [
    subshot.camera,
    subshot.visual,
    subshot.action,
    subshot.dialogue,
    subshot.sfx,
    `${subshot.startSec}-${subshot.endSec}秒`,
  ]).join(" ");
  const dialogueText = dialogueSegments.map((segment) => segment.text).join(" ");
  const validationText = `${prompt} ${structuredText} ${dialogueText}`;
  const normalizedValidationText = normalizeDialogueText(validationText);
  const hasTiming = /\d+(?:\.\d+)?\s*[-至~]\s*\d+(?:\.\d+)?\s*秒/.test(prompt)
    || (subshots || []).length > 0;
  const hasCamera = /景别|运镜|镜头|机位|固定机位|近景|中景|远景|特写/.test(validationText);
  const hasVisual = /画面内容|画面|场景|人物|环境|光线/.test(validationText);
  const hasAction = /动作时序|时序|动作|移动|转身|看向|走向|拿起|放下|说/.test(validationText);
  const hasDialogue = !fallback.dialogueSegments.length
    || /台词|对白|说[:：]/.test(validationText)
    || dialogueSegments.length > 0
    || (subshots || []).some((subshot) => subshot.dialogue && subshot.dialogue !== "无");
  const hasSfx = /音效|声音|环境音|静音|无声/.test(validationText)
    || (subshots || []).some((subshot) => Boolean(subshot.sfx));
  const hasDeclaredCharacter = !fallback.characterNames.length
    || fallback.characterNames.some((name) => validationText.includes(name))
    || characterNames.some((name) => fallback.characterNames.includes(name));
  const hasDialogueText = fallback.dialogueSegments.every((segment) => {
    const normalizedSegment = normalizeDialogueText(segment.text);
    return !normalizedSegment || normalizedValidationText.includes(normalizedSegment);
  });
  return compact.length >= minimumLength
    && hasTiming
    && hasCamera
    && hasVisual
    && hasAction
    && hasDialogue
    && hasSfx
    && hasDeclaredCharacter
    && hasDialogueText
    && (!subshots || (hasReasonableShotRhythm(subshots, fallback) && hasSingleShotStructure(prompt, subshots, fallback)));
}

function normalizeGeneratedShot(
  value: ShotOut,
  fallback: AutoStoryboardShot,
  visualMode: "live-action" | "anime",
): AutoStoryboardShot {
  const generatedDuration = normalizeShotDuration(value.durationSec, fallback.durationSec);
  const canonicalDialogueSegments = scaleDialogueSegments(
    fallback.dialogueSegments,
    fallback.durationSec,
    generatedDuration,
  );
  const scene = {
    ...fallback,
    ...value,
    // 剧本解析层生成的定位字段不可被模型改写，避免异步批次回写错位。
    episodeNo: fallback.episodeNo,
    episodeId: fallback.episodeId,
    scriptSceneId: fallback.scriptSceneId,
    sortKey: fallback.sortKey,
    formatMode: fallback.formatMode,
    sceneNo: fallback.sceneNo,
    sceneName: fallback.sceneName,
    sceneNames: fallback.sceneNames,
    time: fallback.time,
    sourceText: fallback.sourceText,
    beats: fallback.beats,
    beatIds: fallback.beats.map((beat) => beat.beatId),
    // 角色归属由解析层冻结，模型不得增删或替换。
    characterNames: fallback.characterNames,
    // 台词以剧本解析结果为唯一来源，避免模型改写、补写或重复对白影响后续配音。
    dialogueSegments: canonicalDialogueSegments,
  };
  const generatedPrompt = typeof value.prompt === "string"
    ? compactStoryboardPrompt(value.prompt)
    : "";
  const generatedSubshots = normalizeSubshots(value.subshots, [], generatedDuration);
  const normalized = generatedPrompt && validatePromptQuality(
    generatedPrompt,
    fallback,
    generatedSubshots,
    Array.isArray(value.characterNames) ? value.characterNames : [],
    canonicalDialogueSegments,
  )
    ? { ...scene, prompt: generatedPrompt, durationSec: generatedDuration }
    : buildAutoStoryboardPrompt(scene, fallback.durationSec, visualMode);
  const normalizedSubshots = normalized.prompt === generatedPrompt
    ? attachCanonicalDialogue(
      generatedSubshots.length ? generatedSubshots : normalized.subshots,
      canonicalDialogueSegments,
    )
    : normalized.subshots;
  return {
    ...normalized,
    subshots: normalizedSubshots,
    imagePrompt: typeof value.imagePrompt === "string" && value.imagePrompt ? value.imagePrompt : normalized.imagePrompt,
    videoPrompt: typeof value.videoPrompt === "string" && value.videoPrompt ? value.videoPrompt : normalized.videoPrompt,
  };
}

function isUsableGeneratedShot(value: ShotOut | undefined, fallback: AutoStoryboardShot): boolean {
  if (!value || typeof value !== "object") return false;
  if (value.scriptSceneId !== fallback.scriptSceneId) return false;
  if (value.sceneNo !== fallback.sceneNo || Number(value.shotIndex || 0) !== Number(fallback.shotIndex || 0)) return false;
  if (!hasExactBeatIds(value.beatIds, fallback.beats.map((beat) => beat.beatId))) return false;
  if (!Array.isArray(value.beatIds) || value.beatIds.length !== 1) return false;
  const generatedCharacterNames = Array.isArray(value.characterNames)
    ? value.characterNames.map((name) => name.trim())
    : [];
  if (
    generatedCharacterNames.length !== fallback.characterNames.length
    || generatedCharacterNames.some((name, index) => name !== fallback.characterNames[index])
  ) return false;
  const prompt = typeof value.prompt === "string" ? compactStoryboardPrompt(value.prompt) : "";
  const duration = normalizeShotDuration(value.durationSec, fallback.durationSec);
  const subshots = normalizeSubshots(value.subshots, [], duration);
  return Boolean(prompt || subshots.length)
    && validatePromptQuality(
      prompt || fallback.prompt,
      fallback,
      subshots,
      Array.isArray(value.characterNames) ? value.characterNames : [],
      Array.isArray(value.dialogueSegments) ? value.dialogueSegments : fallback.dialogueSegments,
    );
}

function buildStoryboardMessages(
  scenes: AutoStoryboardShot[],
  sceneCatalog: Array<{ name: string; description?: string }>,
  characterNames: string[],
  stylePrompt: string,
  visualMode: "live-action" | "anime",
  retry = false,
) {
  const sceneNames = uniqueStrings(scenes.map((scene) => scene.sceneName));
  // 将切镜与运镜分开约束，避免模型把每句对白都写成新的运动镜头。
  const systemPrompt = `你是专业短剧分镜导演。严格输出 JSON：{ shots: [{ scriptSceneId, sceneNo, shotIndex, beatIds, durationSec, prompt, subshots, dialogueSegments, imagePrompt, videoPrompt }] }。
 每个 shots 对应一个剧情节拍和一个连续分镜。durationSec 必须根据该节拍实际承载的对白、动作、停顿和反应估算，不得默认填写 11 秒，也不得默认填写 15 秒；${MIN_SHOT_DURATION}-${MAX_SHOT_DURATION} 秒仅表示当前视频接口的可用范围，15 秒是单镜头上限。不得为了凑满 15 秒合并多个节拍；闪回、梦境、蒙太奇和空间切换必须拆成独立分镜。
 镜头节奏：一个分镜只描述一个连续镜头和一个主要动作；先用稳定摄影方案承载当前节拍，需要明确叙事作用时才使用一次切镜或运镜。固定机位、过肩、正反打和轻微跟焦都可以成立；没有明确叙事作用时不要推、拉、摇、移、环绕或跟拍，禁止在同一 prompt 中堆叠多个镜头或多个独立时间段。
prompt 只输出简洁的分镜正文，不重复场景时间、出镜人物、人物声音等结构化字段，也不要写“@音频”或分镜教程。简洁只代表去除冗余元数据，不能删减动作、画面、对白和声音细节。正文必须包含连续性、镜头时间段、景别运镜、画面内容、动作时序、台词和音效；画面内容要写清人物空间关系、手部动作、道具位置、镜头焦点和重要表情；动作时序按秒或小时间段展开，但不要为了凑时长重复“承接上一镜头”或泛化动作。characterNames 必须包含剧本声明的全部出场人物，即使没有台词。dialogueSegments 必须逐条绑定说话角色、原台词和时间，供后续按角色复用音色。${STORYBOARD_DIRECTOR_CONTRACT}\n${visualMode === "anime" ? "当前为动漫模式：使用二维线稿、赛璐璐光影、稳定角色比例、表情变化、眨眼、口型、发丝和衣物有限动画；禁止真人皮肤和摄影写实描述。" : "当前为通用电影视频模式：保持角色、服装、空间和光影连续。"}${stylePrompt ? `\n全局风格：${stylePrompt}` : ""}${retry ? "\n这是一次质量重试：不得用概括性短句代替动作时序，必须逐项写出可执行的镜头细节，同时优先保持对白节奏自然。" : ""}`;
  const userPrompt = `待生成场次：\n${scenes.map((scene) => `- scriptSceneId=${scene.scriptSceneId}，场次${scene.sceneNo} 第${scene.shotIndex || 1}镜，beatIds=[${scene.beats.map((beat) => beat.beatId).join(",")}](必须原样返回)\n  地点资产：${scene.sceneNames.join("、")}\n  本地边界预估${scene.durationSec}秒：${scene.sourceText}\n  剧本角色：${scene.characterNames.join("、") || "无"}\n  原始台词：${scene.dialogueSegments.map((item) => `${item.characterName}：${item.text}`).join("；") || "无"}`).join("\n")}\n\n可用角色：${characterNames.join("、") || "无"}\n场景详情：\n${sceneCatalog.filter((item) => sceneNames.includes(item.name)).map((item) => `- ${item.name}：${item.description || "无描述"}`).join("\n") || "无"}\n单行最大时长：${MAX_SHOT_DURATION}秒（上限，不是目标时长）`;
  const singleShotRules = "\n每个剧情节拍必须生成一个独立分镜；每个 shots 只能包含一个 beatId、一个连续镜头和一个主要动作；禁止在 prompt 中写入多个镜头编号、多个时间段或场景切换；15 秒只是单镜头上限，不得为了凑时长合并节拍。";
  const guardedSystemPrompt = [
    singleShotRules,
    systemPrompt,
    "每句完整台词只能在当前分镜的“台词”字段中出现一次，不得拆成多个子镜头或重复整句台词。",
    AUTO_DIALOGUE_SUBTITLE_RULE,
  ].join("\n");
  return [
    { role: "system" as const, content: guardedSystemPrompt },
    { role: "user" as const, content: userPrompt },
  ];
}

function matchGeneratedShot(generated: ShotOut[], fallback: AutoStoryboardShot): ShotOut | undefined {
  const expectedBeatIds = fallback.beats.map((beat) => beat.beatId);
  return generated.find((shot) =>
    shot?.scriptSceneId === fallback.scriptSceneId
    && shot?.sceneNo === fallback.sceneNo
    && Number(shot.shotIndex || 0) === Number(fallback.shotIndex || 0)
    && hasExactBeatIds(shot?.beatIds, expectedBeatIds),
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Req;
    const script = (body.script || "").trim();
    if (!script) return NextResponse.json({ error: "剧本不能为空" }, { status: 400 });

    const sceneNames = Array.isArray(body.sceneNames) ? body.sceneNames : [];
    const sceneCatalog = Array.isArray(body.sceneCatalog) ? body.sceneCatalog : [];
    const characterNames = Array.isArray(body.characterNames) ? body.characterNames : [];
    const stylePrompt = (body.stylePrompt || "").trim();
    const languageModel = normalizeLanguageModel(body.languageModel);
    const parsedScript = parseAutoScript(script, characterNames);
    if (parsedScript.formatMode === "strict" && parsedScript.issues.length) {
      return NextResponse.json({ error: "剧本格式校验失败", issues: parsedScript.issues }, { status: 400 });
    }
    // 兼容旧字段，但语义统一为单行最大时长，不把它当作固定目标时长。
    const maxDurationSec = clampDuration(body.maxDurationSec ?? body.targetDurationSec);
    const visualMode = body.visualMode === "anime" ? "anime" : "live-action";
    const allParsedScenes = parseAutoScriptScenes(script, sceneNames, characterNames);
    const requestedSceneNo = typeof body.sceneNo === "string" ? body.sceneNo.trim() : "";
    const selectedParsedScenes = requestedSceneNo
      ? allParsedScenes.filter((scene) => scene.sceneNo === requestedSceneNo)
      : allParsedScenes;
    if (requestedSceneNo && !selectedParsedScenes.length) {
      return NextResponse.json({ error: "指定场次不存在", sceneNo: requestedSceneNo }, { status: 400 });
    }
    const parsedScenes = splitAutoScriptScenes(
      selectedParsedScenes,
      maxDurationSec,
    );
    const fallbackShots = parsedScenes.map((scene) =>
      buildAutoStoryboardPrompt(scene, scene.estimatedDurationSec, visualMode),
    );

    // 第二层质量保护：按场次分批请求，避免长剧本后半段受到整篇上下文和输出长度影响。
    const normalizedShots = new Map<string, AutoStoryboardShot>();
    const batches: AutoStoryboardShot[][] = [];
    for (let start = 0; start < fallbackShots.length; start += STORYBOARD_BATCH_SIZE) {
      batches.push(fallbackShots.slice(start, start + STORYBOARD_BATCH_SIZE));
    }

    // 同一集的批次互不依赖，并行请求可以显著缩短长剧本的总等待时间。
    const batchResults = await Promise.all(
      batches.map((batch, batchIndex) => languageModelChatJson<Resp>(
        languageModel,
        buildStoryboardMessages(batch, sceneCatalog, characterNames, stylePrompt, visualMode),
        { shots: batch },
        { operation: `分镜生成（第 ${batchIndex + 1} 批）`, signal: req.signal },
      )),
    );
    const usedModel = batchResults.some((result) => result.usedModel);

    for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
      const batch = batches[batchIndex];
      const result = batchResults[batchIndex];
      const generated = Array.isArray(result.data.shots) ? result.data.shots : [];

      for (let shotIndex = 0; shotIndex < batch.length; shotIndex += 1) {
        const fallbackShot = batch[shotIndex];
        const matched = matchGeneratedShot(generated, fallbackShot);
        // 单个镜头不完整时直接使用本地结构化结果，避免逐镜头重试拖慢整个任务。
        normalizedShots.set(
          `${fallbackShot.sceneNo}:${fallbackShot.shotIndex || 1}`,
          matched && isUsableGeneratedShot(matched, fallbackShot)
            ? normalizeGeneratedShot(matched, fallbackShot, visualMode)
            : fallbackShot,
        );
      }
    }

    const shots = fallbackShots.map((fallbackShot) =>
      normalizedShots.get(`${fallbackShot.sceneNo}:${fallbackShot.shotIndex || 1}`) || fallbackShot,
    );
    return NextResponse.json({ shots, provider: usedModel ? languageModel : "fallback", languageModel });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "分镜生成失败" }, { status: 500 });
  }
}
