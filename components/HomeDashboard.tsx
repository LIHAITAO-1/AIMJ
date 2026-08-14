"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { APP_NAME, ADMIN_EMAIL } from "@/lib/brand";
import { db } from "@/lib/db";
import { ACCOUNT_BALANCE_CHANGED_EVENT } from "@/lib/account-events";
import { CREATIVE_SYNC_EVENT, syncNow } from "@/lib/creative-sync";
import { withCreativeWriteSuspended } from "@/lib/creative-local";
import { getCurrentUser } from "@/lib/auth";
import { formatPoints, getUserPointsBalance } from "@/lib/recharge";
import type { Character, Drama, Scene, User } from "@/lib/types";
import CreateProjectModal, { type CreateProjectValues } from "@/components/CreateProjectModal";
import RechargeCenter from "@/components/RechargeCenter";
import { createId } from "@/lib/id";

const MENUS = ["短剧项目", "资产管理", "充值中心", "积分流水"] as const;

function isAdminUser(user: User): boolean {
  const normalizedEmail = (user.email || "").toLowerCase();
  const normalizedUsername = (user.username || "").toLowerCase();
  return Boolean(user.isAdmin) || normalizedEmail === ADMIN_EMAIL || normalizedUsername === ADMIN_EMAIL;
}

export default function HomeDashboard({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => void;
}) {
  const router = useRouter();
  const [projects, setProjects] = useState<Drama[]>([]);
  const [characterAssets, setCharacterAssets] = useState<Character[]>([]);
  const [sceneAssets, setSceneAssets] = useState<Scene[]>([]);
  const [accountUser, setAccountUser] = useState(user);
  const [episodeCountByDrama, setEpisodeCountByDrama] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<(typeof MENUS)[number]>("短剧项目");

  const isAdmin = isAdminUser(accountUser);

  const refreshDashboard = useCallback(async () => {
    setLoading(true);
    const dramas = await db.dramas.where("userId").equals(user.id).reverse().sortBy("updatedAt");
    setProjects(dramas);

    const ids = dramas.map((item) => item.id);
    if (!ids.length) {
      setCharacterAssets([]);
      setSceneAssets([]);
      setEpisodeCountByDrama({});
      setLoading(false);
      return;
    }

    const [chars, scenes, chapters] = await Promise.all([
      db.characters.where("dramaId").anyOf(ids).reverse().sortBy("updatedAt"),
      db.scenes.where("dramaId").anyOf(ids).reverse().sortBy("updatedAt"),
      db.chapters.where("dramaId").anyOf(ids).toArray(),
    ]);

    setCharacterAssets(chars.filter((item) => item.images.some((img) => Boolean(img.url))));
    setSceneAssets(scenes.filter((item) => Boolean(item.imageUrl)));

    const countMap: Record<string, number> = {};
    for (const chapter of chapters) {
      countMap[chapter.dramaId] = (countMap[chapter.dramaId] || 0) + 1;
    }
    setEpisodeCountByDrama(countMap);
    setLoading(false);
  }, [user.id]);

  useEffect(() => {
    refreshDashboard();
  }, [refreshDashboard]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleSynced = () => {
      void refreshDashboard();
    };
    window.addEventListener(CREATIVE_SYNC_EVENT, handleSynced);
    return () => window.removeEventListener(CREATIVE_SYNC_EVENT, handleSynced);
  }, [refreshDashboard]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleBalanceChanged = () => {
      void getCurrentUser().then((nextUser) => {
        if (!nextUser) return;
        setAccountUser({
          ...nextUser,
          isAdmin: isAdminUser(nextUser),
        });
      });
    };
    window.addEventListener(ACCOUNT_BALANCE_CHANGED_EVENT, handleBalanceChanged);
    return () => window.removeEventListener(ACCOUNT_BALANCE_CHANGED_EVENT, handleBalanceChanged);
  }, []);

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
              email: user.email,
              isAdmin,
              status: user.status ?? localUser.status,
              pointsBalance: localUser.pointsBalance ?? user.pointsBalance ?? 0,
              totalRechargedCents: localUser.totalRechargedCents ?? user.totalRechargedCents ?? 0,
              totalBonusPoints: localUser.totalBonusPoints ?? user.totalBonusPoints ?? 0,
            }
          : { ...user, isAdmin },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, user]);

  const stats = useMemo(
    () => [
      { label: "项目数", value: String(projects.length) },
      { label: "角色资产", value: String(characterAssets.length) },
      { label: "场景资产", value: String(sceneAssets.length) },
      { label: "积分余额", value: formatPoints(getUserPointsBalance(accountUser)) },
    ],
    [accountUser, characterAssets.length, projects.length, sceneAssets.length],
  );

  async function createProject(values: CreateProjectValues) {
    const id = createId();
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

    try {
      await db.dramas.add(item);
      await refreshDashboard();
      setCreateOpen(false);
      router.push(`/project/${id}`);
    } catch (error) {
      console.error("Create project failed:", error);
      throw new Error("创建项目失败，请检查浏览器本地存储权限后重试。");
    }
  }

  async function deleteProject(dramaId: string) {
    if (!confirm("确认删除这个项目以及其章节、角色、场景、镜头和作品吗？")) return;

    await withCreativeWriteSuspended(async () => {
      await db.transaction("rw", db.tables, async () => {
        const chapters = await db.chapters.where("dramaId").equals(dramaId).toArray();
        const chapterIds = chapters.map((item) => item.id);
        if (chapterIds.length) await db.shots.where("chapterId").anyOf(chapterIds).delete();
        await db.works.where("dramaId").equals(dramaId).delete();
        await db.voices.where("dramaId").equals(dramaId).delete();
        await db.scenes.where("dramaId").equals(dramaId).delete();
        await db.characters.where("dramaId").equals(dramaId).delete();
        await db.chapters.where("dramaId").equals(dramaId).delete();
        await db.dramas.delete(dramaId);
      });
    });
    await refreshDashboard();
    await syncNow("manual", { authoritative: true });
  }

  function renderProjects() {
    if (loading) {
      return <div className="text-stage-soft">正在加载项目...</div>;
    }

    if (!projects.length) {
      return (
        <div className="glass-card">
          <p className="section-kicker">Projects</p>
          <h3 className="mt-2 text-xl font-semibold text-white">先创建你的第一个短剧项目</h3>
          <p className="mt-2 max-w-2xl text-sm text-stage-soft">
            项目会承载剧本、角色、场景、音色和后续视频制作数据。先建一个项目，我们就能继续往下走。
          </p>
          <button type="button" className="btn-primary mt-5" onClick={() => setCreateOpen(true)}>
            新建项目
          </button>
        </div>
      );
    }

    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {projects.map((item) => (
          <div key={item.id} className="glass-card p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-white">{item.title}</h3>
                <p className="mt-1 text-xs text-stage-soft">{new Date(item.updatedAt).toLocaleString("zh-CN")}</p>
              </div>
              <span className="glass-pill text-xs">{item.aspectRatio || "9:16"}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs text-stage-soft">
              <span className="glass-pill">{item.genre || "通用"}</span>
              <span className="glass-pill">{episodeCountByDrama[item.id] || 0} 章</span>
              <span className="glass-pill">
                {characterAssets.filter((asset) => asset.dramaId === item.id).length} 角色
              </span>
              <span className="glass-pill">
                {sceneAssets.filter((asset) => asset.dramaId === item.id).length} 场景
              </span>
            </div>
            <div className="mt-5 flex gap-3">
              <button type="button" className="btn-primary flex-1" onClick={() => router.push(`/project/${item.id}`)}>
                进入项目
              </button>
              <button type="button" className="btn-ghost-danger" onClick={() => deleteProject(item.id)}>
                删除
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  function renderAssets() {
    return (
      <div className="grid gap-5 xl:grid-cols-2">
        <section className="glass-card">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="section-kicker">Characters</p>
              <h3 className="text-lg font-semibold text-white">角色资产</h3>
            </div>
            <span className="text-xs text-stage-soft">{characterAssets.length} 项</span>
          </div>
          <div className="space-y-3">
            {characterAssets.length ? (
              characterAssets.map((item) => (
                <div key={item.id} className="glass-row flex gap-3">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-white/5">
                    {item.images[0]?.url ? (
                      <img src={item.images[0].url} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-stage-soft">无图</div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-white">{item.name}</div>
                    <div className="mt-1 line-clamp-2 text-xs text-stage-soft">
                      {item.description || item.backstory || "暂未填写角色描述。"}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <EmptyCard text="还没有可复用的角色资产。" />
            )}
          </div>
        </section>

        <section className="glass-card">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <p className="section-kicker">Scenes</p>
              <h3 className="text-lg font-semibold text-white">场景资产</h3>
            </div>
            <span className="text-xs text-stage-soft">{sceneAssets.length} 项</span>
          </div>
          <div className="space-y-3">
            {sceneAssets.length ? (
              sceneAssets.map((item) => (
                <div key={item.id} className="glass-row flex gap-3">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-white/5">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-stage-soft">无图</div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-white">{item.name}</div>
                    <div className="mt-1 line-clamp-2 text-xs text-stage-soft">{item.description || "暂未填写场景描述。"}</div>
                  </div>
                </div>
              ))
            ) : (
              <EmptyCard text="还没有可复用的场景资产。" />
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="bg-stage min-h-screen">
      <div className="flex w-full gap-6 px-4 py-4 lg:px-6">
        <aside className="glass-card sticky top-4 hidden h-[calc(100vh-2rem)] w-72 shrink-0 flex-col justify-between lg:flex">
          <div>
            <div className="mb-8">
              <div className="section-kicker">Studio</div>
              <div className="mt-2 text-2xl font-semibold text-white">{APP_NAME}</div>
              <p className="mt-2 text-sm text-stage-soft">围绕账号、创作、充值和后台管理的一体化工作台。</p>
            </div>
            <nav className="space-y-2">
              <Link href="/scripts" className="glass-option block w-full text-left">
                <div className="font-medium text-white">剧本库</div>
                <div className="mt-1 text-xs text-stage-soft">批量整理与阅读</div>
              </Link>
              {MENUS.map((name) => (
                <button
                  key={name}
                  type="button"
                  data-selected={activeMenu === name}
                  onClick={() => setActiveMenu(name)}
                  className="glass-option w-full text-left"
                >
                  <div className="font-medium text-white">{name}</div>
                </button>
              ))}
            </nav>
          </div>

          <div className="space-y-4">
            <div className="glass-panel">
              <div className="text-sm font-medium text-white">{accountUser.username}</div>
              <div className="mt-1 text-xs text-stage-soft">{accountUser.email || "未绑定邮箱"}</div>
              <div className="mt-3 text-sm text-stage-gold">{formatPoints(getUserPointsBalance(accountUser))} 积分</div>
            </div>
            <div className="flex gap-3 text-sm">
              {isAdmin && (
                <Link href="/admin" className="btn-secondary flex-1">
                  后台
                </Link>
              )}
              <button type="button" className="btn-ghost-danger flex-1" onClick={onLogout}>
                退出登录
              </button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1 space-y-5">
          <section
            className="glass-card hero-sheen workspace-hero overflow-hidden"
            style={{ backgroundImage: "url('/workspace/workspace-hero.png')" }}
          >
            <div className="workspace-hero-overlay" />
            <div className="relative grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
              <div>
                <p className="section-kicker">Workspace</p>
                <h1 className="mt-2 text-4xl font-semibold text-white md:text-5xl">欢迎回来，{accountUser.username}</h1>
                <p className="mt-3 max-w-2xl text-sm leading-7 text-stage-soft">
                  这里是你的叮咛短剧工作台。项目、资产、充值与后台权限已经统一整理到这一套深色玻璃界面里，现在可以直接继续创作了。
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
                    新建项目
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setActiveMenu("充值中心")}>
                    去充值
                  </button>
                  {isAdmin && (
                    <Link href="/admin" className="btn-secondary">
                      后台管理
                    </Link>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {stats.map((item) => (
                  <div key={item.label} className="glass-panel">
                    <div className="text-sm text-stage-soft">{item.label}</div>
                    <div className="mt-3 text-3xl font-semibold text-white">{item.value}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {isAdmin && (
            <section className="glass-card lg:hidden">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="section-kicker">Admin</p>
                  <h3 className="mt-1 text-lg font-semibold text-white">管理员入口</h3>
                  <p className="mt-2 text-sm text-stage-soft">你当前登录的是管理员邮箱，可直接进入后台查看成员、订单和积分数据。</p>
                </div>
                <Link href="/admin" className="btn-primary">
                  打开后台
                </Link>
              </div>
            </section>
          )}

          {activeMenu === "短剧项目" && renderProjects()}
          {activeMenu === "资产管理" && renderAssets()}
          {activeMenu === "充值中心" && <RechargeCenter user={accountUser} mode="billing" onUserUpdated={setAccountUser} />}
          {activeMenu === "积分流水" && (
            <RechargeCenter user={accountUser} mode="transactions" onUserUpdated={setAccountUser} />
          )}
        </main>
      </div>

      <CreateProjectModal open={createOpen} onClose={() => setCreateOpen(false)} onCreate={createProject} />
    </div>
  );
}

function EmptyCard({ text }: { text: string }) {
  return <div className="rounded-2xl border border-dashed border-white/12 p-5 text-sm text-stage-soft">{text}</div>;
}
