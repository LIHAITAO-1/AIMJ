import { NextRequest, NextResponse } from "next/server";
import { fetchMiniMaxH3Output } from "@/lib/minimax-h3";
import { requireSignedInMember } from "@/lib/server/access";

export async function GET(req: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const taskId = req.nextUrl.searchParams.get("taskId")?.trim();
  const filename = req.nextUrl.searchParams.get("filename") || "";
  const subfolder = req.nextUrl.searchParams.get("subfolder") || "";
  const type = req.nextUrl.searchParams.get("type") || "output";
  if (!taskId || !filename || filename.includes("..") || filename.includes("/")) {
    return NextResponse.json({ ok: false, error: "无效的 H3 输出文件" }, { status: 400 });
  }
  try {
    const upstream = await fetchMiniMaxH3Output(taskId, filename, subfolder, type);
    if (!upstream.ok || !upstream.body) return NextResponse.json({ ok: false, error: "H3 输出文件不可用" }, { status: 404 });
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "video/mp4",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "H3 输出下载失败" }, { status: 502 });
  }
}
