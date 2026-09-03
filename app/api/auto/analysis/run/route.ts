import { NextRequest, NextResponse } from "next/server";
import { ensureAutoAnalysisJobs, getAutoAnalysisTask } from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

// 前端只负责创建并唤醒任务；耗时模型调用由独立 worker 领取执行。
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { workspaceKey?: string; taskId?: string };
  try {
    const pool = getPool();
    const task = await getAutoAnalysisTask(pool, body.workspaceKey, body.taskId);
    if (!task) return NextResponse.json({ ok: false, error: "识别任务不存在" }, { status: 404 });
    await ensureAutoAnalysisJobs(pool, task);
    return NextResponse.json({ ok: true, status: task.status === "queued" ? "queued" : task.status });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "识别任务入队失败" },
      { status: 500 },
    );
  }
}
