import { NextRequest, NextResponse } from "next/server";
import { queryMiniMaxH3Queue, queryMiniMaxH3VideoResult } from "@/lib/minimax-h3";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { taskId?: string };
    const taskId = body.taskId?.trim();
    if (!taskId) return NextResponse.json({ ok: false, error: "缺少任务 ID" }, { status: 400 });
    const [result, queue] = await Promise.all([
      queryMiniMaxH3VideoResult(taskId),
      queryMiniMaxH3Queue(taskId).catch(() => null),
    ]);
    if (result.failed) return NextResponse.json({ ok: true, status: "failed", error: result.failMessage || "H3 工作流执行失败" });
    if (!result.filename) return NextResponse.json({ ok: true, status: "processing", queue });

    const params = new URLSearchParams({
      taskId,
      filename: result.filename,
      subfolder: result.subfolder,
      type: result.type,
    });
    return NextResponse.json({
      ok: true,
      status: "ready",
      videoUrl: `/api/public/h3/video/file?${params.toString()}`,
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "H3 结果查询失败" }, { status: 502 });
  }
}
