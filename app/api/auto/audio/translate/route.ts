import { NextRequest, NextResponse } from "next/server";
import { languageModelChatJson } from "@/lib/language-model";
import { normalizeLanguageModel } from "@/lib/language-model-types";
import { isAutoAudioLanguageCode } from "@/lib/auto-audio";

export const dynamic = "force-dynamic";

type SegmentInput = {
  id: string;
  characterName: string;
  text: string;
  startSec?: number;
  endSec?: number;
};

type ShotInput = {
  shotId: string;
  segments: SegmentInput[];
};

type TranslationResponse = {
  shots: Array<{
    shotId: string;
    segments: Array<{
      id: string;
      characterName: string;
      text: string;
    }>;
  }>;
};

function validSegments(value: unknown): SegmentInput[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is SegmentInput => {
    if (!item || typeof item !== "object") return false;
    const segment = item as Partial<SegmentInput>;
    return typeof segment.id === "string"
      && segment.id.length <= 160
      && typeof segment.characterName === "string"
      && typeof segment.text === "string"
      && segment.text.trim().length > 0
      && segment.text.length <= 5000;
  }).slice(0, 500);
}

function normalizeShots(value: unknown): ShotInput[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ShotInput => {
    if (!item || typeof item !== "object") return false;
    const shot = item as Partial<ShotInput>;
    return typeof shot.shotId === "string"
      && shot.shotId.length <= 160
      && validSegments(shot.segments).length > 0;
  }).slice(0, 300).map((shot) => ({
    shotId: shot.shotId,
    segments: validSegments(shot.segments),
  }));
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const language = typeof body.language === "string" ? body.language.trim() : "";
  const translationMode = body.translateMode === "h3-prompt" ? "h3-prompt" : "dialogue";
  const shots = normalizeShots(body.shots);
  if (!isAutoAudioLanguageCode(language)) {
    return NextResponse.json({ ok: false, error: "目标语言代码无效" }, { status: 400 });
  }
  if (!shots.length) {
    return NextResponse.json({ ok: false, error: "缺少待翻译对白" }, { status: 400 });
  }

  if (language.toLowerCase() === "zh-cn") {
    return NextResponse.json({
      ok: true,
      language,
      shots: shots.map((shot) => ({
        shotId: shot.shotId,
        segments: shot.segments.map((segment) => ({
          id: segment.id,
          characterName: segment.characterName,
          text: segment.text,
        })),
      })),
    });
  }

  const model = normalizeLanguageModel(body.languageModel);
  const payload = shots.map((shot) => ({
    shotId: shot.shotId,
    segments: shot.segments.map((segment) => ({
      id: segment.id,
      characterName: segment.characterName,
      text: segment.text,
    })),
  }));
  const result = await languageModelChatJson<TranslationResponse>(
    model,
    [
      {
        role: "system",
        content: translationMode === "h3-prompt"
          ? "你是影视视频提示词翻译器。将每段 H3 镜头描述完整翻译为目标语言，包括场景、动作、声音和对白。保留 <Picture N>、<Video N>、<Audio N>、时间码、结构标记和所有编号，不增删信息，不改写专有名词；对白翻译成自然口语。必须返回 JSON，格式为 {\"shots\":[{\"shotId\":\"原值\",\"segments\":[{\"id\":\"原值\",\"characterName\":\"原值\",\"text\":\"译文\"}]}]}。"
          : "你是影视对白翻译器。只翻译台词，不翻译角色名或镜头信息。必须返回 JSON，格式为 {\"shots\":[{\"shotId\":\"原值\",\"segments\":[{\"id\":\"原值\",\"characterName\":\"原值\",\"text\":\"译文\"}]}]}。保留所有 shotId、segment id 和角色名，不能增删对白。译文要适合目标语言的自然口语，并尽量接近原台词时长。",
      },
      {
        role: "user",
        content: `${translationMode === "h3-prompt" ? "目标语言：" : "目标语言："}${language}\n请翻译以下${translationMode === "h3-prompt" ? "H3 镜头描述" : "对白"} JSON：\n${JSON.stringify(payload)}`,
      },
    ],
    { shots: [] },
    { operation: `${translationMode === "h3-prompt" ? "H3 镜头提示词" : "多语言对白"}翻译（${language}）`, signal: request.signal },
  );

  if (!result.usedModel || !Array.isArray(result.data.shots)) {
    return NextResponse.json({ ok: false, error: result.error || "翻译模型未返回有效结果" }, { status: 502 });
  }

  const expected = new Map(payload.map((shot) => [shot.shotId, shot]));
  const normalized = result.data.shots.map((shot) => {
    const source = expected.get(shot.shotId);
    if (!source || !Array.isArray(shot.segments)) return null;
    const sourceSegments = new Map(source.segments.map((segment) => [segment.id, segment]));
    const segments = shot.segments.map((segment) => {
      const original = sourceSegments.get(segment.id);
      return original && typeof segment.text === "string" && segment.text.trim()
        ? { id: original.id, characterName: original.characterName, text: segment.text.trim() }
        : null;
    }).filter((segment): segment is { id: string; characterName: string; text: string } => Boolean(segment));
    return segments.length === source.segments.length ? { shotId: shot.shotId, segments } : null;
  }).filter((shot): shot is NonNullable<typeof shot> => Boolean(shot));

  if (normalized.length !== payload.length) {
    return NextResponse.json({ ok: false, error: "翻译结果缺少镜头或对白，请重试" }, { status: 502 });
  }
  return NextResponse.json({ ok: true, language, model, shots: normalized });
}
