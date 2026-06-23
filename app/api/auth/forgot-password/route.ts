import { NextRequest, NextResponse } from "next/server";
import { APP_NAME } from "@/lib/brand";
import { createPasswordReset, isRemoteDatabaseConfigured } from "@/lib/server/members";
import { sendPasswordResetMail } from "@/lib/server/mail";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ error: "远程数据库未配置，请先完成部署配置。" }, { status: 503 });
  }

  const body = await request.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "请输入有效的邮箱地址。" }, { status: 400 });
  }

  try {
    const result = await createPasswordReset(email);
    if (result) {
      await sendPasswordResetMail({
        to: result.member.email || email,
        username: result.member.username,
        token: result.token,
      });
    }
    return NextResponse.json({
      ok: true,
      message: `如果这个邮箱已经注册 ${APP_NAME}，我们已经把重置链接发过去了，请注意查收。`,
    });
  } catch (error) {
    console.error("Forgot password failed:", error);
    return NextResponse.json({ error: "发送重置邮件失败，请稍后再试。" }, { status: 500 });
  }
}
