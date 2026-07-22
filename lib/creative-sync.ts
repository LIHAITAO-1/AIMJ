"use client";

import { db } from "@/lib/db";
import {
  isCreativeWriteSuspended,
  readLocalCreativeSnapshot,
  replaceLocalCreativeSnapshot,
  type CreativeSnapshot,
} from "@/lib/creative-local";
import { getCurrentUserId } from "@/lib/auth";

const SYNC_META_KEY = "aimj_creative_sync_meta";
const REMOTE_SYNC_PATH = "/api/creative/sync";
export const CREATIVE_SYNC_EVENT = "aimj:creative-synced";

type SyncMeta = {
  userId: string;
  syncedAt: string;
};

let started = false;
let syncTimer: number | null = null;
let syncing = false;
let lastHash = "";
let currentUserId = "";
let focusHandlerBound = false;
let creativeHooksBound = false;

export function startCreativeSync(userId: string): void {
  if (typeof window === "undefined") return;
  currentUserId = userId;
  if (!creativeHooksBound) {
    const creativeTables = [db.dramas, db.chapters, db.characters, db.scenes, db.voices, db.shots, db.works];
    for (const table of creativeTables) {
      table.hook("creating", onStorageChange);
      table.hook("updating", onStorageChange);
      table.hook("deleting", onStorageChange);
    }
    creativeHooksBound = true;
  }

  if (!focusHandlerBound) {
    window.addEventListener("focus", handleWindowFocus);
    focusHandlerBound = true;
  }

  if (started) return;
  started = true;
  void syncNow("startup");
}

export function stopCreativeSync(): void {
  started = false;
  currentUserId = "";
  if (syncTimer) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
}

export async function syncNow(
  reason: "startup" | "timer" | "focus" | "manual",
  options?: { authoritative?: boolean },
): Promise<void> {
  if (syncing) return;
  const userId = currentUserId || getCurrentUserId();
  if (!userId) return;

  syncing = true;
  try {
    const localSnapshot = await readLocalCreativeSnapshot(userId);
    const snapshotHash = hashSnapshot(localSnapshot);
    if (reason !== "startup" && snapshotHash === lastHash) {
      return;
    }
    const syncMeta = readSyncMeta();

    const response = await fetch(REMOTE_SYNC_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reason,
        hasSyncedBefore: syncMeta?.userId === userId,
        authoritative: Boolean(options?.authoritative),
        snapshot: localSnapshot,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(String(data.error || "创作数据同步失败"));
    }

    const remoteSnapshot = (data.snapshot || {}) as CreativeSnapshot;
    await replaceLocalCreativeSnapshot(userId, remoteSnapshot);
    lastHash = hashSnapshot(remoteSnapshot);
    writeSyncMeta({ userId, syncedAt: new Date().toISOString() });
    window.dispatchEvent(new CustomEvent(CREATIVE_SYNC_EVENT, { detail: { userId, reason } }));

    if (reason === "startup" && snapshotHash !== lastHash) {
      // 首次启动或远程有新数据时，下一轮继续对齐一次，避免局部竞争状态。
      window.setTimeout(() => {
        void syncNow("manual");
      }, 300);
    }
  } catch (error) {
    console.error("Creative sync failed:", error);
  } finally {
    syncing = false;
  }
}

function scheduleSync(): void {
  if (typeof window === "undefined") return;
  if (isCreativeWriteSuspended()) return;
  if (syncTimer) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    void syncNow("timer");
  }, 1500);
}

function onStorageChange(): void {
  scheduleSync();
}

function handleWindowFocus(): void {
  void syncNow("focus");
}

function readSyncMeta(): SyncMeta | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SyncMeta;
  } catch {
    return null;
  }
}

function writeSyncMeta(meta: SyncMeta): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
}

function hashSnapshot(snapshot: CreativeSnapshot): string {
  return JSON.stringify({
    dramas: snapshot.dramas.map((item) => [item.id, item.updatedAt]),
    chapters: snapshot.chapters.map((item) => [item.id, item.updatedAt]),
    characters: snapshot.characters.map((item) => [item.id, item.updatedAt]),
    scenes: snapshot.scenes.map((item) => [item.id, item.updatedAt]),
    voices: snapshot.voices.map((item) => [item.id, item.updatedAt]),
    shots: snapshot.shots.map((item) => [item.id, item.updatedAt]),
    works: snapshot.works.map((item) => [item.id, item.updatedAt]),
  });
}
