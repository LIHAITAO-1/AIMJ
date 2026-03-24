import { NextRequest, NextResponse } from "next/server";
import {
  coerceMiniMaxUiResolution,
  submitMiniMaxVideo,
  type MiniMaxVideoMode,
  type MiniMaxUiResolution,
} from "@/lib/minimax-video";

interface ReqBody {
  mode: MiniMaxVideoMode;
  prompt: string;
  duration?: number;
  resolution?: MiniMaxUiResolution;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ReqBody;
    if (!body?.mode) {
      return NextResponse.json({ error: "缺少 mode 参数" }, { status: 400 });
    }
    if (!body?.prompt?.trim()) {
      return NextResponse.json({ error: "缺少 prompt 参数" }, { status: 400 });
    }

    const resolution = coerceMiniMaxUiResolution(body.resolution);
    const result = await submitMiniMaxVideo({
      mode: body.mode,
      prompt: body.prompt.trim(),
      duration: body.duration,
      resolution,
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      cameraScript: body.cameraScript?.trim(),
    });

    if (result.error) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }

    if (!result.taskId) {
      return NextResponse.json(
        { ok: false, error: "MiniMax 未返回 task_id", result: result.raw },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      status: "processing",
      taskId: result.taskId,
      provider: "minimax",
      result: result.raw,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "调用 MiniMax 视频接口失败";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
