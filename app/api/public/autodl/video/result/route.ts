import { NextRequest, NextResponse } from "next/server";
import { queryAutoDLVideo } from "@/lib/autodl-comfyui";
import { persistAutoDLVideoOutput } from "@/lib/server/autodl-video-storage";

// 查询成功后优先转存视频，未配置 Blob 时返回本地代理地址。
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { taskId?: string };
    const taskId = body.taskId?.trim();
    if (!taskId || !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
      return NextResponse.json({ ok: false, error: "缺少有效任务 ID" }, { status: 400 });
    }
    const result = await queryAutoDLVideo(taskId);
    if (result.status === "failed") {
      return NextResponse.json({ ok: true, status: "failed", error: result.error, result: result.raw });
    }
    if (result.status === "processing") {
      return NextResponse.json({ ok: true, status: "processing", result: result.raw });
    }

    let videoUrl = `/api/public/autodl/video/file?taskId=${encodeURIComponent(taskId)}`;
    if (result.sourceUrl && process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
      try {
        videoUrl = await persistAutoDLVideoOutput(result.sourceUrl, taskId);
      } catch (error) {
        console.error("Persist AutoDL video failed:", error);
      }
    }
    return NextResponse.json({ ok: true, status: "ready", videoUrl, result: result.raw });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "AutoDL 视频结果查询失败" },
      { status: 502 },
    );
  }
}
