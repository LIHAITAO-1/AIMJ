import { NextRequest, NextResponse } from "next/server";
import { cancelMiniMaxH3VideoTask } from "@/lib/minimax-h3";

// 前端批量停止通过此接口取消已经提交到 H3 队列的任务。
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { taskId?: string };
    const taskId = body.taskId?.trim();
    if (!taskId || !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
      return NextResponse.json({ ok: false, error: "缺少有效任务 ID" }, { status: 400 });
    }
    const result = await cancelMiniMaxH3VideoTask(taskId);
    if (!result.cancelled) {
      return NextResponse.json({ ok: false, error: result.error || "H3 远端任务取消失败" }, { status: 502 });
    }
    return NextResponse.json({ ok: true, status: "cancelled", taskId });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "H3 远端任务取消失败" },
      { status: 502 },
    );
  }
}
