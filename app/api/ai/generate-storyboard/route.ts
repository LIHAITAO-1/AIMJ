import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJsonDetailed } from "@/lib/deepseek";
import {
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

function normalizeDialogueSegments(
  value: unknown,
  fallback: AutoStoryboardShot["dialogueSegments"],
): AutoStoryboardShot["dialogueSegments"] {
  if (!Array.isArray(value)) return fallback;
  const result = value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const characterName = String(source.characterName || source.character || source.speaker || "").trim();
    const text = String(source.text || source.dialogue || "").trim();
    if (!characterName || !text || /^(无|无台词|暂无)$/.test(text)) return [];
    const [startSec, endSec] = parseSourceTime(source, index, 3);
    return [{ characterName, text, startSec, endSec }];
  });
  return result.length ? result : fallback;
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

// 第一层质量保护：检查分镜正文是否具备视频模型需要的完整结构，而不是只判断非空。
function validatePromptQuality(prompt: string, fallback: AutoStoryboardShot): boolean {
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
  return compact.length >= minimumLength
    && hasTiming
    && hasCamera
    && hasVisual
    && hasAction
    && hasDialogue
    && hasSfx
    && hasDeclaredCharacter
    && hasDialogueText;
}

function mergeDialogueSegments(
  fallback: AutoStoryboardShot["dialogueSegments"],
  generated: AutoStoryboardShot["dialogueSegments"],
): AutoStoryboardShot["dialogueSegments"] {
  const matched = fallback.map((segment, index) => {
    const candidate = generated.find((item) =>
      item.characterName === segment.characterName
      && (item.text === segment.text || item.text.includes(segment.text) || segment.text.includes(item.text)),
    ) || generated[index];
    return candidate || segment;
  });
  const extras = generated.filter((item) => !matched.some((segment) =>
    segment.characterName === item.characterName && segment.text === item.text,
  ));
  return [...matched, ...extras];
}

function normalizeGeneratedShot(
  value: ShotOut,
  fallback: AutoStoryboardShot,
  visualMode: "live-action" | "anime",
): AutoStoryboardShot {
  const generatedDuration = normalizeShotDuration(value.durationSec, fallback.durationSec);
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
    dialogueSegments: mergeDialogueSegments(
      fallback.dialogueSegments,
      normalizeDialogueSegments(value.dialogueSegments, fallback.dialogueSegments),
    ),
  };
  const generatedPrompt = typeof value.prompt === "string"
    ? compactStoryboardPrompt(value.prompt)
    : "";
  const normalized = generatedPrompt && validatePromptQuality(generatedPrompt, fallback)
    ? { ...scene, prompt: generatedPrompt, durationSec: generatedDuration }
    : buildAutoStoryboardPrompt(scene, fallback.durationSec, visualMode);
  return {
    ...normalized,
    subshots: normalized.prompt === generatedPrompt
      ? normalizeSubshots(value.subshots, normalized.subshots, normalized.durationSec)
      : normalized.subshots,
    imagePrompt: typeof value.imagePrompt === "string" && value.imagePrompt ? value.imagePrompt : normalized.imagePrompt,
    videoPrompt: typeof value.videoPrompt === "string" && value.videoPrompt ? value.videoPrompt : normalized.videoPrompt,
  };
}

function isUsableGeneratedShot(value: ShotOut | undefined, fallback: AutoStoryboardShot): boolean {
  if (!value || typeof value.prompt !== "string" || !Array.isArray(value.subshots)) return false;
  const prompt = compactStoryboardPrompt(value.prompt);
  const duration = normalizeShotDuration(value.durationSec, fallback.durationSec);
  const subshots = normalizeSubshots(value.subshots, [], duration);
  return Boolean(prompt) && validatePromptQuality(prompt, fallback) && subshots.length > 0;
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
  const systemPrompt = `你是专业短剧分镜导演。严格输出 JSON：{ shots: [{ sceneNo, shotIndex, shotCount, time, sceneName, sourceText, characterNames, durationSec, prompt, subshots, dialogueSegments, imagePrompt, videoPrompt }] }。
每个 shots 对应一个连续分镜行。durationSec 必须根据该行实际承载的对白、动作、停顿和反应估算，不得默认填写 11 秒，也不得默认填写 15 秒；${MIN_SHOT_DURATION}-${MAX_SHOT_DURATION} 秒仅表示当前视频接口的可用范围，15 秒是单行上限。只有剧情实际超过 15 秒时才拆成同一 sceneNo 的下一镜，未超过时必须合并为一行。
prompt 只输出简洁的分镜正文，不重复场景时间、出镜人物、人物声音等结构化字段，也不要写“@音频”；简洁只代表去除冗余元数据，不能删减动作、画面、对白和声音细节。正文必须包含连续性、镜头时间段、景别运镜、画面内容、动作时序、台词和音效；画面内容要写清人物空间关系、手部动作、道具位置、镜头焦点和重要表情；动作时序按秒或小时间段展开。characterNames 必须包含剧本声明的全部出场人物，即使没有台词；大型场景需要远景人物、群像或环境人物时可以根据剧情自然补充。dialogueSegments 必须逐条绑定说话角色、原台词和时间，供后续按角色复用音色。${visualMode === "anime" ? "当前为动漫模式：使用二维线稿、赛璐璐光影、稳定角色比例、表情变化、眨眼、口型、发丝和衣物有限动画；禁止真人皮肤和摄影写实描述。" : "当前为通用电影视频模式：保持角色、服装、空间和光影连续。"}${stylePrompt ? `\n全局风格：${stylePrompt}` : ""}${retry ? "\n这是一次质量重试：不得用概括性短句代替动作时序，必须逐项写出可执行的镜头细节。" : ""}`;
  const userPrompt = `待生成场次：\n${scenes.map((scene) => `- 场次${scene.sceneNo} 第${scene.shotIndex || 1}镜（本地边界预估${scene.durationSec}秒，AI可重新估算但不得超过${MAX_SHOT_DURATION}秒）：${scene.sourceText}\n  剧本角色：${scene.characterNames.join("、") || "无"}\n  原始台词：${scene.dialogueSegments.map((item) => `${item.characterName}：${item.text}`).join("；") || "无"}`).join("\n")}\n\n可用角色：${characterNames.join("、") || "无"}\n场景详情：\n${sceneCatalog.filter((item) => sceneNames.includes(item.name)).map((item) => `- ${item.name}：${item.description || "无描述"}`).join("\n") || "无"}\n单行最大时长：${MAX_SHOT_DURATION}秒（上限，不是目标时长）`;
  return [
    { role: "system" as const, content: systemPrompt },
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
