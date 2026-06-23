import type { PaymentOrder, PaymentProvider, RechargeTier, User } from "./types";

const POINTS_PER_YUAN = 100;

export const RECHARGE_TIERS: RechargeTier[] = [
  createTier("starter-100", 100, 0, "标准兑换", "入门"),
  createTier("growth-500", 500, 0.05, "赠送 5%", "热销"),
  createTier("pro-1000", 1000, 0.1, "赠送 10%", "推荐"),
  createTier("studio-5000", 5000, 0.15, "赠送 15%", "团队"),
  createTier("enterprise-10000", 10000, 0.2, "赠送 20%", "旗舰"),
];

export const PAYMENT_PROVIDER_LABELS: Record<PaymentProvider, string> = {
  alipay: "支付宝",
  wechat: "微信支付",
};

export function getUserPointsBalance(user: Pick<User, "pointsBalance">): number {
  return user.pointsBalance ?? 0;
}

export function formatCny(cents: number): string {
  return `¥${(cents / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPoints(points: number): string {
  return points.toLocaleString("zh-CN");
}

export async function createRechargeOrder(
  _user: User,
  tierId: string,
  provider: PaymentProvider,
): Promise<PaymentOrder> {
  const response = await fetch("/api/billing/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tierId, provider }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.error || "创建充值订单失败"));
  return data.order as PaymentOrder;
}

export async function submitRechargeOrder(orderId: string, receiptNote?: string): Promise<PaymentOrder> {
  const response = await fetch("/api/billing/orders", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, action: "submit", receiptNote }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.error || "提交支付凭证失败"));
  return data.order as PaymentOrder;
}

export async function completeRechargeOrder(orderId: string): Promise<User> {
  const response = await fetch("/api/admin/orders", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, action: "confirm" }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.error || "确认到账失败"));
  return data.member as User;
}

export async function cancelRechargeOrder(orderId: string): Promise<void> {
  const response = await fetch("/api/billing/orders", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, action: "cancel" }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.error || "取消订单失败"));
}

function createTier(
  id: string,
  amountYuan: number,
  bonusRate: number,
  discountLabel: string,
  badge?: string,
): RechargeTier {
  const basePoints = amountYuan * POINTS_PER_YUAN;
  const bonusPoints = Math.round(basePoints * bonusRate);
  return {
    id,
    amountYuan,
    amountCents: amountYuan * 100,
    basePoints,
    bonusPoints,
    totalPoints: basePoints + bonusPoints,
    discountLabel,
    badge,
  };
}
