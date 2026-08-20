import { NextRequest, NextResponse } from "next/server";
import { queryZealmanImageResult } from "@/lib/minimax-h3-zealman";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { taskId?: string };
  const taskId = body.taskId?.trim();
  if (!taskId || !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
    return NextResponse.json({ ok: false, error: "缺少有效的图片任务 ID" }, { status: 400 });
  }

  try {
    const result = await queryZealmanImageResult(taskId);
    if (result.failed) return NextResponse.json({ ok: true, status: "failed", error: result.failMessage || "图片生成失败" });
    if (!result.filename) return NextResponse.json({ ok: true, status: "processing" });
    const params = new URLSearchParams({
      taskId,
      filename: result.filename,
      subfolder: result.subfolder,
      type: result.type,
    });
    return NextResponse.json({
      ok: true,
      status: "ready",
      imageUrl: `/api/auto/images/file?${params.toString()}`,
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 1000) : "图片结果查询失败" }, { status: 502 });
  }
}
