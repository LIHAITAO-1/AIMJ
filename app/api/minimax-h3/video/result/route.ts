import { NextRequest, NextResponse } from "next/server";
import { queryMiniMaxH3VideoResult } from "@/lib/minimax-h3";
import { requireSignedInMember } from "@/lib/server/access";

export async function POST(req: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  try {
    const body = (await req.json()) as { taskId?: string };
    const taskId = body?.taskId?.trim();
    if (!taskId) return NextResponse.json({ ok: false, error: "缺少 taskId 参数" }, { status: 400 });
    const result = await queryMiniMaxH3VideoResult(taskId);
    if (result.failed) return NextResponse.json({ ok: true, status: "failed", error: result.failMessage, result: result.raw });
    if (result.filename) {
      const params = new URLSearchParams({
        taskId,
        filename: result.filename,
        subfolder: result.subfolder,
        type: result.type,
      });
      return NextResponse.json({
        ok: true,
        status: "ready",
        videoUrl: `/api/minimax-h3/video/file?${params.toString()}`,
        result: result.raw,
      });
    }
    return NextResponse.json({ ok: true, status: "processing", result: result.raw });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "H3 结果查询失败" }, { status: 500 });
  }
}
