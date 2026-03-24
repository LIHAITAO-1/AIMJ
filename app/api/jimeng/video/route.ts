import { NextRequest, NextResponse } from "next/server";
import {
  coerceJimengVideoResolution,
  extractVolcBizError,
  JimengVideoMode,
  JimengVideoResolution,
  submitJimengVideo,
} from "@/lib/jimeng";

interface ReqBody {
  mode: JimengVideoMode;
  prompt: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
  duration?: number;
  resolution?: JimengVideoResolution;
  videoAspectRatio?: string;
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

    const resolution = coerceJimengVideoResolution(body.resolution);
    const result = await submitJimengVideo({
      mode: body.mode,
      prompt: body.prompt.trim(),
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      cameraScript: body.cameraScript?.trim(),
      duration: body.duration,
      resolution,
      videoAspectRatio: body.videoAspectRatio?.trim(),
    });

    if (result.error) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }

    if (result.videoUrl) {
      return NextResponse.json({ ok: true, status: "ready", videoUrl: result.videoUrl, result: result.raw });
    }
    if (!result.taskId) {
      const hint = extractVolcBizError(result.raw);
      return NextResponse.json(
        {
          ok: false,
          error: hint || "已提交任务但未解析到 task_id，请对照即梦视频接口文档检查返回体",
          result: result.raw,
        },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      status: "processing",
      taskId: result.taskId,
      mode: body.mode,
      resolution,
      result: result.raw,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "调用即梦视频接口失败";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
