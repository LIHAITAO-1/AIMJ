import { NextRequest, NextResponse } from "next/server";
import { callJimengVideoApi, JimengVideoMode } from "@/lib/jimeng";

interface ReqBody {
  mode: JimengVideoMode;
  prompt: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
  duration?: number;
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

    const result = await callJimengVideoApi({
      mode: body.mode,
      prompt: body.prompt.trim(),
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      cameraScript: body.cameraScript?.trim(),
      duration: body.duration,
    });

    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "调用即梦视频接口失败";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
