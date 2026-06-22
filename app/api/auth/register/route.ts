import { NextRequest, NextResponse } from "next/server";
import { verifyCaptcha } from "@/lib/server/captcha";
import { createMember, isRemoteDatabaseConfigured } from "@/lib/server/members";
import { setSessionCookie } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  const captchaToken = String(body.captchaToken || "");
  const captchaAnswer = String(body.captchaAnswer || "");

  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ error: "远程数据库未配置，请设置 DATABASE_URL" }, { status: 503 });
  }
  if (!verifyCaptcha(captchaToken, captchaAnswer)) {
    return NextResponse.json({ error: "验证码错误或已过期" }, { status: 400 });
  }
  if (username.length < 3 || username.length > 32) {
    return NextResponse.json({ error: "用户名需为 3-32 个字符" }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "密码至少 8 位" }, { status: 400 });
  }

  try {
    const user = await createMember(username, password);
    setSessionCookie(user.id);
    return NextResponse.json({ user });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("duplicate")
      ? "用户名已存在"
      : "注册失败，请稍后再试";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
