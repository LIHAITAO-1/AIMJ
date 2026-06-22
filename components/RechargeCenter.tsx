"use client";

import { useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { PaymentOrder, PaymentProvider, PointTransaction, User } from "@/lib/types";
import {
  PAYMENT_PROVIDER_LABELS,
  RECHARGE_TIERS,
  cancelRechargeOrder,
  completeRechargeOrder,
  createRechargeOrder,
  formatCny,
  formatPoints,
  getUserPointsBalance,
} from "@/lib/recharge";

const STATUS_LABELS: Record<PaymentOrder["status"], string> = {
  pending: "待支付",
  paid: "已到账",
  cancelled: "已取消",
};

const STATUS_CLASS: Record<PaymentOrder["status"], string> = {
  pending: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  paid: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  cancelled: "border-slate-400/20 bg-slate-400/10 text-slate-300",
};

export default function RechargeCenter({
  user,
  mode,
  onUserUpdated,
}: {
  user: User;
  mode: "billing" | "transactions";
  onUserUpdated: (user: User) => void;
}) {
  const [selectedTierId, setSelectedTierId] = useState(RECHARGE_TIERS[1]?.id ?? RECHARGE_TIERS[0].id);
  const [provider, setProvider] = useState<PaymentProvider>("alipay");
  const [pendingOrder, setPendingOrder] = useState<PaymentOrder | null>(null);
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [transactions, setTransactions] = useState<PointTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");

  const selectedTier = RECHARGE_TIERS.find((item) => item.id === selectedTierId) ?? RECHARGE_TIERS[0];

  async function refreshRecords() {
    setLoading(true);
    const [nextOrders, nextTransactions] = await Promise.all([
      db.paymentOrders.where("userId").equals(user.id).reverse().sortBy("createdAt"),
      db.pointTransactions.where("userId").equals(user.id).reverse().sortBy("createdAt"),
    ]);
    setOrders(nextOrders);
    setTransactions(nextTransactions);
    setPendingOrder(nextOrders.find((order) => order.status === "pending") ?? null);
    setLoading(false);
  }

  useEffect(() => {
    refreshRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  async function handleCreateOrder() {
    setSubmitting(true);
    setMessage("");
    try {
      const order = await createRechargeOrder(user, selectedTier.id, provider);
      setPendingOrder(order);
      await refreshRecords();
      setMessage(`已生成${PAYMENT_PROVIDER_LABELS[provider]}充值订单，请完成支付后确认到账。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "创建充值订单失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteOrder(orderId: string) {
    setSubmitting(true);
    setMessage("");
    try {
      const nextUser = await completeRechargeOrder(orderId);
      onUserUpdated(nextUser);
      setPendingOrder(null);
      await refreshRecords();
      setMessage("充值成功，积分已到账。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "充值到账失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    setSubmitting(true);
    setMessage("");
    try {
      await cancelRechargeOrder(orderId);
      setPendingOrder(null);
      await refreshRecords();
      setMessage("订单已取消。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "取消订单失败");
    } finally {
      setSubmitting(false);
    }
  }

  if (mode === "transactions") {
    return (
      <div className="space-y-5">
        <AccountSummary user={user} />
        <section className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold">积分流水</h3>
            <span className="text-xs text-[#7f93b9]">{transactions.length} 条记录</span>
          </div>
          {loading ? (
            <div className="text-sm text-[#8ba3cb]">加载中...</div>
          ) : transactions.length ? (
            <div className="space-y-2">
              {transactions.map((item) => (
                <div key={item.id} className="grid gap-3 rounded-xl border border-[#1a2744] bg-[#070f24] p-3 text-sm md:grid-cols-[1fr_140px_160px]">
                  <div>
                    <div className="font-medium text-[#f0f5ff]">{item.title}</div>
                    <div className="mt-1 text-xs text-[#7f93b9]">{item.note || "积分变动"}</div>
                  </div>
                  <div className="font-semibold text-emerald-300">+{formatPoints(item.points)} 积分</div>
                  <div className="text-xs text-[#8ba3cb]">
                    <div>{new Date(item.createdAt).toLocaleString("zh-CN")}</div>
                    <div>余额 {formatPoints(item.balanceAfter)}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState text="暂无积分流水，完成一次充值后会出现在这里。" />
          )}
        </section>
        <OrderHistory orders={orders} loading={loading} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AccountSummary user={user} />
      <section className="overflow-hidden rounded-2xl border border-[#243960] bg-[#071125]">
        <div className="bg-[radial-gradient(circle_at_20%_20%,rgba(44,166,255,0.25),transparent_32%),linear-gradient(135deg,#0d1a36,#071125_70%)] p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div>
              <div className="text-sm text-[#8ba3cb]">充值比例</div>
              <h3 className="mt-1 text-2xl font-bold text-white">100 元 = 10,000 积分，多买多送</h3>
              <p className="mt-2 text-sm text-[#9fb4df]">支持支付宝与微信支付。当前为本地订单闭环，接入正式商户号后可替换为真实支付回调。</p>
            </div>
            <div className="rounded-xl border border-[#355383] bg-[#0a1834]/80 px-4 py-3 text-sm text-[#cfe2ff]">
              当前余额 <span className="text-xl font-bold text-[#f6b04e]">{formatPoints(getUserPointsBalance(user))}</span> 积分
            </div>
          </div>
        </div>
        <div className="p-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {RECHARGE_TIERS.map((tier) => (
              <button
                key={tier.id}
                type="button"
                data-selected={selectedTierId === tier.id}
                onClick={() => setSelectedTierId(tier.id)}
                className={`relative rounded-2xl border p-4 text-left ${
                  selectedTierId === tier.id
                    ? "border-[#58c7ff] bg-[#102a52]"
                    : "border-[#1a2744] bg-[#0a1228] hover:border-[#3f66b5]"
                }`}
              >
                {tier.badge && (
                  <span className="absolute right-3 top-3 rounded-full bg-[#f6b04e] px-2 py-0.5 text-xs font-semibold text-[#1b1305]">
                    {tier.badge}
                  </span>
                )}
                <div className="text-sm text-[#8ba3cb]">充值 {tier.amountYuan} 元</div>
                <div className="mt-2 text-2xl font-black text-white">{formatPoints(tier.totalPoints)}</div>
                <div className="text-xs text-[#8ba3cb]">积分</div>
                <div className="mt-3 rounded-lg border border-[#263d66] bg-[#071125] px-2 py-1 text-xs text-[#cfe2ff]">
                  基础 {formatPoints(tier.basePoints)}
                </div>
                <div className="mt-2 text-xs text-emerald-300">
                  {tier.bonusPoints > 0 ? `额外送 ${formatPoints(tier.bonusPoints)} 积分` : "无额外赠送"}
                </div>
                <div className="mt-1 text-xs text-[#f6b04e]">{tier.discountLabel}</div>
              </button>
            ))}
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_360px]">
            <div className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-4">
              <h4 className="font-semibold">选择支付方式</h4>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {(["alipay", "wechat"] as PaymentProvider[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    data-selected={provider === item}
                    onClick={() => setProvider(item)}
                    className={`rounded-xl border p-4 text-left ${
                      provider === item ? "border-[#58c7ff] bg-[#102a52]" : "border-[#1a2744] bg-[#071125]"
                    }`}
                  >
                    <div className="text-lg font-semibold text-white">{PAYMENT_PROVIDER_LABELS[item]}</div>
                    <div className="mt-1 text-xs text-[#8ba3cb]">生成订单后展示支付确认区</div>
                  </button>
                ))}
              </div>
              <div className="mt-4 rounded-xl border border-[#263d66] bg-[#071125] p-4 text-sm text-[#cfe2ff]">
                本次充值：{formatCny(selectedTier.amountCents)}，到账 {formatPoints(selectedTier.totalPoints)} 积分。
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCreateOrder}
                className="mt-4 w-full rounded-xl bg-[#2c6cff] px-4 py-3 text-sm font-semibold text-white"
              >
                {submitting ? "处理中..." : `使用${PAYMENT_PROVIDER_LABELS[provider]}充值`}
              </button>
              {message && <div className="mt-3 text-sm text-[#9fb4df]">{message}</div>}
            </div>

            <PaymentConfirmCard
              order={pendingOrder}
              submitting={submitting}
              onComplete={handleCompleteOrder}
              onCancel={handleCancelOrder}
            />
          </div>
        </div>
      </section>
      <OrderHistory orders={orders.slice(0, 5)} loading={loading} compact />
    </div>
  );
}

function AccountSummary({ user }: { user: User }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <div className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-4">
        <div className="text-sm text-[#8ba3cb]">积分余额</div>
        <div className="mt-2 text-3xl font-black text-[#f6b04e]">{formatPoints(getUserPointsBalance(user))}</div>
      </div>
      <div className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-4">
        <div className="text-sm text-[#8ba3cb]">累计充值</div>
        <div className="mt-2 text-3xl font-black text-white">{formatCny(user.totalRechargedCents ?? 0)}</div>
      </div>
      <div className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-4">
        <div className="text-sm text-[#8ba3cb]">活动赠送</div>
        <div className="mt-2 text-3xl font-black text-emerald-300">{formatPoints(user.totalBonusPoints ?? 0)}</div>
      </div>
    </div>
  );
}

function PaymentConfirmCard({
  order,
  submitting,
  onComplete,
  onCancel,
}: {
  order: PaymentOrder | null;
  submitting: boolean;
  onComplete: (orderId: string) => void;
  onCancel: (orderId: string) => void;
}) {
  if (!order) {
    return (
      <div className="flex min-h-[250px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#2b416e] bg-[#071125] p-5 text-center">
        <div className="text-lg font-semibold text-white">等待生成支付订单</div>
        <p className="mt-2 text-sm text-[#8ba3cb]">选择档位和支付方式后，会在这里展示待支付订单。</p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-4">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold">待支付订单</h4>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_CLASS[order.status]}`}>{STATUS_LABELS[order.status]}</span>
      </div>
      <div className="mt-4 flex justify-center">
        <div className="grid h-40 w-40 grid-cols-5 gap-1 rounded-2xl border border-[#355383] bg-white p-3">
          {Array.from({ length: 25 }).map((_, index) => (
            <div
              key={index}
              className={`rounded-sm ${
                (index + order.id.length) % 3 === 0 || index % 7 === 0 ? "bg-[#071125]" : "bg-[#dbeafe]"
              }`}
            />
          ))}
        </div>
      </div>
      <div className="mt-4 space-y-2 text-sm text-[#cfe2ff]">
        <div className="flex justify-between">
          <span className="text-[#8ba3cb]">支付方式</span>
          <span>{PAYMENT_PROVIDER_LABELS[order.provider]}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#8ba3cb]">支付金额</span>
          <span>{formatCny(order.amountCents)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#8ba3cb]">到账积分</span>
          <span>{formatPoints(order.totalPoints)}</span>
        </div>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => onComplete(order.id)}
          className="rounded-xl bg-[#2c6cff] px-3 py-2 text-sm font-semibold text-white"
        >
          我已完成支付
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => onCancel(order.id)}
          className="rounded-xl border border-[#39588f] px-3 py-2 text-sm text-[#cfe2ff]"
        >
          取消订单
        </button>
      </div>
    </div>
  );
}

function OrderHistory({
  orders,
  loading,
  compact = false,
}: {
  orders: PaymentOrder[];
  loading: boolean;
  compact?: boolean;
}) {
  return (
    <section className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-lg font-semibold">{compact ? "最近订单" : "充值订单"}</h3>
        <span className="text-xs text-[#7f93b9]">{orders.length} 条记录</span>
      </div>
      {loading ? (
        <div className="text-sm text-[#8ba3cb]">加载中...</div>
      ) : orders.length ? (
        <div className="space-y-2">
          {orders.map((order) => (
            <div key={order.id} className="grid gap-3 rounded-xl border border-[#1a2744] bg-[#070f24] p-3 text-sm md:grid-cols-[1fr_120px_120px_150px]">
              <div>
                <div className="font-medium text-[#f0f5ff]">{PAYMENT_PROVIDER_LABELS[order.provider]}充值</div>
                <div className="mt-1 text-xs text-[#7f93b9]">订单号 {order.id.slice(0, 8)}</div>
              </div>
              <div className="text-[#cfe2ff]">{formatCny(order.amountCents)}</div>
              <div className="text-emerald-300">{formatPoints(order.totalPoints)} 积分</div>
              <div className="text-xs text-[#8ba3cb]">
                <span className={`mr-2 rounded-full border px-2 py-0.5 ${STATUS_CLASS[order.status]}`}>{STATUS_LABELS[order.status]}</span>
                <div className="mt-1">{new Date(order.createdAt).toLocaleString("zh-CN")}</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState text="暂无充值订单。" />
      )}
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-[#2b416e] p-5 text-sm text-[#8ba3cb]">{text}</div>;
}
