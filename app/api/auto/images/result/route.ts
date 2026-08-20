import { NextRequest, NextResponse } from "next/server";
import { queryZealmanImageResult, releaseZealmanMemory } from "@/lib/minimax-h3-zealman";
import { persistAutoImageOutput } from "@/lib/server/auto-image-storage";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { taskId?: string };
  const taskId = body.taskId?.trim();
  if (!taskId || !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
    return NextResponse.json({ ok: false, error: "缺少有效的图片任务 ID" }, { status: 400 });
  }

  try {
    const result = await queryZealmanImageResult(taskId);
    if (result.failed) return NextResponse.json({ ok: true, status: "failed", error: result.failMessage || "图片生成失败" });
    if (!result.filename) return NextResponse.json({ ok: true, status: "processing" });
    // 任务结果返回前先复制到持久化存储，数据库不会再保存会失效的任务代理地址。
    let imageUrl: string;
    try {
      imageUrl = await persistAutoImageOutput({
        taskId,
        filename: result.filename,
        subfolder: result.subfolder,
        type: result.type,
        sourceUrl: result.sourceUrl,
      });
    } finally {
      // 只有图片读取和 Blob 写入完成后才释放工作流资源。
      await releaseZealmanMemory();
    }
    return NextResponse.json({
      ok: true,
      status: "ready",
      imageUrl,
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 1000) : "图片结果查询失败" }, { status: 502 });
  }
}
