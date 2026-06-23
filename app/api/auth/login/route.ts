import { NextRequest, NextResponse } from "next/server";
import { verifyCaptcha } from "@/lib/server/captcha";
import { authenticateMember, isRemoteDatabaseConfigured } from "@/lib/server/members";
import { setSessionCookie } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const login = String(body.login || body.username || "").trim();
  const password = String(body.password || "");
  const captchaToken = String(body.captchaToken || "");
  const captchaAnswer = String(body.captchaAnswer || "");

  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ error: "远程数据库未配置，请先设置 DATABASE_URL。" }, { status: 503 });
  }
  if (!verifyCaptcha(captchaToken, captchaAnswer)) {
    return NextResponse.json({ error: "验证码错误或已过期。" }, { status: 400 });
  }

  try {
    const user = await authenticateMember(login, password);
    if (!user) {
      return NextResponse.json({ error: "用户名、邮箱或密码不正确，或者账号已被停用。" }, { status: 401 });
    }

    setSessionCookie(user.id);
    return NextResponse.json({ user });
  } catch (error) {
    console.error("Login failed:", error);
    const rawMessage = error instanceof Error ? error.message : "";
    const message = rawMessage.includes("permission denied")
      ? "数据库权限不足，请检查 PostgreSQL 授权。"
      : rawMessage.includes("does not exist")
        ? "数据库尚未初始化，请先执行 npm run db:init。"
        : "登录失败，请稍后再试。";

    return NextResponse.json({ error: message }, { status: 400 });
  }
}
