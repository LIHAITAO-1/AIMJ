import { NextRequest, NextResponse } from "next/server";
import { allowedArtifact, workerFetch } from "@/lib/server/blender-worker";
import { requireSignedInMember } from "@/lib/server/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const taskId = request.nextUrl.searchParams.get("taskId") || "";
  const name = request.nextUrl.searchParams.get("name") || "";
  if (!/^[a-f0-9]{32}$/.test(taskId) || !allowedArtifact(name)) return NextResponse.json({ ok: false, error: "无效的结果文件" }, { status: 400 });
  try {
    const range = request.headers.get("range");
    const upstream = await workerFetch(`/jobs/${taskId}/files/${name}`, { headers: range ? { Range: range } : undefined, signal: AbortSignal.timeout(10 * 60_000) });
    if (!upstream.ok || !upstream.body) return NextResponse.json({ ok: false, error: "文件尚未就绪或已过期" }, { status: upstream.status || 404 });
    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
    headers.set("Content-Disposition", name === "whiteblock-video.mp4" && request.nextUrl.searchParams.get("inline") === "1" ? `inline; filename="${name}"` : `attachment; filename="${name}"`);
    for (const header of ["Content-Range", "Accept-Ranges"]) { const value = upstream.headers.get(header); if (value) headers.set(header, value); }
    const size = upstream.headers.get("content-length"); if (size) headers.set("Content-Length", size);
    headers.set("Cache-Control", "private, max-age=3600");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "结果文件下载失败" }, { status: 502 });
  }
}
