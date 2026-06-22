"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { db } from "@/lib/db";
import type { Chapter, Drama, Character, Scene } from "@/lib/types";
import UploadScriptModal from "@/components/UploadScriptModal";

type Tab = "episodes" | "characters" | "scenes";

export default function ProjectPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;

  const [project, setProject] = useState<Drama | null>(null);
  const [tab, setTab] = useState<Tab>("episodes");
  const [episodes, setEpisodes] = useState<Chapter[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);

  useEffect(() => {
    Promise.all([
      db.dramas.get(projectId),
      db.chapters.where("dramaId").equals(projectId).sortBy("createdAt"),
      db.characters.where("dramaId").equals(projectId).toArray(),
      db.scenes.where("dramaId").equals(projectId).toArray(),
    ]).then(([d, eps, chars, scs]) => {
      setProject(d ?? null);
      setEpisodes(eps);
      setCharacters(chars);
      setScenes(scs);
    });
  }, [projectId]);

  const badgeText = useMemo(() => {
    const ratio = project?.aspectRatio ?? "16:9";
    const genre = project?.genre ?? "通用";
    return { ratio, genre };
  }, [project?.aspectRatio, project?.genre]);

  async function updateTitle(nextTitle: string) {
    if (!project) return;
    const title = nextTitle.trim() || project.title;
    const now = new Date().toISOString();
    await db.dramas.update(projectId, { title, updatedAt: now });
    setProject((p) => (p ? { ...p, title, updatedAt: now } : p));
  }

  async function createEmptyEpisode() {
    const now = new Date().toISOString();
    const ep: Chapter = {
      id: crypto.randomUUID(),
      dramaId: projectId,
      title: `第${episodes.length + 1}集`,
      sourceText: "",
      script: "",
      createdAt: now,
      updatedAt: now,
    };
    await db.chapters.add(ep);
    setEpisodes((prev) => [...prev, ep]);
  }

  async function splitAndSave(fullText: string) {
    const res = await fetch("/api/ai/split-episodes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script: fullText }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "分集失败");
    const parts: Array<{ title: string; content: string }> = data.episodes || [];
    const now = new Date().toISOString();

    const oldIds = episodes.map((e) => e.id);
    if (oldIds.length) await db.chapters.bulkDelete(oldIds);

    const list: Chapter[] = parts.map((p, idx) => ({
      id: crypto.randomUUID(),
      dramaId: projectId,
      title: p.title || `第${idx + 1}集`,
      sourceText: "",
      script: p.content,
      createdAt: now,
      updatedAt: now,
    }));
    await db.chapters.bulkAdd(list);
    setEpisodes(list);
  }

  if (!project) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#020917] text-[#93a6cc]">
        加载中...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#020917] text-white">
      <header className="sticky top-0 z-20 border-b border-[#1a2744] bg-[#070f24]/80 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="text-sm text-[#93a6cc] hover:text-white">
              ←
            </Link>
            <input
              className="w-56 bg-transparent text-lg font-semibold outline-none"
              value={project.title}
              onChange={(e) => updateTitle(e.target.value)}
            />
            <span className="rounded-full border border-[#1a2744] px-2 py-0.5 text-xs text-[#93a6cc]">
              {badgeText.genre}
            </span>
            <span className="rounded-full border border-[#1a2744] px-2 py-0.5 text-xs text-[#93a6cc]">
              {badgeText.ratio}
            </span>
            <span className="rounded-full border border-[#1a2744] px-2 py-0.5 text-xs text-[#93a6cc]">
              {episodes.length} 集
            </span>
          </div>
          <button
            type="button"
            className="rounded-lg bg-[#12264f] px-3 py-2 text-sm text-[#d7e5ff] hover:bg-[#1a3570]"
            onClick={() => alert("编辑项目（下一步实现）")}
          >
            编辑项目
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] px-4 py-6">
        <section className="mb-5 overflow-hidden rounded-2xl border border-[#1a2744] bg-[radial-gradient(circle_at_20%_15%,rgba(44,108,255,0.35)_0%,rgba(7,15,36,0.95)_55%,rgba(2,9,23,1)_100%)]">
          <div className="flex items-center justify-between px-6 py-10">
            <div className="text-sm text-[#93a6cc]">
              <div className="text-4xl font-bold text-white">AI 生成</div>
              <div className="mt-2">输入小说/大纲 → 生成剧本 → 自动分集 → 进入制作</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-[#0b1d3d]"
                onClick={() => setUploadOpen(true)}
              >
                输入生成剧本
              </button>
              <button
                type="button"
                className="rounded-lg border border-[#39588f] px-4 py-2 text-sm text-[#bcd0f5]"
                onClick={() => createEmptyEpisode()}
              >
                手动新增一集
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#1a2744] bg-[#070f24] p-5">
          <div className="mb-4 flex items-center gap-2 text-sm text-[#93a6cc]">
            <div className="text-white">项目内容</div>
            <div className="ml-3 flex gap-2">
              <button
                type="button"
                className={`rounded-lg px-3 py-1.5 ${tab === "episodes" ? "bg-[#12264f] text-white" : "hover:bg-[#0f1d3a]"}`}
                onClick={() => setTab("episodes")}
              >
                分集列表 <span className="ml-1 rounded-full bg-[#1e355d] px-1.5 text-[10px]">{episodes.length}</span>
              </button>
              <button
                type="button"
                className={`rounded-lg px-3 py-1.5 ${tab === "characters" ? "bg-[#12264f] text-white" : "hover:bg-[#0f1d3a]"}`}
                onClick={() => setTab("characters")}
              >
                角色 <span className="ml-1 rounded-full bg-[#1e355d] px-1.5 text-[10px]">{characters.length}</span>
              </button>
              <button
                type="button"
                className={`rounded-lg px-3 py-1.5 ${tab === "scenes" ? "bg-[#12264f] text-white" : "hover:bg-[#0f1d3a]"}`}
                onClick={() => setTab("scenes")}
              >
                场景 <span className="ml-1 rounded-full bg-[#1e355d] px-1.5 text-[10px]">{scenes.length}</span>
              </button>
            </div>
          </div>

          {tab === "characters" && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {characters.map((c) => (
                <div key={c.id} className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-3">
                  <div className="h-36 overflow-hidden rounded-lg bg-[#111a2e]">
                    {c.images[0]?.url ? (
                      <img src={c.images[0].url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-[#6f86b6]">暂无形象</div>
                    )}
                  </div>
                  <div className="mt-2 font-medium">{c.name}</div>
                  <div className="mt-1 line-clamp-2 text-xs text-[#93a6cc]">{c.description || c.backstory || "暂无描述"}</div>
                </div>
              ))}
              {!characters.length && <div className="rounded-xl border border-dashed border-[#2b416e] p-6 text-sm text-[#93a6cc]">暂无角色，请到分集中提取或生成。</div>}
            </div>
          )}

          {tab === "scenes" && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {scenes.map((s) => (
                <div key={s.id} className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-3">
                  <div className="h-36 overflow-hidden rounded-lg bg-[#111a2e]">
                    {s.imageUrl ? (
                      <img src={s.imageUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-[#6f86b6]">暂无场景图</div>
                    )}
                  </div>
                  <div className="mt-2 font-medium">{s.name}</div>
                  <div className="mt-1 line-clamp-2 text-xs text-[#93a6cc]">{s.description || "暂无描述"}</div>
                </div>
              ))}
              {!scenes.length && <div className="rounded-xl border border-dashed border-[#2b416e] p-6 text-sm text-[#93a6cc]">暂无场景，请到分集中提取或生成。</div>}
            </div>
          )}

          {tab === "episodes" && (
            <>
              {episodes.length === 0 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-2xl border border-dashed border-[#2b416e] bg-[#0a1228] p-10 text-center">
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#0b1d3d] text-[#2c6cff]">
                      ⤒
                    </div>
                    <div className="text-lg font-semibold">输入小说，生成剧本并自动分集</div>
                    <div className="mt-2 text-sm text-[#93a6cc]">
                      粘贴小说、故事梗概或上传文档，AI 将先生成剧本再拆分为分集
                    </div>
                    <button
                      type="button"
                      className="mt-5 rounded-lg bg-white px-4 py-2 text-sm font-medium text-[#0b1d3d]"
                      onClick={() => setUploadOpen(true)}
                    >
                      输入生成剧本
                    </button>
                  </div>
                  <div className="rounded-2xl border border-[#1a2744] bg-[#0a1228] p-10 text-center">
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#0b1d3d] text-[#2c6cff]">
                      +
                    </div>
                    <div className="text-lg font-semibold">手动新增一集</div>
                    <div className="mt-2 text-sm text-[#93a6cc]">
                      从零开始创建你的短剧故事
                    </div>
                    <button
                      type="button"
                      className="mt-5 rounded-lg border border-[#39588f] px-4 py-2 text-sm text-[#bcd0f5]"
                      onClick={() => createEmptyEpisode()}
                    >
                      新增一集
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {episodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="rounded-xl border border-[#1a2744] bg-gradient-to-b from-[#0f1b34] to-[#0a0f1f] p-4"
                    >
                      <div className="text-sm font-semibold">{ep.title}</div>
                      <div className="mt-2 text-xs text-[#93a6cc]">0 分钟</div>
                      <button
                        type="button"
                        className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#2c6cff] px-3 py-2 text-sm font-medium text-white hover:bg-[#255be0]"
                        onClick={() => router.push(`/project/${projectId}/episode/${ep.id}`)}
                      >
                        ▶ 进入制作
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="rounded-xl border border-dashed border-[#2b416e] bg-[#0a1228] p-4 text-left hover:border-[#2c6cff]"
                    onClick={() => createEmptyEpisode()}
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0b1d3d] text-[#2c6cff]">
                      +
                    </div>
                    <div className="mt-3 font-medium">新增一集</div>
                    <div className="mt-1 text-xs text-[#93a6cc]">继续扩展分集</div>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <UploadScriptModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onStartSplit={splitAndSave}
        projectTitle={project.title}
        genre={project.genre}
      />
    </div>
  );
}

