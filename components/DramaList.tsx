"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { db } from "@/lib/db";
import { getCurrentUserId } from "@/lib/auth";
import type { Drama } from "@/lib/types";
import { createId } from "@/lib/id";

export default function DramaList() {
  const [list, setList] = useState<Drama[]>([]);
  const [loading, setLoading] = useState(true);
  const userId = typeof window !== "undefined" ? getCurrentUserId() : null;

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }
    db.dramas.where("userId").equals(userId).reverse().sortBy("updatedAt").then(setList).finally(() => setLoading(false));
  }, [userId]);

  async function createDrama() {
    const uid = getCurrentUserId();
    if (!uid) return;
    const id = createId();
    const now = new Date().toISOString();
    await db.dramas.add({
      id,
      title: "未命名漫剧",
      userId: uid,
      createdAt: now,
      updatedAt: now,
    });
    setList((prev) => [{ id, title: "未命名漫剧", userId: uid, createdAt: now, updatedAt: now }, ...prev]);
    window.location.href = `/drama/${id}`;
  }

  if (loading) return <div className="text-stage-muted">加载中…</div>;
  if (!userId) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-white">我的漫剧</h1>
        <button type="button" onClick={createDrama} className="btn-primary">
          新建漫剧
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((d) => (
          <Link
            key={d.id}
            href={`/drama/${d.id}`}
            className="card block hover:border-stage-accent/50 transition"
          >
            <div className="font-medium text-white">{d.title}</div>
            <div className="mt-1 text-sm text-stage-muted">
              更新于 {new Date(d.updatedAt).toLocaleDateString("zh-CN")}
            </div>
          </Link>
        ))}
      </div>
      {list.length === 0 && (
        <p className="text-stage-muted">暂无漫剧，点击「新建漫剧」开始创作。</p>
      )}
    </div>
  );
}
