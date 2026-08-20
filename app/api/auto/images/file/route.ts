import { NextRequest, NextResponse } from "next/server";
import { fetchZealmanImageOutput } from "@/lib/minimax-h3-zealman";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const taskId = request.nextUrl.searchParams.get("taskId")?.trim() || "";
  const filename = request.nextUrl.searchParams.get("filename") || "";
  const subfolder = request.nextUrl.searchParams.get("subfolder") || "";
  const type = request.nextUrl.searchParams.get("type") || "output";
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(taskId) || !filename || filename.includes("..") || filename.includes("/") || filename.includes("\\") || subfolder.includes("..") || subfolder.startsWith("/")) {
    return NextResponse.json({ ok: false, error: "无效的图片文件参数" }, { status: 400 });
  }

  try {
    const upstream = await fetchZealmanImageOutput(taskId, filename, subfolder, type);
    if (!upstream.ok || !upstream.body) return NextResponse.json({ ok: false, error: "图片文件暂不可用" }, { status: 404 });
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "image/png",
        "Content-Disposition": `inline; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 1000) : "图片文件读取失败" }, { status: 502 });
  }
}
