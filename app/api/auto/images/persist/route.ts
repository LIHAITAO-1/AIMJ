import { NextRequest, NextResponse } from "next/server";
import { releaseZealmanMemory } from "@/lib/minimax-h3-zealman";
import { persistAutoImageOutput } from "@/lib/server/auto-image-storage";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
  const filename = typeof body.filename === "string" ? body.filename : "";
  const subfolder = typeof body.subfolder === "string" ? body.subfolder : "";
  const type = typeof body.type === "string" ? body.type : "output";
  if (
    !/^[A-Za-z0-9_-]{1,200}$/.test(taskId)
    || !filename
    || filename.includes("..")
    || filename.includes("/")
    || filename.includes("\\")
    || subfolder.includes("..")
    || subfolder.startsWith("/")
  ) {
    return NextResponse.json({ ok: false, error: "无效的图片持久化参数" }, { status: 400 });
  }

  try {
    let url: string;
    try {
      url = await persistAutoImageOutput({ taskId, filename, subfolder, type });
    } finally {
      // 旧地址迁移完成后再释放资源，避免迁移过程读取不到原文件。
      await releaseZealmanMemory();
    }
    return NextResponse.json({ ok: true, url });
  } catch (error) {
    console.error("Persist Auto image failed:", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message.slice(0, 1000) : "图片持久化失败" },
      { status: 502 },
    );
  }
}
