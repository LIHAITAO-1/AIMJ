import { NextRequest, NextResponse } from "next/server";
import { PERSONAL_ALIPAY_QR } from "@/lib/brand";
import { RECHARGE_TIERS } from "@/lib/recharge";
import { requireSignedInMember } from "@/lib/server/access";
import { sendRechargeOrderCreatedMail, sendRechargeOrderSubmittedMail } from "@/lib/server/mail";
import {
  cancelRechargeOrder,
  createRechargeOrder,
  listRechargeOrdersForMember,
  submitRechargeOrder,
} from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const orders = await listRechargeOrdersForMember(member.id);
  return NextResponse.json({ orders });
}

export async function POST(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const body = await request.json().catch(() => ({}));
  const tierId = String(body.tierId || "");
  const provider = body.provider === "wechat" ? "wechat" : "alipay";
  const tier = RECHARGE_TIERS.find((item) => item.id === tierId);
  if (!tier) {
    return NextResponse.json({ error: "未找到对应的充值档位。" }, { status: 400 });
  }

  const order = await createRechargeOrder({
    member,
    tierId: tier.id,
    provider,
    amountCents: tier.amountCents,
    basePoints: tier.basePoints,
    bonusPoints: tier.bonusPoints,
    totalPoints: tier.totalPoints,
    qrImageUrl: provider === "alipay" ? PERSONAL_ALIPAY_QR : undefined,
  });

  sendRechargeOrderCreatedMail({
    order,
    username: member.username,
    email: member.email,
  }).catch((error) => {
    console.error("Failed to send recharge order created mail:", error);
  });

  return NextResponse.json({ order });
}

export async function PATCH(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const body = await request.json().catch(() => ({}));
  const orderId = String(body.orderId || "");
  const action = String(body.action || "");
  if (!orderId) {
    return NextResponse.json({ error: "缺少订单 ID。" }, { status: 400 });
  }

  try {
    if (action === "submit") {
      const order = await submitRechargeOrder(orderId, member.id, String(body.receiptNote || ""));
      sendRechargeOrderSubmittedMail({
        order,
        username: member.username,
        email: member.email,
      }).catch((error) => {
        console.error("Failed to send recharge order submitted mail:", error);
      });
      return NextResponse.json({ order });
    }
    if (action === "cancel") {
      const order = await cancelRechargeOrder(orderId, member.id);
      return NextResponse.json({ order });
    }
    return NextResponse.json({ error: "不支持的订单操作。" }, { status: 400 });
  } catch (error) {
    console.error("Billing order update failed:", error);
    return NextResponse.json({ error: "订单处理失败，请稍后重试。" }, { status: 400 });
  }
}
