import { NextResponse } from "next/server";
import { getMemberById, isRemoteDatabaseConfigured } from "@/lib/server/members";
import { clearSessionCookie, getSessionUserId } from "@/lib/server/session";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isRemoteDatabaseConfigured()) {
    return NextResponse.json({ error: "远程数据库未配置，请设置 DATABASE_URL" }, { status: 503 });
  }

  const userId = getSessionUserId();
  if (!userId) {
    return NextResponse.json({ user: null }, { status: 401 });
  }

  const user = await getMemberById(userId);
  if (!user || user.status === "disabled") {
    clearSessionCookie();
    return NextResponse.json({ user: null }, { status: 401 });
  }

  return NextResponse.json({ user });
}
