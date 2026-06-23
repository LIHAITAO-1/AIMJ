import { NextRequest, NextResponse } from "next/server";
import {
  consumePasswordResetToken,
  isRemoteDatabaseConfigured,
  validatePasswordResetToken,
} from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ valid: false }, { status: 503 });
  }

  const token = request.nextUrl.searchParams.get("token") || "";
  const member = token ? await validatePasswordResetToken(token) : null;
  return NextResponse.json({ valid: Boolean(member), username: member?.username || null });
}

export async function POST(request: NextRequest) {
  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ error: "远程数据库未配置，请先完成部署配置。" }, { status: 503 });
  }

  const body = await request.json().catch(() => ({}));
  const token = String(body.token || "").trim();
  const password = String(body.password || "");
  if (!token) {
    return NextResponse.json({ error: "缺少重置令牌。" }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "密码至少需要 8 位。" }, { status: 400 });
  }

  try {
    const user = await consumePasswordResetToken(token, password);
    if (!user) {
      return NextResponse.json({ error: "重置链接无效、已过期，或者已经被使用过。" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, message: "密码已经重置完成，请使用新密码登录。" });
  } catch (error) {
    console.error("Reset password failed:", error);
    return NextResponse.json({ error: "重置密码失败，请稍后再试。" }, { status: 500 });
  }
}
