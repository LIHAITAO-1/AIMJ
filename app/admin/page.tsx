"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { APP_NAME, ADMIN_EMAIL } from "@/lib/brand";
import { db } from "@/lib/db";
import { formatCny, formatPoints, PAYMENT_PROVIDER_LABELS } from "@/lib/recharge";
import type { LLMConfig, MemberProfile, PaymentOrder, User } from "@/lib/types";

type AdminTab = "members" | "orders" | "models";

function isAdminUser(user: User | null): boolean {
  if (!user) return false;
  const normalizedEmail = (user.email || "").toLowerCase();
  const normalizedUsername = (user.username || "").toLowerCase();
  return Boolean(user.isAdmin) || normalizedEmail === ADMIN_EMAIL || normalizedUsername === ADMIN_EMAIL;
}

export default function AdminPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [configs, setConfigs] = useState<LLMConfig[]>([]);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [activeTab, setActiveTab] = useState<AdminTab>("members");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>({});

  const isAdmin = isAdminUser(user);

  useEffect(() => {
    getCurrentUser().then((current) => {
      setUser(current);
      setAuthChecked(true);
    });
    db.llmConfigs.toArray().then(setConfigs);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    refreshAll();
  }, [isAdmin]);

  const summary = useMemo(() => {
    const paidOrders = orders.filter((item) => item.status === "paid");
    return {
      memberCount: members.length,
      activeCount: members.filter((item) => item.status === "active").length,
      paidOrders: paidOrders.length,
      totalRecharge: paidOrders.reduce((sum, item) => sum + item.amountCents, 0),
    };
  }, [members, orders]);

  async function refreshAll() {
    setLoading(true);
    setError("");
    try {
      const [memberRes, orderRes] = await Promise.all([
        fetch("/api/admin/members", { cache: "no-store" }),
        fetch("/api/admin/orders", { cache: "no-store" }),
      ]);

      const memberData = await memberRes.json().catch(() => ({}));
      const orderData = await orderRes.json().catch(() => ({}));

      if (!memberRes.ok) throw new Error(memberData.error || "加载成员列表失败。");
      if (!orderRes.ok) throw new Error(orderData.error || "加载订单列表失败。");

      setMembers(memberData.members || []);
      setOrders(orderData.orders || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "后台数据加载失败。");
    } finally {
      setLoading(false);
    }
  }

  async function updateMember(member: MemberProfile, payload: Record<string, unknown>) {
    setError("");
    const response = await fetch("/api/admin/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: member.id, ...payload }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || "成员更新失败。");
      return;
    }
    setMembers((prev) => prev.map((item) => (item.id === member.id ? data.member : item)));
  }

  async function confirmOrder(orderId: string) {
    setError("");
    const response = await fetch("/api/admin/orders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, action: "confirm" }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(data.error || "确认到账失败。");
      return;
    }
    await refreshAll();
  }

  if (!authChecked) {
    return (
      <div className="bg-stage flex min-h-screen items-center justify-center">
        <span className="text-stage-soft">正在加载后台...</span>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="bg-stage flex min-h-screen items-center justify-center px-6">
        <div className="glass-card w-full max-w-md text-center">
          <h1 className="text-2xl font-semibold text-white">没有后台访问权限</h1>
          <p className="mt-3 text-sm text-stage-soft">当前后台只对管理员邮箱 `{ADMIN_EMAIL}` 开放。</p>
          <Link href="/" className="btn-primary mt-5 w-full">
            返回首页
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-stage min-h-screen px-4 py-4 lg:px-6">
      <div className="mx-auto w-full max-w-none space-y-5">
        <header className="glass-card">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="section-kicker">Admin</p>
              <h1 className="mt-2 text-3xl font-semibold text-white">{APP_NAME} 管理后台</h1>
              <p className="mt-2 text-sm text-stage-soft">成员、订单、模型配置都统一收在这里，管理员邮箱为 {ADMIN_EMAIL}。</p>
            </div>
            <div className="flex gap-3">
              <Link href="/" className="btn-secondary">
                返回首页
              </Link>
              <button type="button" className="btn-primary" onClick={refreshAll} disabled={loading}>
                {loading ? "刷新中..." : "刷新数据"}
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-3 md:grid-cols-4">
            <SummaryCard label="成员总数" value={String(summary.memberCount)} />
            <SummaryCard label="活跃成员" value={String(summary.activeCount)} />
            <SummaryCard label="已完成订单" value={String(summary.paidOrders)} />
            <SummaryCard label="累计充值" value={formatCny(summary.totalRecharge)} />
          </div>
        </header>

        <div className="flex gap-2">
          {[
            ["members", "成员管理"],
            ["orders", "充值订单"],
            ["models", "模型配置"],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-selected={activeTab === id}
              onClick={() => setActiveTab(id as AdminTab)}
              className="glass-option px-4 py-3 text-sm font-medium text-white"
            >
              {label}
            </button>
          ))}
        </div>

        {error && <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>}

        {activeTab === "members" && (
          <section className="glass-card space-y-4">
            {members.map((member) => (
              <div key={member.id} className="glass-row grid gap-4 lg:grid-cols-[1.2fr_1fr_0.8fr_0.8fr_0.8fr]">
                <div>
                  <div className="text-base font-semibold text-white">{member.username}</div>
                  <div className="mt-1 text-xs text-stage-soft">{member.email || "未填写邮箱"}</div>
                  <div className="mt-1 text-xs text-stage-soft">
                    注册于 {new Date(member.createdAt).toLocaleString("zh-CN")}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="field-label">账号状态</label>
                  <select
                    className="input py-2"
                    value={member.status}
                    onChange={(e) => updateMember(member, { status: e.target.value })}
                  >
                    <option value="active">启用</option>
                    <option value="disabled">停用</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="field-label">积分余额</label>
                  <input
                    type="number"
                    className="input py-2"
                    value={member.pointsBalance}
                    onBlur={(e) => updateMember(member, { pointsBalance: Number(e.target.value) })}
                    onChange={() => undefined}
                  />
                </div>

                <div className="space-y-2">
                  <label className="field-label">赠送积分</label>
                  <input
                    type="number"
                    className="input py-2"
                    value={member.totalBonusPoints}
                    onBlur={(e) => updateMember(member, { totalBonusPoints: Number(e.target.value) })}
                    onChange={() => undefined}
                  />
                </div>

                <div className="space-y-2">
                  <label className="field-label">重置密码</label>
                  <input
                    type="password"
                    className="input py-2"
                    placeholder="输入新密码"
                    value={passwordDrafts[member.id] || ""}
                    onChange={(e) => setPasswordDrafts((prev) => ({ ...prev, [member.id]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="btn-secondary w-full"
                    onClick={async () => {
                      const password = passwordDrafts[member.id] || "";
                      if (password.length < 8) {
                        setError("重置密码至少需要 8 位。");
                        return;
                      }
                      await updateMember(member, { password });
                      setPasswordDrafts((prev) => ({ ...prev, [member.id]: "" }));
                    }}
                  >
                    保存新密码
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}

        {activeTab === "orders" && (
          <section className="glass-card space-y-3">
            {orders.length ? (
              orders.map((order) => (
                <div key={order.id} className="glass-row grid gap-4 lg:grid-cols-[1.2fr_0.9fr_0.8fr_0.9fr]">
                  <div>
                    <div className="font-semibold text-white">订单号 {order.id.slice(0, 8)}</div>
                    <div className="mt-1 text-xs text-stage-soft">用户邮箱：{order.userEmail || "未记录"}</div>
                    <div className="mt-1 text-xs text-stage-soft">创建时间：{new Date(order.createdAt).toLocaleString("zh-CN")}</div>
                    {order.receiptNote && <div className="mt-2 text-sm text-stage-soft">备注：{order.receiptNote}</div>}
                  </div>
                  <div>
                    <div className="text-sm text-stage-soft">充值金额</div>
                    <div className="mt-2 text-2xl font-semibold text-white">{formatCny(order.amountCents)}</div>
                    <div className="mt-1 text-sm text-emerald-300">{formatPoints(order.totalPoints)} 积分</div>
                  </div>
                  <div>
                    <div className="text-sm text-stage-soft">订单状态</div>
                    <div className="mt-2 text-base font-medium text-white">{order.status}</div>
                    <div className="mt-1 text-xs text-stage-soft">{PAYMENT_PROVIDER_LABELS[order.provider]}</div>
                  </div>
                  <div className="flex items-end justify-start lg:justify-end">
                    {order.status !== "paid" && order.status !== "cancelled" ? (
                      <button type="button" className="btn-primary" onClick={() => confirmOrder(order.id)}>
                        确认到账
                      </button>
                    ) : (
                      <span className="glass-pill text-sm text-stage-soft">
                        {order.status === "paid" ? "已完成" : "已取消"}
                      </span>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-2xl border border-dashed border-white/12 p-5 text-sm text-stage-soft">还没有充值订单。</div>
            )}
          </section>
        )}

        {activeTab === "models" && (
          <section className="glass-card space-y-3">
            <p className="text-sm text-stage-soft">
              这里继续保留本地模型配置入口，方便后续给剧本、图片、语音、视频不同链路分配模型。
            </p>
            {configs.map((config) => (
              <div key={config.id} className="glass-row flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-white">{config.name}</div>
                  <div className="mt-1 text-xs text-stage-soft">
                    {config.provider} / {config.model}
                  </div>
                </div>
                <div className="glass-pill text-xs">{config.usage.join(" / ")}</div>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass-panel">
      <div className="text-sm text-stage-soft">{label}</div>
      <div className="mt-3 text-3xl font-semibold text-white">{value}</div>
    </div>
  );
}
