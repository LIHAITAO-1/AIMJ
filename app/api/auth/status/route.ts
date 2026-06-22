import { NextResponse } from "next/server";
import { isRemoteDatabaseConfigured } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({
      remoteConfigured: false,
      message: "远程数据库未配置，请在 .env.local 中填写 DATABASE_URL 和 AUTH_SECRET。",
    });
  }

  return NextResponse.json({
    remoteConfigured: true,
    message: "远程数据库已连接配置。",
  });
}
