import { NextRequest, NextResponse } from "next/server";
import { requireAdminMember } from "@/lib/server/access";
import { confirmRechargeOrder, listRechargeOrders } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireAdminMember();
  if (admin instanceof NextResponse) return admin;

  const orders = await listRechargeOrders();
  return NextResponse.json({ orders });
}

export async function PATCH(request: NextRequest) {
  const admin = await requireAdminMember();
  if (admin instanceof NextResponse) return admin;

  const body = await request.json().catch(() => ({}));
  const orderId = String(body.orderId || "");
  const action = String(body.action || "");
  if (!orderId) {
    return NextResponse.json({ error: "缺少订单 ID。" }, { status: 400 });
  }
  if (action !== "confirm") {
    return NextResponse.json({ error: "不支持的后台订单操作。" }, { status: 400 });
  }

  try {
    const member = await confirmRechargeOrder(orderId, admin);
    return NextResponse.json({ member });
  } catch (error) {
    console.error("Admin confirm order failed:", error);
    return NextResponse.json({ error: "确认到账失败，请稍后重试。" }, { status: 400 });
  }
}
