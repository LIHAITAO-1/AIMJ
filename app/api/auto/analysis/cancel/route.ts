import { NextRequest, NextResponse } from "next/server";
import { cancelAutoAnalysisTask } from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as {
    workspaceKey?: string;
    taskId?: string;
  };
  try {
    const task = await cancelAutoAnalysisTask(getPool(), body.workspaceKey, body.taskId);
    if (!task) return NextResponse.json({ ok: false, error: "识别任务不存在" }, { status: 404 });
    return NextResponse.json({ ok: true, task });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "取消识别任务失败" },
      { status: 400 },
    );
  }
}
