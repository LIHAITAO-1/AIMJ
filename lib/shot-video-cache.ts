import { db } from "@/lib/db";

/** 可拉取为单文件的直链；m3u8(HLS) 为多切片流，不在此缓存 */
export function isOfflineCacheableVideoUrl(url: string): boolean {
  const u = url.trim();
  return /^https:\/\//i.test(u) && !/\.m3u8(\?|#|$)/i.test(u);
}

/**
 * 经本站代理拉取视频并写入 IndexedDB；成功后同设备播放优先走本地 Blob，不依赖厂商 CDN 签链是否过期。
 */
export async function cacheShotVideoLocally(shotId: string, remoteUrl: string): Promise<boolean> {
  if (!isOfflineCacheableVideoUrl(remoteUrl)) return false;
  try {
    const res = await fetch("/api/proxy-media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: remoteUrl.trim() }),
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    if (blob.size < 64) return false;
    const mime = blob.type || "video/mp4";
    await db.shotVideoCaches.put({
      shotId,
      remoteUrl: remoteUrl.trim(),
      mime,
      blob,
      savedAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function deleteShotVideoCache(shotId: string): Promise<void> {
  await db.shotVideoCaches.delete(shotId);
}
