import { NextRequest, NextResponse } from "next/server";
import { requireAdminMember } from "@/lib/server/access";
import { listMembers, updateMember } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireAdminMember();
  if (admin instanceof NextResponse) return admin;

  const members = await listMembers();
  return NextResponse.json({ members });
}

export async function PATCH(request: NextRequest) {
  const admin = await requireAdminMember();
  if (admin instanceof NextResponse) return admin;

  const body = await request.json().catch(() => ({}));
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "缺少成员 ID。" }, { status: 400 });
  if (id === admin.id && body.status === "disabled") {
    return NextResponse.json({ error: "不能停用当前管理员账号。" }, { status: 400 });
  }

  const updated = await updateMember(id, {
    email: typeof body.email === "string" ? body.email : undefined,
    status: body.status === "active" || body.status === "disabled" ? body.status : undefined,
    pointsBalance: Number.isFinite(body.pointsBalance) ? Math.max(0, Math.floor(body.pointsBalance)) : undefined,
    totalBonusPoints: Number.isFinite(body.totalBonusPoints)
      ? Math.max(0, Math.floor(body.totalBonusPoints))
      : undefined,
    totalRechargedCents: Number.isFinite(body.totalRechargedCents)
      ? Math.max(0, Math.floor(body.totalRechargedCents))
      : undefined,
    password: typeof body.password === "string" && body.password.length >= 8 ? body.password : undefined,
  });

  return NextResponse.json({ member: updated });
}
