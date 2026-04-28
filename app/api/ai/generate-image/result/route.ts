import { NextRequest, NextResponse } from "next/server";
import { JimengImagePollKind, pollJimengImageTaskOnce } from "@/lib/jimeng-image";

interface ReqBody {
  taskId: string;
  pollKind: JimengImagePollKind;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ReqBody;
    const taskId = body?.taskId?.trim();
    const pollKind = body?.pollKind;
    if (!taskId) {
      return NextResponse.json({ ok: false, error: "缺少 taskId" }, { status: 400 });
    }
    if (pollKind !== "t2i" && pollKind !== "i2i") {
      return NextResponse.json({ ok: false, error: "pollKind 须为 t2i 或 i2i" }, { status: 400 });
    }

    const result = await pollJimengImageTaskOnce(taskId, pollKind);
    if (result.failMessage) {
      return NextResponse.json({
        ok: true,
        status: "failed",
        error: result.failMessage,
        result: result.raw,
      });
    }
    if (result.imageUrl) {
      return NextResponse.json({
        ok: true,
        status: "ready",
        imageUrl: result.imageUrl,
        result: result.raw,
      });
    }
    return NextResponse.json({
      ok: true,
      status: "processing",
      result: result.raw,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "查询即梦图像结果失败";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
