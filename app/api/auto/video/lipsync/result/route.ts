import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { fetchZealmanOutputUrl, queryZealmanLipSyncResult } from "@/lib/minimax-h3-zealman";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { taskId?: string };
  const taskId = body.taskId?.trim();
  if (!taskId || !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
    return NextResponse.json({ ok: false, error: "缺少有效的口型同步任务 ID" }, { status: 400 });
  }
  try {
    const result = await queryZealmanLipSyncResult(taskId);
    if (result.failed) return NextResponse.json({ ok: true, status: "failed", error: result.failMessage || "口型同步失败" });
    if (!result.sourceUrl) return NextResponse.json({ ok: true, status: "processing" });
    if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
      return NextResponse.json({ ok: false, error: "缺少 BLOB_READ_WRITE_TOKEN，无法保存口型同步视频" }, { status: 503 });
    }
    const response = await fetchZealmanOutputUrl(result.sourceUrl);
    if (!response.ok) throw new Error(`下载 5090 口型同步视频失败：HTTP ${response.status}`);
    const blob = await put(
      `aimj/auto-video/${new Date().toISOString().slice(0, 10)}/lipsync-${taskId}.mp4`,
      Buffer.from(await response.arrayBuffer()),
      { access: "public", addRandomSuffix: false, contentType: response.headers.get("content-type") || "video/mp4", cacheControlMaxAge: 31536000 },
    );
    return NextResponse.json({ ok: true, status: "ready", videoUrl: blob.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "口型同步结果查询失败" }, { status: 502 });
  }
}
