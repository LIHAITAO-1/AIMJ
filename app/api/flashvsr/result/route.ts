import { NextRequest, NextResponse } from "next/server";
import { queryFlashVSR } from "@/lib/flashvsr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 不要求登录，但状态查询仍需有效的短期签名任务令牌。
export async function GET(request: NextRequest) {
  const taskToken = request.nextUrl.searchParams.get("token") || "";
  if (!taskToken || taskToken.length > 2048) return NextResponse.json({ ok: false, error: "Missing task token" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await queryFlashVSR(taskToken)) });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message.slice(0, 1000) : "FlashVSR status query failed" }, { status: 400 });
  }
}
