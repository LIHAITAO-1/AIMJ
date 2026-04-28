"use client";

import { useEffect, useState } from "react";
import { db } from "@/lib/db";
import type { Shot } from "@/lib/types";

type Props = {
  shot: Shot;
  className?: string;
  /** 任意镜头缓存更新后传入以刷新缩略图 */
  cacheRev?: number;
};

/** 有本地缓存则优先 blob: URL，否则用远程地址（与制作页主预览逻辑一致） */
export function CachedShotVideoPreview({ shot, className, cacheRev = 0 }: Props) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    let blobUrl: string | null = null;
    let cancelled = false;
    const remote = shot.videoFragmentUrl?.trim() || "";
    if (!remote) {
      setSrc("");
      return () => {};
    }
    if (/\.m3u8(\?|#|$)/i.test(remote)) {
      setSrc(remote);
      return () => {};
    }
    (async () => {
      try {
        const row = await db.shotVideoCaches.get(shot.id);
        if (cancelled) return;
        if (row?.remoteUrl === remote && row.blob?.size) {
          blobUrl = URL.createObjectURL(row.blob);
          setSrc(blobUrl);
        } else {
          setSrc(remote);
        }
      } catch {
        if (!cancelled) setSrc(remote);
      }
    })();
    return () => {
      cancelled = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [shot.id, shot.videoFragmentUrl, cacheRev]);

  if (!src) return <div className={className} />;
  return <video src={src} className={className} muted playsInline preload="metadata" />;
}
