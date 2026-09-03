import { NextRequest, NextResponse } from "next/server";
import { createAutoAnalysisTask } from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  const status = code === "INVALID_WORKSPACE_KEY" || code === "INVALID_AUTO_PROJECT_ID" || code === "AUTO_ANALYSIS_SCRIPT_EMPTY" ? 400
    : code === "AUTO_ANALYSIS_SCRIPT_TOO_LARGE" ? 413 : 500;
  return NextResponse.json({ ok: false, error: code === "AUTO_ANALYSIS_SCRIPT_EMPTY" ? "剧本不能为空" : "创建识别任务失败" }, { status });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const task = await createAutoAnalysisTask(getPool(), body);
    // worker 通过 PostgreSQL 队列领取任务；浏览器刷新不会影响执行。
    return NextResponse.json({ ok: true, task: { id: task.id, script: task.script, visualMode: task.visualMode, languageModel: task.languageModel, startedAt: task.startedAt, status: task.status } });
  } catch (error) {
    console.error("Create Auto analysis task failed:", error);
    return errorResponse(error);
  }
}
