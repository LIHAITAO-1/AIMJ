import { NextRequest, NextResponse } from "next/server";
import { requireSignedInMember } from "@/lib/server/access";
import { submitFlashVSR, type FlashVSRMode, type FlashVSRScale } from "@/lib/flashvsr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 仅允许已登录会员提交，并将上传请求体流式转发到 5090。
export async function POST(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  if (request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ ok: false, error: "Invalid request origin" }, { status: 403 });
  const mode = request.nextUrl.searchParams.get("mode");
  const scaleValue = Number(request.nextUrl.searchParams.get("scale"));
  const contentType = request.headers.get("content-type") || "";
  if (mode !== "tiny" && mode !== "full") return NextResponse.json({ ok: false, error: "Invalid FlashVSR mode" }, { status: 400 });
  if (scaleValue !== 2 && scaleValue !== 4 && scaleValue !== 6) return NextResponse.json({ ok: false, error: "Invalid FlashVSR scale" }, { status: 400 });
  if (!request.body) return NextResponse.json({ ok: false, error: "Video upload body is empty" }, { status: 400 });
  const maxBytes = Math.max(20 * 1024 * 1024, Number(process.env.FLASHVSR_MAX_UPLOAD_BYTES) || 1024 * 1024 * 1024);
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > maxBytes) return NextResponse.json({ ok: false, error: `Video exceeds the upload limit (${Math.floor(maxBytes / 1024 / 1024)} MB)` }, { status: 413 });
  try {
    const result = await submitFlashVSR({ requestBody: request.body, contentType, mode: mode as FlashVSRMode, scale: scaleValue as FlashVSRScale, userId: member.id });
    return NextResponse.json({ ok: true, status: "processing", taskToken: result.taskToken });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1400) : "FlashVSR submission failed";
    console.error("FlashVSR submit failed", { message });
    return NextResponse.json({ ok: false, error: message }, { status: /upload limit|\u4e0a\u4f20\u9650\u5236/i.test(message) ? 413 : 502 });
  }
}
