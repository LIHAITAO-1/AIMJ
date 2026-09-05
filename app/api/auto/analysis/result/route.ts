import { NextRequest, NextResponse } from "next/server";
import { getAutoAnalysisTask, listAutoAnalysisJobs } from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const task = await getAutoAnalysisTask(
      getPool(),
      request.nextUrl.searchParams.get("workspaceKey"),
      request.nextUrl.searchParams.get("taskId"),
    );
    if (!task) return NextResponse.json({ ok: false, error: "识别任务不存在" }, { status: 404 });
    const jobs = await listAutoAnalysisJobs(getPool(), task.id);
    return NextResponse.json({ ok: true, task, jobs: jobs.map((job) => ({
      id: job.id,
      kind: job.kind,
      episodeNo: job.episodeNo,
      sceneNo: job.sceneNo,
      sortKey: job.sortKey,
      status: job.status,
      error: job.error,
      result: job.result,
    })) });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "读取识别任务失败" }, { status: 400 });
  }
}
