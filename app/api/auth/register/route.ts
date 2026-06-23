import { NextRequest, NextResponse } from "next/server";
import { verifyCaptcha } from "@/lib/server/captcha";
import { createMember, isRemoteDatabaseConfigured } from "@/lib/server/members";
import { setSessionCookie } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const username = String(body.username || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const captchaToken = String(body.captchaToken || "");
  const captchaAnswer = String(body.captchaAnswer || "");

  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ error: "远程数据库未配置，请先设置 DATABASE_URL。" }, { status: 503 });
  }
  if (!verifyCaptcha(captchaToken, captchaAnswer)) {
    return NextResponse.json({ error: "验证码错误或已过期。" }, { status: 400 });
  }
  if (username.length < 3 || username.length > 32) {
    return NextResponse.json({ error: "用户名长度需要在 3 到 32 个字符之间。" }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "请输入有效的邮箱地址。" }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "密码至少需要 8 位。" }, { status: 400 });
  }

  try {
    const user = await createMember(username, email, password);
    setSessionCookie(user.id);
    return NextResponse.json({ user });
  } catch (error) {
    console.error("Register failed:", error);
    const rawMessage = error instanceof Error ? error.message : "";
    const message = rawMessage.includes("duplicate")
      ? "用户名或邮箱已存在。"
      : rawMessage.includes("permission denied")
        ? "数据库权限不足，请检查 PostgreSQL 授权。"
        : rawMessage.includes("does not exist")
          ? "数据库尚未初始化，请先执行 npm run db:init。"
          : "注册失败，请稍后再试。";

    return NextResponse.json({ error: message }, { status: 400 });
  }
}
