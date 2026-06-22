"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { db } from "@/lib/db";
import type { Character, Drama, Scene, User } from "@/lib/types";
import { fetchGeneratedImageWithJimengPoll } from "@/lib/fetch-generated-image";
import { getStylePromptByPresetId } from "@/lib/stylePrompt";
import { formatPoints, getUserPointsBalance } from "@/lib/recharge";
import CreateProjectModal, { type CreateProjectValues } from "@/components/CreateProjectModal";
import RechargeCenter from "@/components/RechargeCenter";

const DEFAULT_WECOM_QR_PATH = "/wecom/wecom-qr.png";

const MENUS = [
  "短剧",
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
  const [characterAssets, setCharacterAssets] = useState<Character[]>([]);
  const [sceneAssets, setSceneAssets] = useState<Scene[]>([]);
  const [accountUser, setAccountUser] = useState(user);
  const [episodeCountByDrama, setEpisodeCountByDrama] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState("短剧");
  const [assetTab, setAssetTab] = useState<"角色库" | "场景库">("角色库");
  const [contactOpen, setContactOpen] = useState(false);
  const [wecomQr, setWecomQr] = useState("");
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
  const [editingScene, setEditingScene] = useState<Scene | null>(null);
  const [assetAiGenerating, setAssetAiGenerating] = useState(false);
  const router = useRouter();
  const sectionTitle =
    activeMenu === "资产管理" ? "资产管理" : activeMenu === "我的账单" ? "我的账单" : activeMenu === "交易记录" ? "交易记录" : "我的项目";

  async function refreshDashboard() {
    setLoading(true);
    const dramas = await db.dramas
      .where("userId")
      .equals(user.id)
      .reverse()
      .sortBy("updatedAt");
    setList(dramas);
    const ids = dramas.map((d) => d.id);
    if (!ids.length) {
      setCharacterAssets([]);
      setSceneAssets([]);
      setLoading(false);
      return;
    }
    const [chars, scs, chs] = await Promise.all([
      db.characters.where("dramaId").anyOf(ids).reverse().sortBy("updatedAt"),
      db.scenes.where("dramaId").anyOf(ids).reverse().sortBy("updatedAt"),
      db.chapters.where("dramaId").anyOf(ids).toArray(),
    ]);
    setCharacterAssets(chars.filter((c) => c.images.some((img) => !!img.url)));
    setSceneAssets(scs.filter((s) => !!s.imageUrl));
    const countMap: Record<string, number> = {};
    for (const ch of chs) countMap[ch.dramaId] = (countMap[ch.dramaId] || 0) + 1;
    setEpisodeCountByDrama(countMap);
    setLoading(false);
  }

  useEffect(() => {
    refreshDashboard();
    if (typeof window !== "undefined") {
      setWecomQr(localStorage.getItem("aimj_wecom_qr") || DEFAULT_WECOM_QR_PATH);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  useEffect(() => {
    let cancelled = false;
    db.users.get(user.id).then((localUser) => {
      if (cancelled) return;
      setAccountUser(
        localUser
          ? {
              ...user,
              ...localUser,
              username: user.username,
              isAdmin: user.isAdmin,
              status: user.status ?? localUser.status,
              pointsBalance: localUser.pointsBalance ?? user.pointsBalance ?? 0,
              totalRechargedCents: localUser.totalRechargedCents ?? user.totalRechargedCents ?? 0,
              totalBonusPoints: localUser.totalBonusPoints ?? user.totalBonusPoints ?? 0,
            }
          : user,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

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
      artStylePrompt: values.artStylePrompt,
    };
    await db.dramas.add(item);
    setList((prev) => [item, ...prev]);
    router.push(`/project/${id}`);
  }

  async function deleteProject(dramaId: string) {
    if (!confirm("确认删除该项目及其分集、角色、场景、分镜和作品吗？")) return;
    const chapters = await db.chapters.where("dramaId").equals(dramaId).toArray();
    const chapterIds = chapters.map((c) => c.id);
    await Promise.all([
      db.dramas.delete(dramaId),
      db.chapters.where("dramaId").equals(dramaId).delete(),
      db.characters.where("dramaId").equals(dramaId).delete(),
      db.scenes.where("dramaId").equals(dramaId).delete(),
      db.voices.where("dramaId").equals(dramaId).delete(),
      db.works.where("dramaId").equals(dramaId).delete(),
      chapterIds.length ? db.shots.where("chapterId").anyOf(chapterIds).delete() : Promise.resolve(),
    ]);
    await refreshDashboard();
  }

  function readFileAsDataURL(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("文件读取失败"));
      reader.readAsDataURL(file);
    });
  }

  async function saveCharacterAsset() {
    if (!editingCharacter) return;
    const now = new Date().toISOString();
    await db.characters.update(editingCharacter.id, {
      name: editingCharacter.name,
      description: editingCharacter.description,
      ageGroup: editingCharacter.ageGroup,
      gender: editingCharacter.gender,
      backstory: editingCharacter.backstory,
      images: editingCharacter.images,
      updatedAt: now,
    });
    setEditingCharacter(null);
    await refreshDashboard();
  }

  async function deleteCharacterAsset(id: string) {
    if (!confirm("确认删除该角色资产？")) return;
    await db.characters.delete(id);
    setEditingCharacter(null);
    await refreshDashboard();
  }

  async function saveSceneAsset() {
    if (!editingScene) return;
    const now = new Date().toISOString();
    await db.scenes.update(editingScene.id, {
      name: editingScene.name,
      description: editingScene.description,
      imageUrl: editingScene.imageUrl,
      updatedAt: now,
    });
    setEditingScene(null);
    await refreshDashboard();
  }

  async function deleteSceneAsset(id: string) {
    if (!confirm("确认删除该场景资产？")) return;
    await db.scenes.delete(id);
    setEditingScene(null);
    await refreshDashboard();
  }

  async function generateAssetImage(kind: "character" | "scene", payload: {
    name: string;
    description: string;
    dramaId: string;
    ageGroup?: string;
    gender?: string;
    backstory?: string;
  }): Promise<string | null> {
    const drama = list.find((x) => x.id === payload.dramaId);
    const stylePrompt = getStylePromptByPresetId(drama?.artStylePresetId, drama?.artStylePrompt);
    const out = await fetchGeneratedImageWithJimengPoll({ kind, ...payload, stylePrompt });
    if (out.error) {
      alert(out.error);
      return null;
    }
    return out.imageUrl || null;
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
            {MENUS.map((name) => (
              <button
                key={name}
                type="button"
                data-selected={activeMenu === name}
                onClick={() => setActiveMenu(name)}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm ${activeMenu === name ? "bg-[#12264f] text-white" : "text-[#94a3c6] hover:bg-[#0f1d3a] hover:text-white"}`}
              >
                {name}
              </button>
            ))}
          </nav>
          <div className="mt-8 border-t border-[#1a2744] pt-4 text-sm text-[#94a3c6]">
            <button type="button" className="block py-1 hover:text-white" onClick={() => setContactOpen(true)}>
              联系我们
            </button>
          </div>
          <div className="mt-6 border-t border-[#1a2744] pt-4 text-xs text-[#7f8fb2]">
            <div>{accountUser.username}</div>
            <div className="mt-1 text-[#f6b04e]">{formatPoints(getUserPointsBalance(accountUser))} 积分</div>
            <div className="mt-2 flex gap-3">
              {accountUser.isAdmin && (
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
              <h2 className="text-2xl font-bold">{sectionTitle}</h2>
              {activeMenu === "短剧" && (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="rounded-lg bg-[#12264f] px-3 py-2 text-sm text-[#d7e5ff] hover:bg-[#1a3570]"
                >
                  + 新建项目
                </button>
              )}
            </div>
            {loading ? (
              <div className="text-[#8ba3cb]">加载中...</div>
            ) : activeMenu === "资产管理" ? (
              <div>
                <div className="mb-3 flex gap-2">
                  <button
                    type="button"
                    data-selected={assetTab === "角色库"}
                    className={`rounded-lg px-3 py-1.5 text-sm ${assetTab === "角色库" ? "bg-[#12264f] text-white" : "text-[#94a3c6] hover:bg-[#0f1d3a] hover:text-white"}`}
                    onClick={() => setAssetTab("角色库")}
                  >
                    角色库 ({characterAssets.length})
                  </button>
                  <button
                    type="button"
                    data-selected={assetTab === "场景库"}
                    className={`rounded-lg px-3 py-1.5 text-sm ${assetTab === "场景库" ? "bg-[#12264f] text-white" : "text-[#94a3c6] hover:bg-[#0f1d3a] hover:text-white"}`}
                    onClick={() => setAssetTab("场景库")}
                  >
                    场景库 ({sceneAssets.length})
                  </button>
                </div>
                {assetTab === "角色库" ? (
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {characterAssets.map((c) => (
                      <div key={c.id} className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-3">
                        <div className="h-36 overflow-hidden rounded-lg bg-[#111a2e]">
                          {c.images[0]?.url ? (
                            <img src={c.images[0].url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full items-center justify-center text-[#6f86b6]">暂无形象</div>
                          )}
                        </div>
                        <div className="mt-2 text-sm font-semibold">{c.name}</div>
                        <div className="mt-1 line-clamp-2 text-xs text-[#93a6cc]">{c.description || c.backstory || "暂无描述"}</div>
                        <div className="mt-2 flex gap-2 text-xs">
                          <button type="button" className="rounded bg-[#12264f] px-2 py-1" onClick={() => setEditingCharacter({ ...c })}>
                            编辑
                          </button>
                          <button type="button" className="rounded bg-[#3b1f2a] px-2 py-1 text-[#ffb7c5]" onClick={() => deleteCharacterAsset(c.id)}>
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                    {!characterAssets.length && <div className="text-[#8ba3cb]">暂无角色资产</div>}
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {sceneAssets.map((s) => (
                      <div key={s.id} className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-3">
                        <div className="h-36 overflow-hidden rounded-lg bg-[#111a2e]">
                          {s.imageUrl ? (
                            <img src={s.imageUrl} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full items-center justify-center text-[#6f86b6]">暂无场景图</div>
                          )}
                        </div>
                        <div className="mt-2 text-sm font-semibold">{s.name}</div>
                        <div className="mt-1 line-clamp-2 text-xs text-[#93a6cc]">{s.description || "暂无描述"}</div>
                        <div className="mt-2 flex gap-2 text-xs">
                          <button type="button" className="rounded bg-[#12264f] px-2 py-1" onClick={() => setEditingScene({ ...s })}>
                            编辑
                          </button>
                          <button type="button" className="rounded bg-[#3b1f2a] px-2 py-1 text-[#ffb7c5]" onClick={() => deleteSceneAsset(s.id)}>
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                    {!sceneAssets.length && <div className="text-[#8ba3cb]">暂无场景资产</div>}
                  </div>
                )}
              </div>
            ) : activeMenu === "我的账单" ? (
              <RechargeCenter user={accountUser} mode="billing" onUserUpdated={setAccountUser} />
            ) : activeMenu === "交易记录" ? (
              <RechargeCenter user={accountUser} mode="transactions" onUserUpdated={setAccountUser} />
            ) : activeMenu !== "短剧" ? (
              <div className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-6 text-[#8ba3cb]">
                {activeMenu} 功能建设中
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((d, i) => (
                  <div key={d.id} className="rounded-xl border border-[#1a2744] bg-gradient-to-b from-[#0f1b34] to-[#0a0f1f] p-4 transition hover:border-[#3f66b5]">
                    <button type="button" className="relative h-28 w-full rounded-lg bg-gradient-to-b from-[#2b3d64] to-[#131a2e]" onClick={() => router.push(`/project/${d.id}`)}>
                      <span className="absolute left-2 top-2 rounded bg-[#12264f] px-2 py-0.5 text-xs text-[#cfe2ff]">#{i + 1}</span>
                    </button>
                    <div className="mt-3 text-sm font-medium text-[#f0f5ff]">{d.title}</div>
                    <div className="mt-1 text-xs text-[#7f93b9]">
                      {new Date(d.updatedAt).toLocaleString("zh-CN")}
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="flex gap-2 text-xs text-[#9fb4df]">
                        <span className="rounded border border-[#2b416e] px-2 py-0.5">{episodeCountByDrama[d.id] || 0} 集</span>
                        <span className="rounded border border-[#2b416e] px-2 py-0.5">
                          {characterAssets.filter((x) => x.dramaId === d.id).length} 角
                        </span>
                        <span className="rounded border border-[#2b416e] px-2 py-0.5">
                          {sceneAssets.filter((x) => x.dramaId === d.id).length} 景
                        </span>
                      </div>
                      <button
                        type="button"
                        className="rounded bg-[#3b1f2a] px-2 py-1 text-xs text-[#ffb7c5] hover:bg-[#53283a]"
                        onClick={() => deleteProject(d.id)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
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
      {editingCharacter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-[#1a2744] bg-[#0b132b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-lg font-semibold">编辑角色资产</div>
              <button type="button" className="text-[#93a6cc]" onClick={() => setEditingCharacter(null)}>✕</button>
            </div>
            <div className="grid gap-4 md:grid-cols-[1fr_320px]">
              <div className="rounded-xl border border-[#1a2744] bg-[#070f24] p-3">
                <div className="h-64 overflow-hidden rounded-lg border border-[#1a2744] bg-[#111a2e]">
                  {editingCharacter.images[0]?.url ? (
                    <img src={editingCharacter.images[0].url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[#6f86b6]">暂无形象</div>
                  )}
                </div>
                <div className="mt-2 flex gap-2">
                <label className="inline-block cursor-pointer rounded bg-[#12264f] px-3 py-2 text-sm">
                  替换图片
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.currentTarget.files?.[0];
                      if (!f) return;
                      const url = await readFileAsDataURL(f);
                      const now = new Date().toISOString();
                      const old = editingCharacter.images.find((x) => x.type === "avatar");
                      const images = old
                        ? editingCharacter.images.map((x) => (x.type === "avatar" ? { ...x, url } : x))
                        : [...editingCharacter.images, { id: crypto.randomUUID(), type: "avatar" as const, url, createdAt: now }];
                      setEditingCharacter({ ...editingCharacter, images });
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="rounded bg-[#2c6cff] px-3 py-2 text-sm"
                  disabled={assetAiGenerating}
                  onClick={async () => {
                    setAssetAiGenerating(true);
                    const aiUrl = await generateAssetImage("character", {
                      name: editingCharacter.name,
                      description: editingCharacter.description || "",
                      dramaId: editingCharacter.dramaId,
                      ageGroup: editingCharacter.ageGroup,
                      gender: editingCharacter.gender,
                      backstory: editingCharacter.backstory,
                    });
                    if (aiUrl) {
                      const now = new Date().toISOString();
                      const old = editingCharacter.images.find((x) => x.type === "avatar");
                      const images = old
                        ? editingCharacter.images.map((x) => (x.type === "avatar" ? { ...x, url: aiUrl } : x))
                        : [...editingCharacter.images, { id: crypto.randomUUID(), type: "avatar" as const, url: aiUrl, createdAt: now }];
                      setEditingCharacter({ ...editingCharacter, images });
                    }
                    setAssetAiGenerating(false);
                  }}
                >
                  {assetAiGenerating ? "生成中..." : "AI生成"}
                </button>
                </div>
              </div>
              <div className="space-y-2">
                <input className="w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingCharacter.name} onChange={(e) => setEditingCharacter({ ...editingCharacter, name: e.target.value })} placeholder="角色名称" />
                <input className="w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingCharacter.ageGroup || ""} onChange={(e) => setEditingCharacter({ ...editingCharacter, ageGroup: e.target.value })} placeholder="年龄段" />
                <input className="w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingCharacter.gender || ""} onChange={(e) => setEditingCharacter({ ...editingCharacter, gender: e.target.value })} placeholder="性别" />
                <textarea className="h-24 w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingCharacter.description || ""} onChange={(e) => setEditingCharacter({ ...editingCharacter, description: e.target.value })} placeholder="角色描述" />
                <textarea className="h-24 w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingCharacter.backstory || ""} onChange={(e) => setEditingCharacter({ ...editingCharacter, backstory: e.target.value })} placeholder="背景故事" />
                <div className="flex justify-end gap-2">
                  <button type="button" className="rounded border border-[#39588f] px-3 py-2 text-sm" onClick={() => deleteCharacterAsset(editingCharacter.id)}>删除</button>
                  <button type="button" className="rounded bg-[#2c6cff] px-3 py-2 text-sm" onClick={saveCharacterAsset}>保存</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {editingScene && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-[#1a2744] bg-[#0b132b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-lg font-semibold">编辑场景资产</div>
              <button type="button" className="text-[#93a6cc]" onClick={() => setEditingScene(null)}>✕</button>
            </div>
            <div className="grid gap-4 md:grid-cols-[1fr_320px]">
              <div className="rounded-xl border border-[#1a2744] bg-[#070f24] p-3">
                <div className="h-64 overflow-hidden rounded-lg border border-[#1a2744] bg-[#111a2e]">
                  {editingScene.imageUrl ? <img src={editingScene.imageUrl} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-[#6f86b6]">暂无场景图</div>}
                </div>
                <div className="mt-2 flex gap-2">
                <label className="inline-block cursor-pointer rounded bg-[#12264f] px-3 py-2 text-sm">
                  替换图片
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.currentTarget.files?.[0];
                      if (!f) return;
                      const url = await readFileAsDataURL(f);
                      setEditingScene({ ...editingScene, imageUrl: url });
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="rounded bg-[#2c6cff] px-3 py-2 text-sm"
                  disabled={assetAiGenerating}
                  onClick={async () => {
                    setAssetAiGenerating(true);
                    const aiUrl = await generateAssetImage("scene", {
                      name: editingScene.name,
                      description: editingScene.description || "",
                      dramaId: editingScene.dramaId,
                    });
                    if (aiUrl) setEditingScene({ ...editingScene, imageUrl: aiUrl });
                    setAssetAiGenerating(false);
                  }}
                >
                  {assetAiGenerating ? "生成中..." : "AI生成"}
                </button>
                </div>
              </div>
              <div className="space-y-2">
                <input className="w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingScene.name} onChange={(e) => setEditingScene({ ...editingScene, name: e.target.value })} placeholder="场景名称" />
                <textarea className="h-56 w-full rounded border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm" value={editingScene.description || ""} onChange={(e) => setEditingScene({ ...editingScene, description: e.target.value })} placeholder="场景描述" />
                <div className="flex justify-end gap-2">
                  <button type="button" className="rounded border border-[#39588f] px-3 py-2 text-sm" onClick={() => deleteSceneAsset(editingScene.id)}>删除</button>
                  <button type="button" className="rounded bg-[#2c6cff] px-3 py-2 text-sm" onClick={saveSceneAsset}>保存</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {contactOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#1a2744] bg-[#0b132b] p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-lg font-semibold">联系我们（企业微信）</div>
              <button type="button" className="text-[#93a6cc]" onClick={() => setContactOpen(false)}>
                ✕
              </button>
            </div>
            {wecomQr ? (
              <img src={wecomQr} alt="企业微信二维码" className="mx-auto h-64 w-64 rounded-lg border border-[#1a2744] bg-white p-2" onError={() => setWecomQr("")} />
            ) : (
              <div className="rounded-lg border border-dashed border-[#2b416e] p-4 text-sm text-[#93a6cc]">
                未检测到内置二维码。请将图片放到 `public/wecom/wecom-qr.png`。
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
