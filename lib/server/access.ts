import { NextResponse } from "next/server";
import { getMemberById, getAdminEmail } from "@/lib/server/members";
import { getSessionUserId } from "@/lib/server/session";
import type { MemberProfile } from "@/lib/types";

export async function requireSignedInMember(): Promise<MemberProfile | NextResponse> {
  const userId = getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "请先登录后再继续。" }, { status: 401 });
  }

  const member = await getMemberById(userId);
  if (!member || member.status !== "active") {
    return NextResponse.json({ error: "当前账号不可用，请重新登录。" }, { status: 401 });
  }

  return member;
}

export async function requireAdminMember(): Promise<MemberProfile | NextResponse> {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const adminEmail = getAdminEmail();
  const normalizedEmail = (member.email || "").toLowerCase();
  const normalizedUsername = (member.username || "").toLowerCase();
  if (!member.isAdmin && normalizedEmail !== adminEmail && normalizedUsername !== adminEmail) {
    return NextResponse.json({ error: "你没有后台访问权限。" }, { status: 403 });
  }

  return member;
}
