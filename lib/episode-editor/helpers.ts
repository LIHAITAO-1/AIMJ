import type { ShotVideoTask } from "@/lib/types";

export type FrameType = "keyframe" | "startFrame" | "endFrame";
export type RefMode = "single" | "first-last";
export type Resolution = ShotVideoTask["resolution"];
export type VideoAspectRatio = "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
export type JimengMode = ShotVideoTask["mode"];
export type VideoGenProvider = ShotVideoTask["provider"];
export type SingleImageVideoMode = "image2video-first" | "image2video-camera";

export type ShotAssetState = {
  keyframeUrl?: string;
  startFrameUrl?: string;
  endFrameUrl?: string;
  keyframePrompt: string;
  startFramePrompt: string;
  endFramePrompt: string;
  videoPrompt: string;
  actionPrompt: string;
  sfx: string;
  bgm: string;
  dialogue: string;
  imageModel: string;
  videoModel: string;
  lens: string;
  movement: string;
  angle: string;
  selectedCharacterIds?: string[];
  backgroundOverrideUrl?: string;
  /** Canonical video frame selection. Legacy refMode is retained for migration. */
  frameMode?: "first-last" | "single";
  textToVideoEnabled?: boolean;
  promptVersion?: string;
  promptGeneratedAt?: string;
  frameGenerationStatus?: "idle" | "prompting" | "generating" | "done" | "partial" | "failed" | "cancelled";
  frameGenerationError?: string;
  refMode: RefMode;
  singleImageVideoMode: SingleImageVideoMode;
  resolution: Resolution;
  videoAspectRatio: VideoAspectRatio;
  durationSec: number;
  singleRefUrl?: string;
  startRefUrl?: string;
  endRefUrl?: string;
  referenceVideoUrl?: string;
  referenceAudioUrl?: string;
  generateAudio?: boolean;
  usePrevEndAsStart?: boolean;
  useNextStartAsEnd?: boolean;
  compactVideoRiskPrompt?: boolean;
};

const STORYBOARD_LABEL_MAP: Record<string, string> = {
  standard: "标准",
  "key frame": "关键帧",
  "close-up": "特写",
  "medium shot": "中景",
  "wide shot": "远景",
  "long shot": "远景",
  "eye-level": "平视",
  "low-angle": "仰视",
  "high-angle": "俯视",
  static: "静止",
  pan: "横摇",
  tilt: "俯仰",
  "push in": "推近",
  "pull out": "拉远",
  tracking: "跟拍",
  zoom: "缩放",
};

export function normalizeStoryboardLabel(value: string | undefined, fallback: string): string {
  const normalized = (value || "").trim();
  return STORYBOARD_LABEL_MAP[normalized.toLowerCase()] || normalized || fallback;
}

export function isSeedanceVideoModel(videoModel: string): boolean {
  return videoModel === "Seedance 2 mini" || videoModel === "Seedance 2.0";
}

export function getSeedanceModelKey(videoModel: string): "seedance-mini" | "seedance-pro" {
  return videoModel === "Seedance 2.0" ? "seedance-pro" : "seedance-mini";
}

export function getVideoProviderByModel(videoModel: string): VideoGenProvider {
  if (videoModel === "MiniMax视频") return "minimax";
  if (videoModel === "MiniMax H3 (本地 RTX 4090)") return "minimax-h3";
  if (isSeedanceVideoModel(videoModel)) return "seedance";
  return "jimeng";
}

export function snapJimengUiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 5);
  return n <= 7 ? 5 : 10;
}

export function snapMiniMaxUiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 6);
  return n <= 8 ? 6 : 10;
}

export function snapSeedanceUiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 5);
  return Math.max(4, Math.min(15, n));
}

export function snapH3UiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 4);
  return Math.max(4, Math.min(15, n));
}

export function coerceResolutionForVideoModel(videoModel: string, resolution: string | undefined): Resolution {
  const isMini = videoModel === "MiniMax视频";
  const isH3 = videoModel === "MiniMax H3 (本地 RTX 4090)";
  const isSeedanceMini = videoModel === "Seedance 2 mini";
  const isSeedancePro = videoModel === "Seedance 2.0";
  let r = String(resolution || "");
  if (r === "480p") r = isMini ? "768p" : "720p";
  if (isMini) return r === "1080p" ? "1080p" : "768p";
  if (isH3) return "768p";
  if (isSeedanceMini) return "720p";
  if (isSeedancePro) return r === "1080p" ? "1080p" : "720p";
  return r === "1080p" ? "1080p" : "720p";
}

export function migrateShotAssetsFromStorage(parsed: Record<string, ShotAssetState>): Record<string, ShotAssetState> {
  const out: Record<string, ShotAssetState> = {};
  for (const [id, asset] of Object.entries(parsed)) {
    if (!asset || typeof asset !== "object") continue;
    const videoModel = asset.videoModel || "Seedance 2 mini";
    const duration = Number(asset.durationSec);
    const durationSec = Number.isFinite(duration)
      ? videoModel === "MiniMax视频" ? snapMiniMaxUiDurationSec(duration)
        : videoModel === "MiniMax H3 (本地 RTX 4090)" ? snapH3UiDurationSec(duration)
          : isSeedanceVideoModel(videoModel) ? snapSeedanceUiDurationSec(duration)
            : snapJimengUiDurationSec(duration)
      : videoModel === "MiniMax视频" ? 6
        : videoModel === "MiniMax H3 (本地 RTX 4090)" ? 4
          : isSeedanceVideoModel(videoModel) ? 5 : 5;
    out[id] = {
      ...asset,
      frameMode: asset.frameMode || (asset.refMode === "single" ? "single" : "first-last"),
      singleImageVideoMode: asset.singleImageVideoMode || "image2video-camera",
      resolution: coerceResolutionForVideoModel(videoModel, asset.resolution as string),
      durationSec,
      usePrevEndAsStart: asset.usePrevEndAsStart === true,
      useNextStartAsEnd: asset.useNextStartAsEnd === true,
    };
  }
  return out;
}

export function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

export async function uploadDataUrlToCloud(dataUrl: string, filename: string): Promise<string | null> {
  try {
    const response = await fetch("/api/storage/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl, filename }) });
    const data = await response.json();
    if (!response.ok) return null;
    return data.url || null;
  } catch {
    return null;
  }
}

export async function readFileAsCloudUrl(file: File, fallbackPrefix: string): Promise<string> {
  const dataUrl = await readFileAsDataURL(file);
  const ext = file.name.split(".").pop() || "png";
  const cloudUrl = await uploadDataUrlToCloud(dataUrl, `${fallbackPrefix}.${ext}`);
  return cloudUrl || dataUrl;
}

export function svgPlaceholderDataUrl(title: string, width = 768, height = 1024): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0%" stop-color="#0b1636" /><stop offset="100%" stop-color="#1f315d" /></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)" /><text x="50%" y="48%" fill="#d9e7ff" font-size="24" text-anchor="middle" font-family="Arial, sans-serif">AI预览图</text><text x="50%" y="56%" fill="#8fb2ee" font-size="16" text-anchor="middle" font-family="Arial, sans-serif">${title.replace(/[<>&"]/g, "").slice(0, 42)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function isVideoAspectRatio(value: string | undefined): value is VideoAspectRatio {
  return value === "16:9" || value === "9:16" || value === "4:3" || value === "3:4" || value === "1:1";
}

export function stripText2ImageWords(text: string): string {
  return (text || "").replace(/适合文生图/g, "").trim();
}

export function appendProjectStyleToDescription(description: string, projectStylePrompt?: string): string {
  const cleanedDesc = stripText2ImageWords(description || "");
  const style = (projectStylePrompt || "").trim();
  if (!style) return cleanedDesc;
  const line = `项目风格提示词：${style}`;
  if (cleanedDesc.includes(line)) return cleanedDesc;
  return cleanedDesc ? `${cleanedDesc}\n${line}` : line;
}
