import { NextResponse } from "next/server";
import { APP_NAME } from "@/lib/brand";
import { isRemoteDatabaseConfigured } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({
      remoteConfigured: false,
      message: `远程数据库还没有配置好，请在 .env.local 中补齐 ${APP_NAME} 的 DATABASE_URL、AUTH_SECRET 和 SMTP 参数。`,
    });
  }

  return NextResponse.json({
    remoteConfigured: true,
    message: `${APP_NAME} 的远程数据库、认证和邮件链路已经配置完成。`,
  });
}
