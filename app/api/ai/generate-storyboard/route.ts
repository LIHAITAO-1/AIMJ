import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJsonDetailed } from "@/lib/deepseek";
import {
  AUTO_DIALOGUE_SUBTITLE_RULE,
  buildAutoStoryboardPrompt,
  compactStoryboardPrompt,
  parseAutoScriptScenes,
  splitAutoScriptScenes,
  type AutoStoryboardShot,
} from "@/lib/auto-storyboard";

type Req = {
  script: string;
  sceneNames: string[];
  sceneCatalog?: Array<{ name: string; description?: string }>;
  characterNames: string[];
  stylePrompt?: string;
  // targetDurationSec 是旧客户端字段，现仅作为最大时长兼容读取。
  targetDurationSec?: number;
  maxDurationSec?: number;
  visualMode?: "live-action" | "anime";
};

type ShotOut = Partial<AutoStoryboardShot> & {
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
function hasNoDuplicateDialogueLines(prompt: string, fallback: AutoStoryboardShot): boolean {
  const dialogueLines = Array.from(prompt.matchAll(/^\s*台词\s*[：:]\s*(.+?)\s*$/gm), (match) => match[1]);
  return fallback.dialogueSegments.every((segment) => {
    const expectedCount = fallback.dialogueSegments.filter((item) => item.text === segment.text).length;
    const actualCount = dialogueLines.filter((line) => line.includes(segment.text)).length;
    return actualCount <= expectedCount;
  });
}

// 对白顺序保护：正文中的每句台词必须遵循剧本顺序，避免模型只保留台词却打乱对话关系。
function hasDialogueInScriptOrder(prompt: string, fallback: AutoStoryboardShot): boolean {
  let cursor = -1;
  return fallback.dialogueSegments.every((segment) => {
    const position = prompt.indexOf(segment.text, cursor + 1);
    if (position < 0) return false;
    cursor = position;
    return true;
  });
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

// 第一层质量保护：检查分镜正文是否具备视频模型需要的完整结构，而不是只判断非空。
function validatePromptQuality(
  prompt: string,
  fallback: AutoStoryboardShot,
  subshots?: AutoStoryboardShot["subshots"],
): boolean {
  const compact = prompt.replace(/\s/g, "");
  const minimumLength = Math.max(100, Math.min(220, Math.floor(fallback.prompt.replace(/\s/g, "").length * 0.3)));
  const hasTiming = /\d+(?:\.\d+)?\s*[-至~]\s*\d+(?:\.\d+)?\s*秒/.test(prompt);
  const hasCamera = /景别|运镜/.test(prompt);
  const hasVisual = /画面内容|画面/.test(prompt);
  const hasAction = /动作时序|时序|第\s*\d+(?:\.\d+)?\s*[-至~]/.test(prompt);
  const hasDialogue = /台词\s*[：:]/.test(prompt);
  const hasSfx = /音效\s*[：:]/.test(prompt);
  const hasDeclaredCharacter = !fallback.characterNames.length
    || fallback.characterNames.some((name) => prompt.includes(name));
  const hasDialogueText = fallback.dialogueSegments.every((segment) =>
    prompt.includes(segment.text),
  );
  const hasNoDuplicateDialogue = hasNoDuplicateDialogueLines(prompt, fallback);
  const hasOrderedDialogue = hasDialogueInScriptOrder(prompt, fallback);
  return compact.length >= minimumLength
    && hasTiming
    && hasCamera
    && hasVisual
    && hasAction
    && hasDialogue
    && hasSfx
    && hasDeclaredCharacter
    && hasDialogueText
    && hasNoDuplicateDialogue
    && hasOrderedDialogue
    && (!subshots || hasReasonableShotRhythm(subshots, fallback));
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
    sceneNo: typeof value.sceneNo === "string" && value.sceneNo ? value.sceneNo : fallback.sceneNo,
    sceneName: typeof value.sceneName === "string" && value.sceneName ? value.sceneName : fallback.sceneName,
    time: typeof value.time === "string" && value.time ? value.time : fallback.time,
    sourceText: typeof value.sourceText === "string" && value.sourceText ? value.sourceText : fallback.sourceText,
    // 合并而不是替换剧本声明角色，避免模型漏掉没有台词的静默角色。
    characterNames: uniqueStrings([
      ...fallback.characterNames,
      ...(Array.isArray(value.characterNames) ? value.characterNames : []),
    ]),
    // 台词以剧本解析结果为唯一来源，避免模型改写、补写或重复对白影响后续配音。
    dialogueSegments: canonicalDialogueSegments,
  };
  const generatedPrompt = typeof value.prompt === "string"
    ? compactStoryboardPrompt(value.prompt)
    : "";
  const generatedSubshots = normalizeSubshots(value.subshots, [], generatedDuration);
  const normalized = generatedPrompt && validatePromptQuality(generatedPrompt, fallback, generatedSubshots)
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
  if (!value || typeof value.prompt !== "string" || !Array.isArray(value.subshots)) return false;
  const prompt = compactStoryboardPrompt(value.prompt);
  const duration = normalizeShotDuration(value.durationSec, fallback.durationSec);
  const subshots = normalizeSubshots(value.subshots, [], duration);
  return Boolean(prompt)
    && validatePromptQuality(prompt, fallback, subshots)
    && subshots.length > 0;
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
  const systemPrompt = `你是专业短剧分镜导演。严格输出 JSON：{ shots: [{ sceneNo, shotIndex, shotCount, time, sceneName, sourceText, characterNames, durationSec, prompt, subshots, dialogueSegments, imagePrompt, videoPrompt }] }。
每个 shots 对应一个连续分镜行。durationSec 必须根据该行实际承载的对白、动作、停顿和反应估算，不得默认填写 11 秒，也不得默认填写 15 秒；${MIN_SHOT_DURATION}-${MAX_SHOT_DURATION} 秒仅表示当前视频接口的可用范围，15 秒是单行上限。只有剧情实际超过 15 秒时才拆成同一 sceneNo 的下一镜，未超过时必须合并为一行。
镜头节奏：先用一个连续镜头承载自然对白；两句以内的连续对白默认保持同一摄影方案和空间关系，但多人对话可在说话人变化、关键反应或情绪转折时切到对应人物的过肩、近景或反应镜头，不要仅因换了一句台词就强制切镜。切镜不等于运镜，固定机位、过肩、正反打和轻微跟焦都可以成立；没有明确叙事作用时不要推、拉、摇、移、环绕或跟拍。每个子镜头最多安排一个主要运镜，禁止连续堆叠装饰性运镜。
prompt 只输出简洁的分镜正文，不重复场景时间、出镜人物、人物声音等结构化字段，也不要写“@音频”或分镜教程。简洁只代表去除冗余元数据，不能删减动作、画面、对白和声音细节。正文必须包含连续性、镜头时间段、景别运镜、画面内容、动作时序、台词和音效；画面内容要写清人物空间关系、手部动作、道具位置、镜头焦点和重要表情；动作时序按秒或小时间段展开，但不要为了凑时长重复“承接上一镜头”或泛化动作。characterNames 必须包含剧本声明的全部出场人物，即使没有台词；大型场景需要远景人物、群像或环境人物时可以根据剧情自然补充。dialogueSegments 必须逐条绑定说话角色、原台词和时间，供后续按角色复用音色。${visualMode === "anime" ? "当前为动漫模式：使用二维线稿、赛璐璐光影、稳定角色比例、表情变化、眨眼、口型、发丝和衣物有限动画；禁止真人皮肤和摄影写实描述。" : "当前为通用电影视频模式：保持角色、服装、空间和光影连续。"}${stylePrompt ? `\n全局风格：${stylePrompt}` : ""}${retry ? "\n这是一次质量重试：不得用概括性短句代替动作时序，必须逐项写出可执行的镜头细节，同时优先保持对白节奏自然。" : ""}`;
  const userPrompt = `待生成场次：\n${scenes.map((scene) => `- 场次${scene.sceneNo} 第${scene.shotIndex || 1}镜（本地边界预估${scene.durationSec}秒，AI可重新估算但不得超过${MAX_SHOT_DURATION}秒）：${scene.sourceText}\n  剧本角色：${scene.characterNames.join("、") || "无"}\n  原始台词：${scene.dialogueSegments.map((item) => `${item.characterName}：${item.text}`).join("；") || "无"}`).join("\n")}\n\n可用角色：${characterNames.join("、") || "无"}\n场景详情：\n${sceneCatalog.filter((item) => sceneNames.includes(item.name)).map((item) => `- ${item.name}：${item.description || "无描述"}`).join("\n") || "无"}\n单行最大时长：${MAX_SHOT_DURATION}秒（上限，不是目标时长）`;
  const guardedSystemPrompt = [
    systemPrompt,
    "每句完整台词只能在一个子镜头的“台词”字段中出现一次，后续镜头只能写承接动作或反应，不得重复整句台词。",
    AUTO_DIALOGUE_SUBTITLE_RULE,
  ].join("\n");
  return [
    { role: "system" as const, content: guardedSystemPrompt },
    { role: "user" as const, content: userPrompt },
  ];
}

function matchGeneratedShot(generated: ShotOut[], fallback: AutoStoryboardShot, index: number): ShotOut | undefined {
  return generated.find((shot) =>
    shot?.sceneNo === fallback.sceneNo
    && Number(shot.shotIndex || 0) === Number(fallback.shotIndex || 0),
  ) || generated[index];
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
    // 兼容旧字段，但语义统一为单行最大时长，不把它当作固定目标时长。
    const maxDurationSec = clampDuration(body.maxDurationSec ?? body.targetDurationSec);
    const visualMode = body.visualMode === "anime" ? "anime" : "live-action";
    const parsedScenes = splitAutoScriptScenes(
      parseAutoScriptScenes(script, sceneNames, characterNames),
      maxDurationSec,
    );
    const fallbackShots = parsedScenes.map((scene) =>
      buildAutoStoryboardPrompt(scene, scene.estimatedDurationSec, visualMode),
    );

    // 第二层质量保护：按场次分批请求，避免长剧本后半段受到整篇上下文和输出长度影响。
    const normalizedShots = new Map<string, AutoStoryboardShot>();
    let usedModel = false;
    for (let start = 0; start < fallbackShots.length; start += STORYBOARD_BATCH_SIZE) {
      const batch = fallbackShots.slice(start, start + STORYBOARD_BATCH_SIZE);
      const result = await deepseekChatJsonDetailed<Resp>(
        buildStoryboardMessages(batch, sceneCatalog, characterNames, stylePrompt, visualMode),
        { shots: batch },
        // 分镜批次失败时标明具体批次阶段，便于定位 DeepSeek 网络或响应问题。
        { operation: `分镜生成（第 ${Math.floor(start / STORYBOARD_BATCH_SIZE) + 1} 批）`, throwOnError: true },
      );
      usedModel = usedModel || result.usedModel;
      const generated = Array.isArray(result.data.shots) ? result.data.shots : [];

      for (let batchIndex = 0; batchIndex < batch.length; batchIndex += 1) {
        const fallbackShot = batch[batchIndex];
        let matched = matchGeneratedShot(generated, fallbackShot, batchIndex);
        // 第三层质量保护：只重试当前不合格分镜，重试失败再使用结构化本地兜底。
        if (result.usedModel && !isUsableGeneratedShot(matched, fallbackShot)) {
          const retryResult = await deepseekChatJsonDetailed<Resp>(
            buildStoryboardMessages([fallbackShot], sceneCatalog, characterNames, stylePrompt, visualMode, true),
            { shots: [fallbackShot] },
            // 重试也使用明确阶段名称，避免重试失败后再次只显示通用错误。
            { operation: `分镜质量重试（${fallbackShot.sceneNo}-${fallbackShot.shotIndex || 1}）`, throwOnError: true },
          );
          usedModel = usedModel || retryResult.usedModel;
          const retryShots = Array.isArray(retryResult.data.shots) ? retryResult.data.shots : [];
          const retryMatched = matchGeneratedShot(retryShots, fallbackShot, 0);
          if (retryResult.usedModel && isUsableGeneratedShot(retryMatched, fallbackShot)) matched = retryMatched;
          else matched = undefined;
        }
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
    return NextResponse.json({ shots, provider: usedModel ? "deepseek" : "fallback" });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "分镜生成失败" }, { status: 500 });
  }
}
