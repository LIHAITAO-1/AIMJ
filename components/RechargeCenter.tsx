"use client";

import { useEffect, useState } from "react";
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
  submitRechargeOrder,
} from "@/lib/recharge";
import { listMyPointTransactions, listMyRechargeOrders } from "@/lib/auth";

const STATUS_LABELS: Record<PaymentOrder["status"], string> = {
  pending: "待支付",
  submitted: "待审核",
  paid: "已到账",
  cancelled: "已取消",
};

const STATUS_CLASS: Record<PaymentOrder["status"], string> = {
  pending: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  submitted: "border-sky-400/30 bg-sky-400/10 text-sky-200",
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
  const [receiptNote, setReceiptNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");

  const selectedTier = RECHARGE_TIERS.find((item) => item.id === selectedTierId) ?? RECHARGE_TIERS[0];

  async function refreshRecords() {
    setLoading(true);
    try {
      const [nextOrders, nextTransactions] = await Promise.all([listMyRechargeOrders(), listMyPointTransactions()]);
      setOrders(nextOrders);
      setTransactions(nextTransactions);
      setPendingOrder(nextOrders.find((order) => order.status === "pending" || order.status === "submitted") ?? null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshRecords();
  }, [user.id]);

  async function handleCreateOrder() {
    setSubmitting(true);
    setMessage("");
    try {
      const order = await createRechargeOrder(user, selectedTier.id, provider);
      setPendingOrder(order);
      await refreshRecords();
      setMessage(`已生成${PAYMENT_PROVIDER_LABELS[provider]}充值单，请付款后提交付款说明。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "创建充值订单失败。");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitOrder(orderId: string) {
    setSubmitting(true);
    setMessage("");
    try {
      const order = await submitRechargeOrder(orderId, receiptNote);
      setPendingOrder(order);
      await refreshRecords();
      setMessage("你的付款说明已经提交，正在等待管理员确认到账。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "提交付款说明失败。");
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
      setMessage("充值已确认到账，积分已经入账。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "确认到账失败。");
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
      setMessage(err instanceof Error ? err.message : "取消订单失败。");
    } finally {
      setSubmitting(false);
    }
  }

  if (mode === "transactions") {
    return (
      <div className="space-y-5">
        <AccountSummary user={user} />
        <section className="glass-card">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="section-kicker">Ledger</p>
              <h3 className="text-lg font-semibold text-white">积分流水</h3>
            </div>
            <span className="text-xs text-stage-soft">{transactions.length} 条记录</span>
          </div>
          {loading ? (
            <div className="text-sm text-stage-soft">正在加载...</div>
          ) : transactions.length ? (
            <div className="space-y-2">
              {transactions.map((item) => (
                <div key={item.id} className="glass-row grid gap-3 text-sm md:grid-cols-[1fr_140px_160px]">
                  <div>
                    <div className="font-medium text-white">{item.title}</div>
                    <div className="mt-1 text-xs text-stage-soft">{item.note || "积分变动记录"}</div>
                  </div>
                  <div className="font-semibold text-emerald-300">
                    {item.points > 0 ? "+" : ""}
                    {formatPoints(item.points)} 积分
                  </div>
                  <div className="text-xs text-stage-soft">
                    <div>{new Date(item.createdAt).toLocaleString("zh-CN")}</div>
                    <div>余额 {formatPoints(item.balanceAfter)}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState text="暂时还没有积分流水，完成一次充值后会展示在这里。" />
          )}
        </section>
        <OrderHistory orders={orders} loading={loading} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AccountSummary user={user} />
      <section className="glass-card overflow-hidden">
        <div className="hero-sheen rounded-[18px] p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="section-kicker">Billing</p>
              <h3 className="mt-1 text-2xl font-semibold text-white">个人收款码充值</h3>
              <p className="mt-2 max-w-2xl text-sm text-stage-soft">
                先生成充值订单，再扫码支付，然后提交付款备注。当前采用人工确认到账的过渡方案，
                后续可以切换为官方商户自动回调。
              </p>
            </div>
            <div className="glass-pill text-sm">
              当前余额
              <span className="ml-2 text-xl font-semibold text-stage-gold">
                {formatPoints(getUserPointsBalance(user))}
              </span>
              积分
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {RECHARGE_TIERS.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  data-selected={selectedTierId === tier.id}
                  onClick={() => setSelectedTierId(tier.id)}
                  className="glass-option text-left"
                >
                  {tier.badge && <span className="option-badge">{tier.badge}</span>}
                  <div className="text-sm text-stage-soft">充值 {tier.amountYuan} 元</div>
                  <div className="mt-2 text-2xl font-semibold text-white">{formatPoints(tier.totalPoints)}</div>
                  <div className="text-xs text-stage-soft">积分</div>
                  <div className="mt-3 text-xs text-stage-soft">基础 {formatPoints(tier.basePoints)}</div>
                  <div className="mt-1 text-xs text-emerald-300">
                    {tier.bonusPoints > 0 ? `赠送 ${formatPoints(tier.bonusPoints)} 积分` : "无赠送"}
                  </div>
                  <div className="mt-1 text-xs text-stage-gold">{tier.discountLabel}</div>
                </button>
              ))}
            </div>

            <div className="glass-panel">
              <h4 className="text-base font-semibold text-white">支付方式</h4>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {(["alipay", "wechat"] as PaymentProvider[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    data-selected={provider === item}
                    onClick={() => setProvider(item)}
                    className="glass-option text-left"
                  >
                    <div className="text-lg font-semibold text-white">{PAYMENT_PROVIDER_LABELS[item]}</div>
                    <div className="mt-1 text-xs text-stage-soft">
                      {item === "alipay" ? "当前可直接扫码支付" : "预留入口，后续接入"}
                    </div>
                  </button>
                ))}
              </div>
              <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-stage-soft">
                本次充值：{formatCny(selectedTier.amountCents)}，到账 {formatPoints(selectedTier.totalPoints)} 积分。
              </div>
              <button type="button" disabled={submitting} onClick={handleCreateOrder} className="btn-primary mt-4 w-full">
                {submitting ? "处理中..." : `生成${PAYMENT_PROVIDER_LABELS[provider]}充值单`}
              </button>
              {message && <div className="mt-3 text-sm text-stage-soft">{message}</div>}
            </div>
          </div>

          <PaymentConfirmCard
            order={pendingOrder}
            receiptNote={receiptNote}
            setReceiptNote={setReceiptNote}
            submitting={submitting}
            isAdmin={Boolean(user.isAdmin)}
            onSubmit={handleSubmitOrder}
            onComplete={handleCompleteOrder}
            onCancel={handleCancelOrder}
          />
        </div>
      </section>
      <OrderHistory orders={orders.slice(0, 5)} loading={loading} compact />
    </div>
  );
}

function AccountSummary({ user }: { user: User }) {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <div className="glass-panel">
        <div className="text-sm text-stage-soft">积分余额</div>
        <div className="mt-2 text-3xl font-semibold text-stage-gold">{formatPoints(getUserPointsBalance(user))}</div>
      </div>
      <div className="glass-panel">
        <div className="text-sm text-stage-soft">累计充值</div>
        <div className="mt-2 text-3xl font-semibold text-white">{formatCny(user.totalRechargedCents ?? 0)}</div>
      </div>
      <div className="glass-panel">
        <div className="text-sm text-stage-soft">赠送积分</div>
        <div className="mt-2 text-3xl font-semibold text-emerald-300">{formatPoints(user.totalBonusPoints ?? 0)}</div>
      </div>
    </div>
  );
}

function PaymentConfirmCard({
  order,
  receiptNote,
  setReceiptNote,
  submitting,
  isAdmin,
  onSubmit,
  onComplete,
  onCancel,
}: {
  order: PaymentOrder | null;
  receiptNote: string;
  setReceiptNote: (value: string) => void;
  submitting: boolean;
  isAdmin: boolean;
  onSubmit: (orderId: string) => void;
  onComplete: (orderId: string) => void;
  onCancel: (orderId: string) => void;
}) {
  if (!order) {
    return (
      <div className="glass-panel flex min-h-[320px] flex-col items-center justify-center text-center">
        <div className="text-lg font-semibold text-white">等待生成充值订单</div>
        <p className="mt-2 text-sm text-stage-soft">选择档位和支付方式后，这里会显示收款码和订单状态。</p>
      </div>
    );
  }

  return (
    <div className="glass-panel">
      <div className="flex items-center justify-between">
        <h4 className="text-base font-semibold text-white">当前订单</h4>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_CLASS[order.status]}`}>
          {STATUS_LABELS[order.status]}
        </span>
      </div>
      <div className="mt-4 flex justify-center">
        {order.qrImageUrl ? (
          <img
            src={order.qrImageUrl}
            alt="支付收款码"
            className="h-72 w-72 rounded-3xl border border-white/10 bg-white p-3 object-contain"
          />
        ) : (
          <div className="flex h-72 w-72 items-center justify-center rounded-3xl border border-dashed border-white/10 bg-black/20 text-sm text-stage-soft">
            暂无收款码
          </div>
        )}
      </div>
      <div className="mt-4 space-y-2 text-sm text-stage-soft">
        <div className="flex justify-between">
          <span>支付方式</span>
          <span className="text-white">{PAYMENT_PROVIDER_LABELS[order.provider]}</span>
        </div>
        <div className="flex justify-between">
          <span>支付金额</span>
          <span className="text-white">{formatCny(order.amountCents)}</span>
        </div>
        <div className="flex justify-between">
          <span>到账积分</span>
          <span className="text-white">{formatPoints(order.totalPoints)}</span>
        </div>
      </div>
      <div className="mt-4">
        <label className="field-label">付款备注</label>
        <textarea
          className="input min-h-[88px]"
          value={receiptNote}
          onChange={(e) => setReceiptNote(e.target.value)}
          placeholder="填写付款时间、付款尾号或备注，方便后台人工确认。"
        />
      </div>
      <div className="mt-4 grid gap-2">
        {order.status === "pending" && (
          <button type="button" disabled={submitting} onClick={() => onSubmit(order.id)} className="btn-primary">
            {submitting ? "提交中..." : "我已完成支付，提交审核"}
          </button>
        )}
        {isAdmin && order.status !== "paid" && order.status !== "cancelled" && (
          <button type="button" disabled={submitting} onClick={() => onComplete(order.id)} className="btn-secondary">
            {submitting ? "确认中..." : "管理员确认到账"}
          </button>
        )}
        {order.status !== "paid" && (
          <button type="button" disabled={submitting} onClick={() => onCancel(order.id)} className="btn-ghost-danger">
            取消订单
          </button>
        )}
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
    <section className="glass-card">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="section-kicker">Orders</p>
          <h3 className="text-lg font-semibold text-white">{compact ? "最近订单" : "充值订单"}</h3>
        </div>
        <span className="text-xs text-stage-soft">{orders.length} 条记录</span>
      </div>
      {loading ? (
        <div className="text-sm text-stage-soft">正在加载...</div>
      ) : orders.length ? (
        <div className="space-y-2">
          {orders.map((order) => (
            <div key={order.id} className="glass-row grid gap-3 text-sm md:grid-cols-[1fr_120px_120px_150px]">
              <div>
                <div className="font-medium text-white">{PAYMENT_PROVIDER_LABELS[order.provider]}充值</div>
                <div className="mt-1 text-xs text-stage-soft">订单号 {order.id.slice(0, 8)}</div>
              </div>
              <div className="text-white">{formatCny(order.amountCents)}</div>
              <div className="text-emerald-300">{formatPoints(order.totalPoints)} 积分</div>
              <div className="text-xs text-stage-soft">
                <span className={`mr-2 rounded-full border px-2 py-0.5 ${STATUS_CLASS[order.status]}`}>
                  {STATUS_LABELS[order.status]}
                </span>
                <div className="mt-1">{new Date(order.createdAt).toLocaleString("zh-CN")}</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState text="暂时还没有充值订单。" />
      )}
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="rounded-2xl border border-dashed border-white/12 p-5 text-sm text-stage-soft">{text}</div>;
}
