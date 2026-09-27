import { NextRequest, NextResponse } from "next/server";
import { requireSignedInMember } from "@/lib/server/access";
import { queryFlashVSR } from "@/lib/flashvsr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 使用与账号绑定的任务令牌查询，不接受裸 prompt_id。
export async function GET(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const taskToken = request.nextUrl.searchParams.get("token") || "";
  if (!taskToken || taskToken.length > 2048) return NextResponse.json({ ok: false, error: "Missing task token" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await queryFlashVSR(taskToken, member.id)) });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 1000) : "FlashVSR status query failed" }, { status: 400 });
  }
}
