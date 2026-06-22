import { NextRequest, NextResponse } from "next/server";
import { getMemberById, listMembers, updateMember } from "@/lib/server/members";
import { getSessionUserId } from "@/lib/server/session";
import type { MemberProfile } from "@/lib/types";

export const dynamic = "force-dynamic";

async function requireAdmin(): Promise<MemberProfile | NextResponse> {
  const userId = getSessionUserId();
  if (!userId) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const user = await getMemberById(userId);
  if (!user || !user.isAdmin || user.status !== "active") {
    return NextResponse.json({ error: "无管理权限" }, { status: 403 });
  }

  return user;
}

export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const members = await listMembers();
  return NextResponse.json({ members });
}

export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const body = await request.json().catch(() => ({}));
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "缺少成员 ID" }, { status: 400 });
  if (id === admin.id && (body.isAdmin === false || body.status === "disabled")) {
    return NextResponse.json({ error: "不能移除或停用当前管理员账号" }, { status: 400 });
  }

  const updated = await updateMember(id, {
    isAdmin: typeof body.isAdmin === "boolean" ? body.isAdmin : undefined,
    status: body.status === "active" || body.status === "disabled" ? body.status : undefined,
    pointsBalance: Number.isFinite(body.pointsBalance) ? Math.max(0, Math.floor(body.pointsBalance)) : undefined,
    totalBonusPoints: Number.isFinite(body.totalBonusPoints) ? Math.max(0, Math.floor(body.totalBonusPoints)) : undefined,
  });

  return NextResponse.json({ member: updated });
}
