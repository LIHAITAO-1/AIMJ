import { NextRequest, NextResponse } from "next/server";
import { fetchMiniMaxH3Output } from "@/lib/minimax-h3";

export async function GET(req: NextRequest) {
  const taskId = req.nextUrl.searchParams.get("taskId")?.trim();
  const filename = req.nextUrl.searchParams.get("filename") || "";
  const subfolder = req.nextUrl.searchParams.get("subfolder") || "";
  const type = req.nextUrl.searchParams.get("type") || "output";
  if (!taskId || !filename || filename.includes("..") || filename.includes("/")) {
    return NextResponse.json({ ok: false, error: "无效的视频文件" }, { status: 400 });
  }
  try {
    const upstream = await fetchMiniMaxH3Output(taskId, filename, subfolder, type, req.headers.get("range"));
    if (!upstream.ok || !upstream.body) return NextResponse.json({ ok: false, error: "视频文件暂不可用" }, { status: 404 });
    const headers = new Headers({
      "Content-Type": upstream.headers.get("content-type") || "video/mp4",
      "Content-Disposition": `inline; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "public, max-age=3600",
      "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
    });
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "视频下载失败" }, { status: 502 });
  }
}
