import { NextRequest, NextResponse } from "next/server";
import { requireSignedInMember } from "@/lib/server/access";
import { cancelFlashVSR } from "@/lib/flashvsr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 校验任务归属后才发送取消指令。
export async function POST(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const body = await request.json().catch(() => ({})) as { taskToken?: unknown };
  const token = typeof body.taskToken === "string" ? body.taskToken : "";
  if (!token || token.length > 2048) return NextResponse.json({ ok: false, error: "Missing task token" }, { status: 400 });
  try {
    await cancelFlashVSR(token, member.id);
    return NextResponse.json({ ok: true, status: "cancelled" });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 800) : "FlashVSR cancellation failed" }, { status: 400 });
  }
}
