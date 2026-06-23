"use client";

import { useState, useEffect } from "react";
import { db } from "@/lib/db";
import type { Scene } from "@/lib/types";
import { createId } from "@/lib/id";

interface Props {
  dramaId: string;
  chapterId: string | null;
  scriptText: string;
}

export default function SceneSection({ dramaId, chapterId, scriptText }: Props) {
  const [scenes, setScenes] = useState<Scene[]>([]);

  useEffect(() => {
    if (!chapterId) {
      setScenes([]);
      return;
    }
    db.scenes.where("chapterId").equals(chapterId).toArray().then(setScenes);
  }, [chapterId]);

  async function generateScenes() {
    if (!chapterId) {
      alert("请先保存本章剧本");
      return;
    }
    // 占位：根据剧本解析场景并调用图像模型，同一场景保持一致性
    const mockScenes: Scene[] = [
      {
        id: createId(),
        dramaId,
        chapterId,
        name: "室内-日",
        description: "明亮的室内空间",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    for (const s of mockScenes) await db.scenes.add(s);
    setScenes((prev) => [...prev, ...mockScenes]);
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h3 className="mb-2 font-medium text-stage-accent">场景（按剧本生成，同场景一致）</h3>
        <p className="mb-2 text-sm text-stage-muted">
          根据当前章节剧本生成场景图，同一场景在多镜头中保持一致性。
        </p>
        <button
          type="button"
          onClick={generateScenes}
          disabled={!chapterId}
          className="btn-primary"
        >
          根据剧本生成场景
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {scenes.map((s) => (
          <div key={s.id} className="card">
            <div className="font-medium text-white">{s.name}</div>
            <p className="mt-1 text-sm text-stage-muted">{s.description}</p>
            {s.imageUrl && (
              <img src={s.imageUrl} alt="" className="mt-2 rounded-lg object-cover w-full h-32" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
