"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { User, LLMConfig } from "@/lib/types";

export default function AdminPage() {
  const [user, setUser] = useState<User | null>(null);
  const [configs, setConfigs] = useState<LLMConfig[]>([]);

  useEffect(() => {
    getCurrentUser().then(setUser);
    db.llmConfigs.toArray().then(setConfigs);
  }, []);

  if (user && !user.isAdmin) {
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
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-stage-accent hover:underline">← 返回</Link>
          <h1 className="text-xl font-semibold text-white">管理后台 · 大模型选型</h1>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6">
        <div className="card mb-4">
          <p className="text-stage-muted text-sm">
            为剧本生成、图像生成、音频/视频生成等选择不同大模型。配置 API Key、Base URL、模型名及适用用途。
          </p>
        </div>
        <div className="space-y-3">
          {configs.map((c) => (
            <div key={c.id} className="card flex items-center justify-between">
              <div>
                <span className="font-medium text-white">{c.name}</span>
                <span className="ml-2 text-sm text-stage-muted">{c.provider} / {c.model}</span>
                {c.isDefault && (
                  <span className="ml-2 rounded bg-stage-accent/20 px-1.5 text-xs text-stage-accent">
                    默认
                  </span>
                )}
                <div className="mt-1 text-xs text-stage-muted">
                  用途：{c.usage.join("、")}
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
      </main>
    </div>
  );
}
