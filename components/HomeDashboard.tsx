"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { db } from "@/lib/db";
import type { Drama, User } from "@/lib/types";
import CreateProjectModal, { type CreateProjectValues } from "@/components/CreateProjectModal";

const MENUS = [
  "短剧",
  "角色库",
  "场景库",
  "资产管理",
  "我的账单",
  "交易记录",
];

export default function HomeDashboard({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => void;
}) {
  const [list, setList] = useState<Drama[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    db.dramas
      .where("userId")
      .equals(user.id)
      .reverse()
      .sortBy("updatedAt")
      .then(setList)
      .finally(() => setLoading(false));
  }, [user.id]);

  async function createProject(values: CreateProjectValues) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const item: Drama = {
      id,
      title: values.title,
      userId: user.id,
      createdAt: now,
      updatedAt: now,
      aspectRatio: values.aspectRatio,
      genre: values.genre,
      artStyleCategory: values.artStyleCategory,
      artStylePresetId: values.artStylePresetId,
    };
    await db.dramas.add(item);
    setList((prev) => [item, ...prev]);
    router.push(`/project/${id}`);
  }

  return (
    <div className="min-h-screen bg-[#020917] text-white">
      <div className="mx-auto flex max-w-[1400px] gap-5 p-4">
        <aside className="w-60 shrink-0 rounded-2xl border border-[#1a2744] bg-[#070f24] p-4">
          <div className="mb-6 flex items-center gap-2 text-lg font-semibold">
            <div className="h-7 w-7 rounded-md bg-[#2c6cff]" />
            叮叮短剧
          </div>
          <nav className="space-y-1">
            {MENUS.map((name, idx) => (
              <button
                key={name}
                type="button"
                className={`w-full rounded-lg px-3 py-2 text-left text-sm ${idx === 0 ? "bg-[#12264f] text-white" : "text-[#94a3c6] hover:bg-[#0f1d3a] hover:text-white"}`}
              >
                {name}
              </button>
            ))}
          </nav>
          <div className="mt-8 border-t border-[#1a2744] pt-4 text-sm text-[#94a3c6]">
            <button type="button" className="block py-1 hover:text-white">
              联系我们
            </button>
            <button type="button" className="block py-1 hover:text-white">
              bluesky
            </button>
          </div>
          <div className="mt-6 border-t border-[#1a2744] pt-4 text-xs text-[#7f8fb2]">
            <div>{user.username}</div>
            <div className="mt-2 flex gap-3">
              {user.isAdmin && (
                <Link href="/admin" className="text-[#7db4ff] hover:underline">
                  管理后台
                </Link>
              )}
              <button type="button" onClick={onLogout} className="text-[#e5a4a4] hover:underline">
                退出登录
              </button>
            </div>
          </div>
        </aside>

        <main className="flex-1 space-y-5">
          <section className="grid gap-4 rounded-2xl border border-[#1a2744] bg-[#070f24] p-5 md:grid-cols-[1.2fr_2fr]">
            <div className="rounded-xl bg-[#0a1834] p-5">
              <h1 className="text-4xl font-bold leading-tight text-[#2ca6ff]">火爆短剧，<span className="text-[#f6b04e]">就用叮叮</span></h1>
              <p className="mt-3 text-sm text-[#93a6cc]">AI 叮叮短剧创作，让每一段故事都火起来</p>
              <div className="mt-5 flex gap-2">
                <button
                  type="button"
                  className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-[#0b1d3d]"
                  onClick={() => setCreateOpen(true)}
                >
                  开始创作
                </button>
                <button type="button" className="rounded-lg border border-[#39588f] px-4 py-2 text-sm text-[#bcd0f5]">
                  查看作品
                </button>
              </div>
            </div>
            <div className="relative overflow-hidden rounded-xl border border-[#1f335f] bg-[radial-gradient(circle_at_30%_20%,#5a46ff_0%,#1f2c71_35%,#0a1228_80%)] p-4">
              <div className="absolute inset-0 opacity-40 [background:linear-gradient(120deg,transparent_20%,rgba(255,120,80,0.15)_40%,transparent_60%)]" />
              <div className="relative">
                <div className="text-5xl font-black tracking-wide text-[#ff8147] drop-shadow-[0_0_15px_rgba(255,129,71,0.5)]">
                  叮叮短剧
                </div>
                <div className="mt-2 text-3xl font-extrabold text-[#58c7ff]">燃爆你的想象！</div>
                <p className="mt-3 text-sm text-[#b7c9ef]">AI短剧创作 · 人设一致性 · 场景一致性 · 智能运镜</p>
              </div>
            </div>
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-2xl font-bold">我的项目</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="rounded-lg bg-[#12264f] px-3 py-2 text-sm text-[#d7e5ff] hover:bg-[#1a3570]"
              >
                + 新建项目
              </button>
            </div>
            {loading ? (
              <div className="text-[#8ba3cb]">加载中...</div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((d, i) => (
                  <Link
                    key={d.id}
                    href={`/project/${d.id}`}
                    className="rounded-xl border border-[#1a2744] bg-gradient-to-b from-[#0f1b34] to-[#0a0f1f] p-4 transition hover:border-[#3f66b5]"
                  >
                    <div className="h-28 rounded-lg bg-gradient-to-b from-[#2b3d64] to-[#131a2e]" />
                    <div className="mt-3 text-sm font-medium text-[#f0f5ff]">{d.title}</div>
                    <div className="mt-1 text-xs text-[#7f93b9]">
                      {new Date(d.updatedAt).toLocaleString("zh-CN")}
                    </div>
                    <div className="mt-2 flex gap-2 text-xs text-[#9fb4df]">
                      <span className="rounded border border-[#2b416e] px-2 py-0.5">{i + 1}</span>
                      <span className="rounded border border-[#2b416e] px-2 py-0.5">2</span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </main>
      </div>
      <CreateProjectModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={(values) => {
          setCreateOpen(false);
          createProject(values);
        }}
      />
    </div>
  );
}
