import { db } from './db';
import type {
  PaymentOrder,
  PaymentProvider,
  PointTransaction,
  RechargeTier,
  User,
} from './types';

const POINTS_PER_YUAN = 100;

export const RECHARGE_TIERS: RechargeTier[] = [
  createTier('starter-100', 100, 0, '标准兑换', '入门'),
  createTier('growth-500', 500, 0.05, '赠送 5%', '热选'),
  createTier('pro-1000', 1000, 0.1, '赠送 10%', '推荐'),
  createTier('studio-5000', 5000, 0.15, '赠送 15%', '团队'),
  createTier('enterprise-10000', 10000, 0.2, '赠送 20%', '旗舰'),
];

export const PAYMENT_PROVIDER_LABELS: Record<PaymentProvider, string> = {
  alipay: '支付宝',
  wechat: '微信支付',
};

export function getUserPointsBalance(user: Pick<User, 'pointsBalance'>): number {
  return user.pointsBalance ?? 0;
}

export function formatCny(cents: number): string {
  return `¥${(cents / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPoints(points: number): string {
  return points.toLocaleString('zh-CN');
}

export async function createRechargeOrder(
  user: User,
  tierId: string,
  provider: PaymentProvider,
): Promise<PaymentOrder> {
  const tier = RECHARGE_TIERS.find((item) => item.id === tierId);
  if (!tier) throw new Error('未找到充值档位');

  const localUser = await ensureLocalRechargeUser(user);
  const now = new Date().toISOString();
  const order: PaymentOrder = {
    id: crypto.randomUUID(),
    userId: localUser.id,
    tierId,
    provider,
    amountCents: tier.amountCents,
    basePoints: tier.basePoints,
    bonusPoints: tier.bonusPoints,
    totalPoints: tier.totalPoints,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  await db.paymentOrders.add(order);
  return order;
}

export async function ensureLocalRechargeUser(user: User): Promise<User> {
  const existing = await db.users.get(user.id);
  const now = new Date().toISOString();
  const localUser: User = {
    ...(existing ?? user),
    id: user.id,
    username: user.username,
    passwordHash: existing?.passwordHash ?? user.passwordHash ?? '',
    isAdmin: user.isAdmin ?? existing?.isAdmin ?? false,
    status: user.status ?? existing?.status,
    pointsBalance: existing?.pointsBalance ?? user.pointsBalance ?? 0,
    totalRechargedCents: existing?.totalRechargedCents ?? user.totalRechargedCents ?? 0,
    totalBonusPoints: existing?.totalBonusPoints ?? user.totalBonusPoints ?? 0,
    lastLoginAt: user.lastLoginAt ?? existing?.lastLoginAt,
    createdAt: existing?.createdAt ?? user.createdAt ?? now,
    updatedAt: user.updatedAt ?? existing?.updatedAt ?? now,
  };
  await db.users.put(localUser);
  return localUser;
}

export async function completeRechargeOrder(orderId: string): Promise<User> {
  const now = new Date().toISOString();
  let updatedUser: User | undefined;

  await db.transaction('rw', db.paymentOrders, db.pointTransactions, db.users, async () => {
    const order = await db.paymentOrders.get(orderId);
    if (!order) throw new Error('订单不存在');

    const user = await db.users.get(order.userId);
    if (!user) throw new Error('用户不存在');

    if (order.status === 'paid') {
      updatedUser = user;
      return;
    }

    const balanceAfter = (user.pointsBalance ?? 0) + order.totalPoints;
    const nextUser: User = {
      ...user,
      pointsBalance: balanceAfter,
      totalRechargedCents: (user.totalRechargedCents ?? 0) + order.amountCents,
      totalBonusPoints: (user.totalBonusPoints ?? 0) + order.bonusPoints,
      updatedAt: now,
    };
    const transaction: PointTransaction = {
      id: crypto.randomUUID(),
      userId: order.userId,
      type: 'recharge',
      points: order.totalPoints,
      balanceAfter,
      title: `${PAYMENT_PROVIDER_LABELS[order.provider]}充值`,
      note: `${formatCny(order.amountCents)} 充值，基础 ${formatPoints(order.basePoints)} 积分，赠送 ${formatPoints(order.bonusPoints)} 积分`,
      paymentOrderId: order.id,
      createdAt: now,
    };

    await db.paymentOrders.update(order.id, {
      status: 'paid',
      paidAt: now,
      updatedAt: now,
    });
    await db.users.put(nextUser);
    await db.pointTransactions.add(transaction);
    updatedUser = nextUser;
  });

  if (!updatedUser) throw new Error('充值到账失败');
  return updatedUser;
}

export async function cancelRechargeOrder(orderId: string): Promise<void> {
  await db.paymentOrders.update(orderId, {
    status: 'cancelled',
    updatedAt: new Date().toISOString(),
  });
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
