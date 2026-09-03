import { NextRequest, NextResponse } from "next/server";
import { claimNextAutoAnalysisJob } from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

function authorized(request: NextRequest): boolean {
  const secret = process.env.AUTO_ANALYSIS_WORKER_TOKEN?.trim();
  return !secret || request.headers.get("x-auto-analysis-worker-token") === secret;
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: "WORKER_UNAUTHORIZED" }, { status: 403 });
  try {
    const claimed = await claimNextAutoAnalysisJob(getPool());
    return NextResponse.json({ ok: true, claimed });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "领取任务失败" }, { status: 500 });
  }
}
