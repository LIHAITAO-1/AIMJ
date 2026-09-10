import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { isZealmanConfigured, submitZealmanTtsWorkflow } from "@/lib/minimax-h3-zealman";
import { isAutoAudioLanguageCode } from "@/lib/auto-audio";

export const dynamic = "force-dynamic";

function configured(name: string): string {
  return process.env[name]?.trim() || "";
}

function audioExtension(contentType: string): string {
  const value = contentType.toLowerCase();
  if (value.includes("wav")) return "wav";
  if (value.includes("ogg")) return "ogg";
  if (value.includes("aac")) return "aac";
  if (value.includes("mp4") || value.includes("m4a")) return "m4a";
  return "mp3";
}

async function readAudioResponse(response: Response): Promise<{ body: Buffer; contentType: string }> {
  const contentType = response.headers.get("content-type") || "audio/mpeg";
  if (contentType.toLowerCase().includes("application/json")) {
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const url = [data.audioUrl, data.audio_url, data.url].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    if (url) {
      const audioResponse = await fetch(url, { cache: "no-store" });
      if (!audioResponse.ok) throw new Error(`TTS 音频地址下载失败：HTTP ${audioResponse.status}`);
      return {
        body: Buffer.from(await audioResponse.arrayBuffer()),
        contentType: audioResponse.headers.get("content-type") || "audio/mpeg",
      };
    }
    const base64 = [data.audio, data.audioBase64, data.audio_base64].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    if (base64) {
      return { body: Buffer.from(base64, "base64"), contentType: String(data.contentType || "audio/mpeg") };
    }
    throw new Error("TTS 服务未返回音频地址或音频数据");
  }
  return { body: Buffer.from(await response.arrayBuffer()), contentType };
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    text?: string;
    voice?: string;
    voiceId?: string;
    referenceAudioUrl?: string;
    characterId?: string;
    language?: string;
  };
  const text = body.text?.trim() || "";
  if (!text) return NextResponse.json({ ok: false, error: "缺少配音文本" }, { status: 400 });
  if (text.length > 5000) return NextResponse.json({ ok: false, error: "配音文本不能超过 5000 字" }, { status: 413 });
  const language = body.language?.trim() || "zh-CN";
  if (!isAutoAudioLanguageCode(language)) {
    return NextResponse.json({ ok: false, error: "语言代码无效" }, { status: 400 });
  }

  const endpoint = configured("AUTO_TTS_API_URL");
  const apiKey = configured("AUTO_TTS_API_KEY");
  const model = configured("AUTO_TTS_MODEL");
  const defaultVoice = configured("AUTO_TTS_VOICE");
  if (!endpoint && isZealmanConfigured()) {
    try {
      // 直接提交 5090 上的 FishAudio S2 TTS 工作流，任务 ID 交给前端持久化并轮询。
      const result = await submitZealmanTtsWorkflow({
        text,
        language,
        voiceId: body.voiceId?.trim(),
        referenceAudioUrl: body.referenceAudioUrl?.trim(),
      });
      if (!result.taskId) throw new Error(result.error || "5090 TTS 工作流未返回任务 ID");
      return NextResponse.json({ ok: true, status: "queued", taskId: result.taskId, referenceSupported: result.referenceSupported !== false, characterId: body.characterId, language });
    } catch (error) {
      return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "5090 TTS 工作流提交失败" }, { status: 502 });
    }
  }
  if (!endpoint || !model || !defaultVoice) {
    return NextResponse.json(
      {
        ok: false,
        status: "unconfigured",
        error: "尚未配置 TTS，请设置 AUTO_TTS_API_URL、AUTO_TTS_MODEL、AUTO_TTS_VOICE",
      },
      { status: 503 },
    );
  }

  try {
    // 采用 OpenAI /audio/speech 兼容格式，MiniMax、CosyVoice 网关等服务可通过适配层接入。
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        input: text,
        voice: body.voiceId?.trim() || body.voice?.trim() || defaultVoice,
        ...(body.referenceAudioUrl?.trim() ? { reference_audio_url: body.referenceAudioUrl.trim() } : {}),
        ...(body.characterId?.trim() ? { character_id: body.characterId.trim() } : {}),
        response_format: configured("AUTO_TTS_FORMAT") || "mp3",
        language,
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 1000);
      throw new Error(`TTS 服务失败：HTTP ${response.status}${detail ? `，${detail}` : ""}`);
    }
    const audio = await readAudioResponse(response);
    if (!audio.body.length) throw new Error("TTS 返回了空音频");
    if (!configured("BLOB_READ_WRITE_TOKEN")) throw new Error("缺少 BLOB_READ_WRITE_TOKEN，无法保存配音");

    const extension = audioExtension(audio.contentType);
    const blob = await put(
      `aimj/auto-audio/${new Date().toISOString().slice(0, 10)}/dialogue-${Date.now()}.${extension}`,
      audio.body,
      {
        access: "public",
        addRandomSuffix: true,
        contentType: audio.contentType,
        cacheControlMaxAge: 31536000,
      },
    );
    return NextResponse.json({ ok: true, status: "ready", audioUrl: blob.url, characterId: body.characterId, language });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "TTS 生成失败" },
      { status: 502 },
    );
  }
}
