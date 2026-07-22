"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { db } from "@/lib/db";
import { APP_NAME } from "@/lib/brand";
import type { Chapter, Drama, Character, Scene } from "@/lib/types";
import UploadScriptModal from "@/components/UploadScriptModal";
import { createId } from "@/lib/id";

type Tab = "episodes" | "characters" | "scenes";

const TAB_META: Record<
  Tab,
  {
    label: string;
    title: string;
    description: string;
  }
> = {
  episodes: {
    label: "分集",
    title: "分集工作区",
    description: "从小说或大纲生成剧本，再拆成每一集进入制作。",
  },
  characters: {
    label: "角色",
    title: "角色资产",
    description: "统一查看当前项目的角色形象、设定和复用情况。",
  },
  scenes: {
    label: "场景",
    title: "场景资产",
    description: "统一查看当前项目的场景图和场景描述。",
  },
};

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
      id: createId(),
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
      id: createId(),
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
      <div className="bg-stage flex min-h-screen items-center justify-center">
        <span className="text-stage-soft">正在载入项目...</span>
      </div>
    );
  }

  return (
    <div className="bg-stage min-h-screen px-4 py-4 lg:px-6">
      <div className="mx-auto w-full max-w-none space-y-5">
        <header className="glass-card hero-sheen overflow-hidden">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 flex-1">
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <Link href="/" className="glass-pill text-sm text-stage-soft hover:text-white">
                  返回工作台
                </Link>
                <span className="glass-pill text-xs">{APP_NAME}</span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  className="min-w-[240px] flex-1 bg-transparent text-3xl font-semibold text-white outline-none md:text-4xl"
                  value={project.title}
                  onChange={(e) => updateTitle(e.target.value)}
                />
              </div>

              <p className="mt-3 max-w-2xl text-sm leading-7 text-stage-soft">
                这个项目会承载剧本、角色、场景和后续每一集的完整制作链路。先把分集搭起来，后面的镜头制作就会顺很多。
              </p>

              <div className="mt-4 flex flex-wrap gap-2 text-sm">
                <span className="glass-pill">{badgeText.genre}</span>
                <span className="glass-pill">{badgeText.ratio}</span>
                <span className="glass-pill">{episodes.length} 集</span>
                <span className="glass-pill">{characters.length} 角色</span>
                <span className="glass-pill">{scenes.length} 场景</span>
              </div>
            </div>

            <div className="grid w-full gap-3 sm:grid-cols-2 lg:w-[360px]">
              <button type="button" className="btn-primary" onClick={() => setUploadOpen(true)}>
                导入小说并生成剧本
              </button>
              <button type="button" className="btn-secondary" onClick={() => createEmptyEpisode()}>
                手动新增一集
              </button>
            </div>
          </div>
        </header>

        <section className="glass-card">
          <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="section-kicker">Project workspace</p>
              <h2 className="mt-2 text-2xl font-semibold text-white">{TAB_META[tab].title}</h2>
              <p className="mt-2 text-sm text-stage-soft">{TAB_META[tab].description}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(["episodes", "characters", "scenes"] as Tab[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  data-selected={tab === item}
                  onClick={() => setTab(item)}
                  className="glass-option px-4 py-3 text-sm font-medium text-white"
                >
                  {TAB_META[item].label}
                </button>
              ))}
            </div>
          </div>

          {tab === "characters" && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {characters.map((item) => (
                <div key={item.id} className="glass-panel p-3">
                  <div className="h-40 overflow-hidden rounded-2xl bg-white/5">
                    {item.images[0]?.url ? (
                      <img src={item.images[0].url} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-stage-soft">暂无形象</div>
                    )}
                  </div>
                  <div className="mt-3 font-medium text-white">{item.name}</div>
                  <div className="mt-2 line-clamp-2 text-xs text-stage-soft">
                    {item.description || item.backstory || "暂未填写角色描述。"}
                  </div>
                </div>
              ))}
              {!characters.length && (
                <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">
                  当前项目还没有角色资产，先去分集里提取或设置角色。
                </div>
              )}
            </div>
          )}

          {tab === "scenes" && (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {scenes.map((item) => (
                <div key={item.id} className="glass-panel p-3">
                  <div className="h-40 overflow-hidden rounded-2xl bg-white/5">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-stage-soft">暂无场景图</div>
                    )}
                  </div>
                  <div className="mt-3 font-medium text-white">{item.name}</div>
                  <div className="mt-2 line-clamp-2 text-xs text-stage-soft">
                    {item.description || "暂未填写场景描述。"}
                  </div>
                </div>
              ))}
              {!scenes.length && (
                <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">
                  当前项目还没有场景资产，先去分集里提取或设置场景。
                </div>
              )}
            </div>
          )}

          {tab === "episodes" && (
            <>
              {!episodes.length ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="glass-panel p-8 text-center">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-2xl text-stage-cyan">
                      文
                    </div>
                    <div className="mt-4 text-xl font-semibold text-white">导入小说，生成剧本并自动分集</div>
                    <div className="mt-2 text-sm leading-7 text-stage-soft">
                      粘贴小说、故事梗概或上传文档，AI 会先生成剧本，再自动切成每一集。
                    </div>
                    <button type="button" className="btn-primary mt-6" onClick={() => setUploadOpen(true)}>
                      开始导入
                    </button>
                  </div>

                  <div className="glass-panel p-8 text-center">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-2xl text-stage-gold">
                      集
                    </div>
                    <div className="mt-4 text-xl font-semibold text-white">从空白集数开始手工搭建</div>
                    <div className="mt-2 text-sm leading-7 text-stage-soft">
                      适合你已经有清晰分集结构，想直接进入每一集的剧本和分镜制作。
                    </div>
                    <button type="button" className="btn-secondary mt-6" onClick={() => createEmptyEpisode()}>
                      新增一集
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {episodes.map((episode, index) => (
                    <div key={episode.id} className="glass-panel p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm text-stage-soft">第 {index + 1} 个工作单元</div>
                          <div className="mt-1 text-lg font-semibold text-white">{episode.title}</div>
                        </div>
                        <span className="glass-pill text-xs">待制作</span>
                      </div>

                      <div className="mt-4 rounded-2xl border border-white/8 bg-black/20 p-3 text-sm text-stage-soft">
                        {episode.script?.slice(0, 110).trim() || "这一集还没有剧本内容，进入后可以继续补写。"}
                        {episode.script && episode.script.length > 110 ? "..." : ""}
                      </div>

                      <div className="mt-4 flex gap-3">
                        <button
                          type="button"
                          className="btn-primary flex-1"
                          onClick={() => router.push(`/project/${projectId}/episode/${episode.id}`)}
                        >
                          进入本集制作
                        </button>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    className="glass-panel flex min-h-[220px] flex-col justify-between text-left hover:border-sky-400/30"
                    onClick={() => createEmptyEpisode()}
                  >
                    <div>
                      <div className="text-lg font-semibold text-white">继续新增一集</div>
                      <div className="mt-2 text-sm text-stage-soft">扩展更多分集，或者补一个番外、预告、结尾彩蛋。</div>
                    </div>
                    <div className="text-sm text-stage-cyan">点击创建</div>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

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
