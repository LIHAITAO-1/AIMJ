import { NextRequest, NextResponse } from "next/server";
import { querySeedanceVideoResult, toSeedanceUserError } from "@/lib/seedance-video";

interface ReqBody {
  taskId: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ReqBody;
    const taskId = body?.taskId?.trim();
    if (!taskId) {
      return NextResponse.json({ ok: false, error: "缺少 taskId 参数" }, { status: 400 });
    }

    const result = await querySeedanceVideoResult(taskId);

    if (result.failed) {
      return NextResponse.json({
        ok: true,
        status: "failed",
        error: toSeedanceUserError(result.failMessage || "Seedance 视频生成失败"),
        result: result.raw,
      });
    }

    if (result.videoUrl) {
      return NextResponse.json({
        ok: true,
        status: "ready",
        videoUrl: result.videoUrl,
        audioUrl: result.audioUrl || null,
        result: result.raw,
      });
    }

    return NextResponse.json({ ok: true, status: "processing", result: result.raw });
  } catch (error) {
    const message = error instanceof Error ? error.message : "查询 Seedance 视频结果失败";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
