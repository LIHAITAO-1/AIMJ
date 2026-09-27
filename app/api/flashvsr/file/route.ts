import { NextRequest, NextResponse } from "next/server";
import { requireSignedInMember } from "@/lib/server/access";
import { fetchFlashVSRFile } from "@/lib/flashvsr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 只代理签名令牌指定的任务输出文件。
export async function GET(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const token = request.nextUrl.searchParams.get("token") || "";
  if (!token || token.length > 2048) return NextResponse.json({ ok: false, error: "Missing file token" }, { status: 400 });
  try {
    const upstream = await fetchFlashVSRFile(token, member.id);
    if (!upstream.ok || !upstream.body) return NextResponse.json({ ok: false, error: "FlashVSR output is no longer available" }, { status: upstream.status === 404 ? 404 : 502 });
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "video/mp4",
        "Content-Disposition": "inline; filename=flashvsr-output.mp4",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 800) : "FlashVSR output fetch failed" }, { status: 400 });
  }
}
