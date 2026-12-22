import { NextResponse } from "next/server";
import { getPool } from "@/lib/server/members";
import { queueProject, workerStep } from "@/lib/server/video-queue";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "不允许跨站请求" }, { status: 403 });
  const body = await req.json().catch(() => null);
  const token = process.env.AUTO_VIDEO_WORKER_TOKEN?.trim();
  if (!token)
    return NextResponse.json(
      { error: "后台视频队列未配置，请设置 AUTO_VIDEO_WORKER_TOKEN 并启动 worker" },
      { status: 503 },
    );
  try {
    if (body?.action === "tick") {
      if (req.headers.get("x-auto-video-worker") !== token)
        return NextResponse.json({ error: "无权执行此操作" }, { status: 403 });
      return NextResponse.json({ active: await workerStep(getPool()) });
    }
    if (
      !["status", "start", "cancel"].includes(body?.action) ||
      typeof body.workspaceKey !== "string" ||
      typeof body.projectId !== "string"
    )
      return NextResponse.json({ error: "参数不完整" }, { status: 400 });
    return NextResponse.json(
      await queueProject(getPool(), body.workspaceKey, body.projectId, body.action, body.all === true),
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error && /[一-龥]/.test(error.message)
            ? error.message
            : "队列暂不可用，请检查数据库与 worker",
      },
      { status: 409 },
    );
  }
}
