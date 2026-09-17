"use client";

import { useEffect, useRef, useState } from "react";
import { persistLegacyAutoImageUrl } from "@/lib/auto-studio/media";

type LoadingImageProps = {
  src?: string;
  alt: string;
  onPersistentUrl?: (url: string) => void;
};

export function LoadingImage({ src, alt, onPersistentUrl }: LoadingImageProps) {
  const normalizedSrc = typeof src === "string" ? src.trim() : "";
  const [settledSrc, setSettledSrc] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const migrationAttempted = useRef("");
  const isSystemPlaceholder = normalizedSrc.startsWith("/styles/");
  const showImage = Boolean(normalizedSrc) && !isSystemPlaceholder && !imageFailed;
  const loading = showImage && settledSrc !== normalizedSrc;

  useEffect(() => {
    setSettledSrc("");
    setImageFailed(false);
  }, [normalizedSrc]);

  useEffect(() => {
    if (loading || !normalizedSrc || migrationAttempted.current === normalizedSrc) return;
    const source = new URL(normalizedSrc, window.location.origin);
    if (source.pathname !== "/api/auto/images/file" || !onPersistentUrl) return;
    migrationAttempted.current = normalizedSrc;
    let cancelled = false;
    void persistLegacyAutoImageUrl(normalizedSrc)
      .then((url) => {
        if (!cancelled && url !== normalizedSrc) onPersistentUrl(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [loading, normalizedSrc, onPersistentUrl]);

  return (
    <div className="auto-image-loading" aria-busy={loading}>
      {loading && <span className="result-spinner auto-media-spinner" aria-hidden="true" />}
      {showImage ? (
        <img
          src={normalizedSrc}
          alt={alt}
          onLoad={() => setSettledSrc(normalizedSrc)}
          onError={() => {
            setImageFailed(true);
            setSettledSrc(normalizedSrc);
          }}
        />
      ) : (
        <span className="auto-image-fallback" aria-hidden="true" />
      )}
    </div>
  );
}

export function LoadingVideo({ src }: { src: string }) {
  const normalizedSrc = src.trim();
  const [settledSrc, setSettledSrc] = useState("");
  const loading = Boolean(normalizedSrc) && settledSrc !== normalizedSrc;

  useEffect(() => {
    if (!normalizedSrc) setSettledSrc("");
  }, [normalizedSrc]);

  return (
    <div className={`result-video-frame ${loading ? "is-loading" : ""}`}>
      {loading && <span className="result-spinner auto-media-spinner" aria-hidden="true" />}
      {normalizedSrc ? (
        <video
          src={normalizedSrc}
          controls
          playsInline
          onLoadedData={() => setSettledSrc(normalizedSrc)}
          onCanPlay={() => setSettledSrc(normalizedSrc)}
          onError={() => setSettledSrc(normalizedSrc)}
        />
      ) : null}
    </div>
  );
}
