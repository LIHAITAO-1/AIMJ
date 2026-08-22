import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJson } from "@/lib/deepseek";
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
  targetDurationSec?: number;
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

function clampDuration(value: unknown): number {
  const duration = Number(value);
  return Number.isFinite(duration) ? Math.max(4, Math.min(15, Math.round(duration))) : 15;
}

function parseTimeRange(value: unknown, fallbackStart: number, fallbackEnd: number): [number, number] {
  if (typeof value !== "string") return [fallbackStart, fallbackEnd];
  const match = value.match(/(\d+(?:\.\d+)?)\s*[-至]\s*(\d+(?:\.\d+)?)/);
  return match ? [Number(match[1]), Number(match[2])] : [fallbackStart, fallbackEnd];
}

function normalizeDialogueSegments(value: unknown, fallback: AutoStoryboardShot["dialogueSegments"]): AutoStoryboardShot["dialogueSegments"] {
  if (!Array.isArray(value)) return fallback;
  const result = value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const characterName = String(source.characterName || source.character || source.speaker || "").trim();
    const text = String(source.text || source.dialogue || "").trim();
    if (!characterName || !text || /^(无|无台词|暂无)$/.test(text)) return [];
    const [startSec, endSec] = parseTimeRange(source.time, index * 3, index * 3 + 3);
    return [{ characterName, text, startSec, endSec }];
  });
  return result.length ? result : fallback;
}

function normalizeSubshots(value: unknown, fallback: AutoStoryboardShot["subshots"]): AutoStoryboardShot["subshots"] {
  if (!Array.isArray(value)) return fallback;
  const result = value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const [startSec, endSec] = parseTimeRange(source.time, index * 5, index * 5 + 5);
    const visual = String(source.visual || source.description || source.visualDescription || "").trim();
    if (!visual) return [];
    return [{
      index: Number(source.index || source.subshotNo) || index + 1,
      startSec,
      endSec,
      shotType: String(source.shotType || source.type || "连续镜头"),
      camera: String(source.camera || source.cameraNote || "保持镜头连续"),
      visual,
      action: String(source.action || source.actionDescription || "动作自然衔接"),
      dialogue: String(source.dialogue || "无"),
      sfx: String(source.sfx || "环境音效"),
    }];
  });
  return result.length ? result : fallback;
}

function normalizeGeneratedShot(value: ShotOut, fallback: AutoStoryboardShot, visualMode: "live-action" | "anime"): AutoStoryboardShot {
  const scene = {
    ...fallback,
    ...value,
    sceneNo: typeof value.sceneNo === "string" && value.sceneNo ? value.sceneNo : fallback.sceneNo,
    sceneName: typeof value.sceneName === "string" && value.sceneName ? value.sceneName : fallback.sceneName,
    time: typeof value.time === "string" && value.time ? value.time : fallback.time,
    sourceText: typeof value.sourceText === "string" && value.sourceText ? value.sourceText : fallback.sourceText,
    characterNames: Array.isArray(value.characterNames) && value.characterNames.length ? value.characterNames : fallback.characterNames,
    dialogueSegments: normalizeDialogueSegments(value.dialogueSegments, fallback.dialogueSegments),
  };
  const generatedPrompt = typeof value.prompt === "string"
    ? compactStoryboardPrompt(value.prompt)
    : "";
  const normalized = generatedPrompt
    ? { ...scene, prompt: generatedPrompt, durationSec: fallback.durationSec }
    : buildAutoStoryboardPrompt(scene, fallback.durationSec, visualMode);
  return {
    ...normalized,
    subshots: normalizeSubshots(value.subshots, normalized.subshots),
    imagePrompt: typeof value.imagePrompt === "string" && value.imagePrompt ? value.imagePrompt : normalized.imagePrompt,
    videoPrompt: typeof value.videoPrompt === "string" && value.videoPrompt ? value.videoPrompt : normalized.videoPrompt,
  };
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
    const targetDurationSec = clampDuration(body.targetDurationSec);
    const visualMode = body.visualMode === "anime" ? "anime" : "live-action";
    const parsedScenes = splitAutoScriptScenes(
      parseAutoScriptScenes(script, sceneNames, characterNames),
      targetDurationSec,
    );
    const fallbackShots = parsedScenes.map((scene) =>
      buildAutoStoryboardPrompt(scene, scene.estimatedDurationSec, visualMode),
    );
    const fallback: Resp = { shots: fallbackShots };

    const result = await deepseekChatJson<Resp>([
      {
        role: "system",
         content: `你是专业短剧分镜导演。严格输出 JSON：{ shots: [{ sceneNo, shotIndex, shotCount, time, sceneName, sourceText, characterNames, durationSec, prompt, subshots, dialogueSegments, imagePrompt, videoPrompt }] }。
 每个 shots 对应一个连续分镜行。先根据对白、动作和反应估算剧情时长：同一场次的连续剧情总时长不超过 15 秒时必须合并为一行；超过 15 秒时拆为同一 sceneNo 的第 1 镜、第 2 镜，依次类推。每一行 durationSec 必须是 4-15 的整数，并且只填写该行实际承载的时长，禁止所有分镜统一填写 15 秒。shotIndex 从 1 开始，shotCount 是该场次总镜数。prompt 只输出简洁的分镜正文，不重复场景时间、出镜人物、人物声音等结构化字段，也不要写“@音频”；正文不是简单缩写，必须完整描述连续性、镜头时间段、景别运镜、画面内容、动作时序、台词和音效。画面内容要写清人物空间关系、手部动作、道具位置和镜头焦点；动作时序按秒或小时间段拆解，景别运镜说明机位、焦点、运动方向和说话者是否可见。
 characterNames 必须包含该场景标题后的“出场人物”全部角色，即使角色没有台词。主要角色只能从可用角色中匹配；大型场景需要远景人物、群像或环境人物时，可以根据剧情自然补充，不得让补充人物替代或删除剧本声明角色。dialogueSegments 必须逐条绑定说话角色和时间，供后续按角色复用音色。所有同场次镜头保持上一镜头站位、物体位置、光影、视线和动作方向连续；说话者发言时应尽量保持面部或侧脸可见，避免对白角色离开画面。
${visualMode === "anime" ? "当前为动漫模式：使用二维线稿、赛璐璐光影、稳定角色比例、表情变化、眨眼、口型、发丝和衣物有限动画；禁止真人皮肤和摄影写实描述。" : "当前为通用电影视频模式：保持角色、服装、空间和光影连续。"}
${stylePrompt ? `全局风格：${stylePrompt}` : ""}`,
      },
       {
         role: "user",
         content: `剧本：\n${script}\n\n可用角色：${characterNames.join("、") || "无"}\n可用场景：${sceneNames.join("、") || "无"}\n场景详情：\n${sceneCatalog.map((scene) => `- ${scene.name}：${scene.description || "无描述"}`).join("\n") || "无"}\n\n待生成分镜段：\n${parsedScenes.map((scene) => `- 场次${scene.sceneNo} 第${scene.shotIndex || 1}镜（预计${scene.estimatedDurationSec}秒）：${scene.sourceText}`).join("\n")}\n单行最大时长：${targetDurationSec}秒`,
       },
    ], fallback);

    const generated = Array.isArray(result.shots) ? result.shots : [];
    const shots = fallbackShots.map((fallbackShot, index) => {
      // 优先按场次和同场镜头序号匹配，防止同一场次的多个输出都套用第一个镜头。
      const matched = generated.find((shot) =>
        shot?.sceneNo === fallbackShot.sceneNo &&
        Number(shot.shotIndex || 0) === Number(fallbackShot.shotIndex || 0),
      ) || generated[index];
      return matched ? normalizeGeneratedShot(matched, fallbackShot, visualMode) : fallbackShot;
    });
    return NextResponse.json({ shots, provider: generated.length ? "deepseek" : "fallback" });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "分镜生成失败" }, { status: 500 });
  }
}
