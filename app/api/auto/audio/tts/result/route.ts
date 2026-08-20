import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { fetchZealmanOutputUrl, queryZealmanAudioResult } from "@/lib/minimax-h3-zealman";

export const dynamic = "force-dynamic";

function audioExtension(contentType: string, sourceUrl: string): string {
  if (contentType.includes("wav") || /\.wav(?:\?|$)/i.test(sourceUrl)) return "wav";
  if (contentType.includes("ogg") || /\.ogg(?:\?|$)/i.test(sourceUrl)) return "ogg";
  if (contentType.includes("m4a") || contentType.includes("mp4")) return "m4a";
  return "mp3";
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { taskId?: string };
  const taskId = body.taskId?.trim();
  if (!taskId || !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
    return NextResponse.json({ ok: false, error: "缺少有效的 TTS 任务 ID" }, { status: 400 });
  }
  try {
    const result = await queryZealmanAudioResult(taskId);
    if (result.failed) return NextResponse.json({ ok: true, status: "failed", error: result.failMessage || "TTS 生成失败" });
    if (!result.sourceUrl) return NextResponse.json({ ok: true, status: "processing" });
    if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
      return NextResponse.json({ ok: false, error: "缺少 BLOB_READ_WRITE_TOKEN，无法保存配音" }, { status: 503 });
    }
    const response = await fetchZealmanOutputUrl(result.sourceUrl);
    if (!response.ok) throw new Error(`下载 5090 TTS 音频失败：HTTP ${response.status}`);
    const contentType = response.headers.get("content-type") || "audio/mpeg";
    const blob = await put(
      `aimj/auto-audio/${new Date().toISOString().slice(0, 10)}/dialogue-${taskId}.${audioExtension(contentType, result.sourceUrl)}`,
      Buffer.from(await response.arrayBuffer()),
      { access: "public", addRandomSuffix: false, contentType, cacheControlMaxAge: 31536000 },
    );
    return NextResponse.json({ ok: true, status: "ready", audioUrl: blob.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "TTS 结果查询失败" }, { status: 502 });
  }
}
