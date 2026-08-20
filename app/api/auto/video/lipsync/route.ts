import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function configured(name: string): string {
  return process.env[name]?.trim() || "";
}

export async function POST(request: NextRequest) {
  const endpoint = configured("AUTO_LIPSYNC_API_URL");
  if (!endpoint) return NextResponse.json({ ok: true, status: "skipped", reason: "未配置 AUTO_LIPSYNC_API_URL" });
  const body = (await request.json().catch(() => ({}))) as { videoUrl?: string; audioUrl?: string };
  const videoUrl = body.videoUrl?.trim() || "";
  const audioUrl = body.audioUrl?.trim() || "";
  if (!videoUrl || !audioUrl) return NextResponse.json({ ok: false, error: "缺少口型同步所需的视频或音频" }, { status: 400 });

  try {
    // 兼容 MuseTalk、Wav2Lip 等同步接口；服务返回 JSON 地址或直接返回视频二进制均可。
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(configured("AUTO_LIPSYNC_API_KEY") ? { Authorization: `Bearer ${configured("AUTO_LIPSYNC_API_KEY")}` } : {}),
      },
      body: JSON.stringify({ video_url: videoUrl, audio_url: audioUrl }),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`口型同步服务失败：HTTP ${response.status}`);
    const contentType = response.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("video/")) {
      if (!configured("BLOB_READ_WRITE_TOKEN")) throw new Error("缺少 BLOB_READ_WRITE_TOKEN，无法保存口型同步视频");
      const blob = await put(
        `aimj/auto-video/${new Date().toISOString().slice(0, 10)}/lipsync-${Date.now()}.mp4`,
        Buffer.from(await response.arrayBuffer()),
        { access: "public", addRandomSuffix: true, contentType: contentType || "video/mp4", cacheControlMaxAge: 31536000 },
      );
      return NextResponse.json({ ok: true, status: "ready", videoUrl: blob.url });
    }
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const outputUrl = [data.videoUrl, data.video_url, data.outputUrl, data.output_url, data.url].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    if (!outputUrl) throw new Error("口型同步服务未返回视频地址");
    return NextResponse.json({ ok: true, status: "ready", videoUrl: outputUrl });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "口型同步失败" }, { status: 502 });
  }
}
