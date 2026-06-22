"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { User, LLMConfig, MemberProfile } from "@/lib/types";

type AdminTab = "members" | "models";

export default function AdminPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [configs, setConfigs] = useState<LLMConfig[]>([]);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [activeTab, setActiveTab] = useState<AdminTab>("members");
  const [memberError, setMemberError] = useState("");
  const [memberLoading, setMemberLoading] = useState(false);

  useEffect(() => {
    getCurrentUser().then((current) => {
      setUser(current);
      setAuthChecked(true);
    });
    db.llmConfigs.toArray().then(setConfigs);
  }, []);

  useEffect(() => {
    if (user?.isAdmin) {
      refreshMembers();
    }
  }, [user?.isAdmin]);

  async function refreshMembers() {
    setMemberLoading(true);
    setMemberError("");
    try {
      const response = await fetch("/api/admin/members", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "成员列表加载失败");
      setMembers(data.members || []);
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : "成员列表加载失败");
    } finally {
      setMemberLoading(false);
    }
  }

  async function saveMember(member: MemberProfile, values: Partial<MemberProfile>) {
    setMemberError("");
    const response = await fetch("/api/admin/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: member.id, ...values }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setMemberError(data.error || "成员更新失败");
      return;
    }
    setMembers((prev) => prev.map((item) => (item.id === member.id ? data.member : item)));
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="text-stage-muted">加载中...</span>
      </div>
    );
  }

  if (!user?.isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-red-400">无管理权限</p>
        <Link href="/" className="ml-2 text-stage-accent">返回首页</Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-stage-border bg-stage-panel">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-stage-accent hover:underline">返回首页</Link>
          <h1 className="text-xl font-semibold text-white">管理后台</h1>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-4 flex gap-2">
          <button
            type="button"
            data-selected={activeTab === "members"}
            className="rounded-lg border border-stage-border px-4 py-2 text-sm text-stage-muted"
            onClick={() => setActiveTab("members")}
          >
            成员管理
          </button>
          <button
            type="button"
            data-selected={activeTab === "models"}
            className="rounded-lg border border-stage-border px-4 py-2 text-sm text-stage-muted"
            onClick={() => setActiveTab("models")}
          >
            大模型配置
          </button>
        </div>

        {activeTab === "members" ? (
          <section className="space-y-4">
            <div className="card flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">成员信息</h2>
                <p className="mt-1 text-sm text-stage-muted">成员数据来自远程数据库，支持停用账号、授权管理员和调整积分。</p>
              </div>
              <button type="button" className="btn-secondary text-sm" onClick={refreshMembers} disabled={memberLoading}>
                刷新
              </button>
            </div>
            {memberError && <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{memberError}</div>}
            <div className="overflow-hidden rounded-xl border border-stage-border bg-stage-panel">
              <div className="grid grid-cols-[1.2fr_0.8fr_0.7fr_0.8fr_0.8fr_1fr] gap-3 border-b border-stage-border px-4 py-3 text-xs text-stage-muted">
                <span>成员</span>
                <span>状态</span>
                <span>管理员</span>
                <span>积分</span>
                <span>赠送积分</span>
                <span>最后登录</span>
              </div>
              {memberLoading ? (
                <div className="px-4 py-8 text-center text-stage-muted">加载成员中...</div>
              ) : members.length ? (
                members.map((member) => (
                  <div key={member.id} className="grid grid-cols-[1.2fr_0.8fr_0.7fr_0.8fr_0.8fr_1fr] items-center gap-3 border-b border-stage-border px-4 py-3 text-sm last:border-b-0">
                    <div>
                      <div className="font-medium text-white">{member.username}</div>
                      <div className="mt-1 text-xs text-stage-muted">{new Date(member.createdAt).toLocaleString("zh-CN")}</div>
                    </div>
                    <select
                      className="input py-1 text-sm"
                      value={member.status}
                      onChange={(e) => saveMember(member, { status: e.target.value as MemberProfile["status"] })}
                    >
                      <option value="active">启用</option>
                      <option value="disabled">停用</option>
                    </select>
                    <label className="flex items-center gap-2 text-stage-muted">
                      <input
                        type="checkbox"
                        checked={member.isAdmin}
                        onChange={(e) => saveMember(member, { isAdmin: e.target.checked })}
                      />
                      是
                    </label>
                    <input
                      type="number"
                      min={0}
                      className="input py-1 text-sm"
                      value={member.pointsBalance}
                      onChange={(e) => saveMember(member, { pointsBalance: Number(e.target.value) })}
                    />
                    <input
                      type="number"
                      min={0}
                      className="input py-1 text-sm"
                      value={member.totalBonusPoints}
                      onChange={(e) => saveMember(member, { totalBonusPoints: Number(e.target.value) })}
                    />
                    <span className="text-stage-muted">
                      {member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString("zh-CN") : "未登录"}
                    </span>
                  </div>
                ))
              ) : (
                <div className="px-4 py-8 text-center text-stage-muted">暂无成员</div>
              )}
            </div>
          </section>
        ) : (
          <section>
            <div className="card mb-4">
              <p className="text-stage-muted text-sm">
                为剧本生成、图像生成、音频和视频生成选择不同大模型，配置 API Key、Base URL、模型名及适用用途。
              </p>
            </div>
            <div className="space-y-3">
              {configs.map((config) => (
                <div key={config.id} className="card flex items-center justify-between">
                  <div>
                    <span className="font-medium text-white">{config.name}</span>
                    <span className="ml-2 text-sm text-stage-muted">{config.provider} / {config.model}</span>
                    {config.isDefault && (
                      <span className="ml-2 rounded bg-stage-accent/20 px-1.5 text-xs text-stage-accent">
                        默认
                      </span>
                    )}
                    <div className="mt-1 text-xs text-stage-muted">
                      用途：{config.usage.join("、")}
                    </div>
                  </div>
                  <button type="button" className="btn-secondary text-sm">编辑</button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="btn-primary mt-4"
              onClick={() => {
                const id = crypto.randomUUID();
                const now = new Date().toISOString();
                const config: LLMConfig = {
                  id,
                  name: "新模型",
                  provider: "openai",
                  model: "gpt-4o",
                  usage: ["script"],
                  isDefault: configs.length === 0,
                  createdAt: now,
                  updatedAt: now,
                };
                db.llmConfigs.add(config);
                setConfigs((prev) => [...prev, config]);
              }}
            >
              添加模型配置
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
