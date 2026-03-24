import { NextRequest, NextResponse } from "next/server";
import { coerceJimengVideoResolution, getJimengVideoResult, JimengVideoMode, JimengVideoResolution } from "@/lib/jimeng";

interface ReqBody {
  taskId: string;
  mode?: JimengVideoMode;
  resolution?: JimengVideoResolution;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ReqBody;
    const taskId = body?.taskId?.trim();
    if (!taskId) {
      return NextResponse.json({ error: "缺少 taskId 参数" }, { status: 400 });
    }
    const resolution = coerceJimengVideoResolution(body.resolution);
    const result = await getJimengVideoResult(taskId, body.mode, resolution);
    if (result.videoUrl) {
      return NextResponse.json({ ok: true, status: "ready", videoUrl: result.videoUrl, result: result.raw });
    }
    if (result.failed) {
      return NextResponse.json({
        ok: true,
        status: "failed",
        error: result.failMessage || "视频生成失败",
        result: result.raw,
      });
    }
    return NextResponse.json({ ok: true, status: "processing", result: result.raw });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "查询即梦视频结果失败";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

