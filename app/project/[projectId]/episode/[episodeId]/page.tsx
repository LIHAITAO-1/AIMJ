"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { db } from "@/lib/db";
import { formatJimengVideoErrorForUser } from "@/lib/jimeng-errors";
import { seededImageUrl } from "@/lib/aiExtract";
import { emitAccountBalanceChanged } from "@/lib/account-events";
import { fetchGeneratedImageWithJimengPoll } from "@/lib/fetch-generated-image";
import { getStylePromptByPresetId } from "@/lib/stylePrompt";
import { cacheShotVideoLocally, deleteShotVideoCache } from "@/lib/shot-video-cache";
import { CachedShotVideoPreview } from "@/components/CachedShotVideo";
import { APP_NAME } from "@/lib/brand";
import type { Chapter, Character, Drama, Scene, Shot, ShotVideoTask, Work } from "@/lib/types";
import { createId } from "@/lib/id";

const STEPS = ["剧本", "角色", "场景", "分镜", "制作", "作品"] as const;
const STEP_KEYS = ["script", "characters", "scenes", "storyboard", "production", "works"] as const;
type StepKey = (typeof STEP_KEYS)[number];

const STEP_META: Record<
  StepKey,
  {
    title: string;
    description: string;
  }
> = {
  script: {
    title: "剧本整理",
    description: "先确认本集剧本内容，后面的角色、场景和分镜都会围绕这份文本展开。",
  },
  characters: {
    title: "角色设定",
    description: "为本集涉及的角色补齐形象与设定，方便后续关键帧和视频生成保持一致。",
  },
  scenes: {
    title: "场景设定",
    description: "整理本集场景素材，让分镜和镜头生成始终落在统一空间里。",
  },
  storyboard: {
    title: "分镜拆解",
    description: "把剧本拆成具体镜头，并提前确认时长、角色和场景关联。",
  },
  production: {
    title: "镜头制作",
    description: "围绕单个镜头生成关键帧、参考图和视频片段，再组合成完整作品。",
  },
  works: {
    title: "作品输出",
    description: "查看已生成的成片，下载、复核或继续调整制作结果。",
  },
};

const AGE_OPTIONS = ["婴儿", "幼儿", "儿童", "青少年", "青年", "成年", "中年", "年长者", "老年"];
const GENDER_OPTIONS = ["男", "女", "其他"];
const LENS_OPTIONS = ["特写", "中景", "远景", "超远景", "主观视角", "过肩"];
const MOVEMENT_OPTIONS = ["静止", "平移", "俯仰", "缩放", "跟踪", "环绕", "摇臂", "手持"];
const ANGLE_OPTIONS = ["俯视", "仰视", "平视", "侧面", "背面", "鸟瞰", "虫视"];

const STORYBOARD_LABEL_MAP: Record<string, string> = {
  "standard": "标准",
  "key frame": "关键帧",
  "close-up": "特写",
  "medium shot": "中景",
  "wide shot": "远景",
  "long shot": "远景",
  "eye-level": "平视",
  "low-angle": "仰视",
  "high-angle": "俯视",
  "static": "静止",
  "pan": "横摇",
  "tilt": "俯仰",
  "push in": "推近",
  "pull out": "拉远",
  "tracking": "跟拍",
  "zoom": "缩放",
};

function normalizeStoryboardLabel(value: string | undefined, fallback: string): string {
  const normalized = (value || "").trim();
  return STORYBOARD_LABEL_MAP[normalized.toLowerCase()] || normalized || fallback;
}

type CharacterDraft = {
  id?: string;
  name: string;
  ageGroup: string;
  gender: string;
  description: string;
  backstory: string;
  imageUrl?: string;
};

type SceneDraft = {
  id?: string;
  name: string;
  description: string;
  imageUrl?: string;
};

type FrameType = "keyframe" | "startFrame" | "endFrame";
type RefMode = "single" | "first-last";
/** 即梦：720p / 1080p；MiniMax：768p / 1080p */
type Resolution = ShotVideoTask["resolution"];
type VideoAspectRatio = "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
type JimengMode = ShotVideoTask["mode"];
type VideoGenProvider = ShotVideoTask["provider"];
type SingleImageVideoMode = "image2video-first" | "image2video-camera";

const JIMENG_VIDEO_MODEL = "即梦视频";
const MINIMAX_VIDEO_MODEL = "MiniMax视频";
const MINIMAX_H3_VIDEO_MODEL = "MiniMax H3 (本地 RTX 4090)";
const SEEDANCE_MINI_VIDEO_MODEL = "Seedance 2 mini";
const SEEDANCE_PRO_VIDEO_MODEL = "Seedance 2.0";

function isSeedanceVideoModel(videoModel: string): boolean {
  return videoModel === SEEDANCE_MINI_VIDEO_MODEL || videoModel === SEEDANCE_PRO_VIDEO_MODEL;
}

function getSeedanceModelKey(videoModel: string): "seedance-mini" | "seedance-pro" {
  return videoModel === SEEDANCE_PRO_VIDEO_MODEL ? "seedance-pro" : "seedance-mini";
}

function getVideoProviderByModel(videoModel: string): VideoGenProvider {
  if (videoModel === MINIMAX_VIDEO_MODEL) return "minimax";
  if (videoModel === MINIMAX_H3_VIDEO_MODEL) return "minimax-h3";
  if (isSeedanceVideoModel(videoModel)) return "seedance";
  return "jimeng";
}

type ShotAssetState = {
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
  /** Seedance：使用上一镜头尾帧作为本镜头首帧参考 */
  usePrevEndAsStart?: boolean;
  /** Seedance：使用下一镜头首帧作为本镜头尾帧参考 */
  useNextStartAsEnd?: boolean;
  /** 开启后视频接口只送短 prompt，减少「Text Risk」类风控误杀（图生视频仍以参考图为主） */
  compactVideoRiskPrompt?: boolean;
};

type FrameReferenceItem = {
  label: string;
  url: string;
  source: "scene" | "character";
  characterId?: string;
  characterName?: string;
  sceneName?: string;
};

function getCharacterPrimaryImageUrl(character: Character | null | undefined): string {
  if (!character?.images?.length) return "";
  const avatar = character.images.find((img) => img.type === "avatar" && img.url?.trim());
  if (avatar?.url?.trim()) return avatar.url.trim();
  const any = character.images.find((img) => img.url?.trim());
  return any?.url?.trim() || "";
}

function isUsableReferenceImageUrl(url: string | undefined | null): boolean {
  const value = (url || "").trim();
  if (!value) return false;
  return /^https?:\/\//.test(value) || value.startsWith("data:image/");
}

/** 即梦 3.0 常见仅 5s / 10s；更短按 5s 提交以省计费 */
function snapJimengUiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 5);
  return n <= 7 ? 5 : 10;
}

/** 与 lib/minimax-video 一致：6s / 10s */
function snapMiniMaxUiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 6);
  return n <= 8 ? 6 : 10;
}

function snapSeedanceUiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 5);
  return Math.max(4, Math.min(15, n));
}

function snapH3UiDurationSec(sec: number): number {
  const n = Math.round(Number(sec) || 4);
  return Math.max(4, Math.min(15, n));
}

function coerceResolutionForVideoModel(videoModel: string, resolution: string | undefined): Resolution {
  const isMini = videoModel === MINIMAX_VIDEO_MODEL;
  const isH3 = videoModel === MINIMAX_H3_VIDEO_MODEL;
  const isSeedanceMini = videoModel === SEEDANCE_MINI_VIDEO_MODEL;
  const isSeedancePro = videoModel === SEEDANCE_PRO_VIDEO_MODEL;
  let r = String(resolution || "");
  if (r === "480p") r = isMini ? "768p" : "720p";
  if (isMini) {
    if (r === "1080p") return "1080p";
    if (r === "768p") return "768p";
    return "768p";
  }
  if (isH3) return "768p";
  if (isSeedanceMini) return "720p";
  if (isSeedancePro) return r === "1080p" ? "1080p" : "720p";
  if (r === "1080p") return "1080p";
  return "720p";
}

function migrateShotAssetsFromStorage(parsed: Record<string, ShotAssetState>): Record<string, ShotAssetState> {
  const out: Record<string, ShotAssetState> = {};
  for (const [id, a] of Object.entries(parsed)) {
    if (!a || typeof a !== "object") continue;
    const vm = a.videoModel || SEEDANCE_MINI_VIDEO_MODEL;
    const dur = Number(a.durationSec);
    const durationSec = Number.isFinite(dur)
      ? vm === MINIMAX_VIDEO_MODEL
        ? snapMiniMaxUiDurationSec(dur)
        : vm === MINIMAX_H3_VIDEO_MODEL
          ? snapH3UiDurationSec(dur)
        : isSeedanceVideoModel(vm)
          ? snapSeedanceUiDurationSec(dur)
        : snapJimengUiDurationSec(dur)
      : vm === MINIMAX_VIDEO_MODEL
        ? 6
        : vm === MINIMAX_H3_VIDEO_MODEL
          ? 4
        : isSeedanceVideoModel(vm)
          ? 5
        : 5;
    out[id] = {
      ...a,
      singleImageVideoMode: a.singleImageVideoMode || "image2video-camera",
      resolution: coerceResolutionForVideoModel(vm, a.resolution as string),
      durationSec,
      usePrevEndAsStart: a.usePrevEndAsStart === true,
      useNextStartAsEnd: a.useNextStartAsEnd === true,
    };
  }
  return out;
}

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

async function uploadDataUrlToCloud(dataUrl: string, filename: string): Promise<string | null> {
  try {
    const res = await fetch("/api/storage/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl, filename }),
    });
    const data = await res.json();
    if (!res.ok) return null;
    return data.url || null;
  } catch {
    return null;
  }
}

async function readFileAsCloudUrl(file: File, fallbackPrefix: string): Promise<string> {
  const dataUrl = await readFileAsDataURL(file);
  const ext = file.name.split(".").pop() || "png";
  const cloudUrl = await uploadDataUrlToCloud(dataUrl, `${fallbackPrefix}.${ext}`);
  return cloudUrl || dataUrl;
}

function svgPlaceholderDataUrl(title: string, width = 768, height = 1024) {
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <linearGradient id="g" x1="0" x2="1" y1="0" y2="1">
        <stop offset="0%" stop-color="#0b1636" />
        <stop offset="100%" stop-color="#1f315d" />
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)" />
    <text x="50%" y="48%" fill="#d9e7ff" font-size="24" text-anchor="middle" font-family="Arial, sans-serif">AI预览图</text>
    <text x="50%" y="56%" fill="#8fb2ee" font-size="16" text-anchor="middle" font-family="Arial, sans-serif">${title
      .replace(/[<>&"]/g, "")
      .slice(0, 42)}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function isVideoAspectRatio(value: string | undefined): value is VideoAspectRatio {
  return value === "16:9" || value === "9:16" || value === "4:3" || value === "3:4" || value === "1:1";
}

function stripText2ImageWords(text: string) {
  return (text || "").replace(/适合文生图/g, "").trim();
}

function appendProjectStyleToDescription(description: string, projectStylePrompt?: string) {
  const cleanedDesc = stripText2ImageWords(description || "");
  const style = (projectStylePrompt || "").trim();
  if (!style) return cleanedDesc;
  const line = `项目风格提示词：${style}`;
  if (cleanedDesc.includes(line)) return cleanedDesc;
  return cleanedDesc ? `${cleanedDesc}\n${line}` : line;
}

export default function EpisodePage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const episodeId = params.episodeId as string;

  const [project, setProject] = useState<Drama | null>(null);
  const [episode, setEpisode] = useState<Chapter | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [works, setWorks] = useState<Work[]>([]);

  const [step, setStep] = useState<StepKey>("script");
  const [editingScript, setEditingScript] = useState(false);
  const [scriptText, setScriptText] = useState("");
  const [savingScript, setSavingScript] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [generatingShots, setGeneratingShots] = useState(false);
  const [composing, setComposing] = useState(false);

  const [characterDraft, setCharacterDraft] = useState<CharacterDraft | null>(null);
  const [sceneDraft, setSceneDraft] = useState<SceneDraft | null>(null);
  const [productionTab, setProductionTab] = useState<"media" | "edit">("media");
  const [selectedShotId, setSelectedShotId] = useState("");
  const [rightTab, setRightTab] = useState<"image" | "video">("image");
  const [showSeedanceReferences, setShowSeedanceReferences] = useState(false);
  const [includeSoundDetails, setIncludeSoundDetails] = useState(false);
  const [frameType, setFrameType] = useState<FrameType>("keyframe");
  const [shotAssets, setShotAssets] = useState<Record<string, ShotAssetState>>({});
  const [shotAssetsHydrated, setShotAssetsHydrated] = useState(false);
  const [generatingFrame, setGeneratingFrame] = useState(false);
  const [generatingFrameType, setGeneratingFrameType] = useState<FrameType | null>(null);
  const [generatingFrameShotId, setGeneratingFrameShotId] = useState<string>("");
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [batchGeneratingCharacters, setBatchGeneratingCharacters] = useState(false);
  const [batchGeneratingScenes, setBatchGeneratingScenes] = useState(false);
  const [pickingCharacters, setPickingCharacters] = useState(false);
  const [characterPickDraft, setCharacterPickDraft] = useState<string[]>([]);
  const [pickingRefFromStoryboard, setPickingRefFromStoryboard] = useState(false);
  const [generatingCharacterIds, setGeneratingCharacterIds] = useState<string[]>([]);
  const [generatingSceneIds, setGeneratingSceneIds] = useState<string[]>([]);
  const [draftCharacterGenerating, setDraftCharacterGenerating] = useState(false);
  const [draftSceneGenerating, setDraftSceneGenerating] = useState(false);
  const [videoGeneratingShotIds, setVideoGeneratingShotIds] = useState<string[]>([]);
  const [pendingVideoTasks, setPendingVideoTasks] = useState<Record<string, ShotVideoTask>>({});
  const [videoGeneratingStartedAt, setVideoGeneratingStartedAt] = useState<Record<string, number>>({});
  const [videoGeneratingNow, setVideoGeneratingNow] = useState<number>(Date.now());
  /** 与 state 同步，供轮询 interval 读取最新任务，避免闭包陈旧 */
  const pendingVideoTasksRef = useRef(pendingVideoTasks);
  pendingVideoTasksRef.current = pendingVideoTasks;
  const videoGeneratingStartedAtRef = useRef(videoGeneratingStartedAt);
  videoGeneratingStartedAtRef.current = videoGeneratingStartedAt;
  const [characterLibrary, setCharacterLibrary] = useState<Character[]>([]);
  const [sceneLibrary, setSceneLibrary] = useState<Scene[]>([]);
  const [characterLibraryOpen, setCharacterLibraryOpen] = useState(false);
  const [sceneLibraryOpen, setSceneLibraryOpen] = useState(false);
  const [characterLibraryMode, setCharacterLibraryMode] = useState<"add" | "draft">("add");
  const [sceneLibraryMode, setSceneLibraryMode] = useState<"add" | "draft">("add");
  const [materialPreview, setMaterialPreview] = useState<{ url: string; label: string } | null>(null);
  const [referencePreviewProgress, setReferencePreviewProgress] = useState(0);
  /** 主预览区：链接非真正视频（如误存封面图）或浏览器无法解码 */
  const [previewVideoBad, setPreviewVideoBad] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewHlsRef = useRef<Hls | null>(null);
  /** 主预览实际播放地址：本地缓存 blob: 或远程 / m3u8 */
  const [videoPlaybackUrl, setVideoPlaybackUrl] = useState("");
  const [videoCacheRev, setVideoCacheRev] = useState(0);

  async function refreshAll() {
    const [p, ep, chars, scs, sts, wks, allChars, allScenes] = await Promise.all([
      db.dramas.get(projectId),
      db.chapters.get(episodeId),
      db.characters.where("dramaId").equals(projectId).toArray(),
      db.scenes.where("chapterId").equals(episodeId).toArray(),
      db.shots.where("chapterId").equals(episodeId).sortBy("order"),
      db.works.where("chapterId").equals(episodeId).reverse().sortBy("createdAt"),
      db.characters.toArray(),
      db.scenes.toArray(),
    ]);
    setProject(p ?? null);
    setEpisode(ep ?? null);
    setCharacters(chars);
    setScenes(scs);
    setShots(sts);
    setWorks(wks);
    setCharacterLibrary(allChars.filter((c) => c.images.some((img) => !!img.url)));
    setSceneLibrary(allScenes.filter((s) => !!s.imageUrl));
    if (ep) setScriptText(ep.script || "");
    if (sts.length && !selectedShotId) setSelectedShotId(sts[0].id);
  }

  const selectedShot = useMemo(() => shots.find((s) => s.id === selectedShotId) || null, [shots, selectedShotId]);
  const currentStepIndex = STEP_KEYS.indexOf(step);
  const currentStepMeta = STEP_META[step];
  const shotAssetsStorageKey = useMemo(() => `aimj_shot_assets:${projectId}:${episodeId}`, [projectId, episodeId]);
  const projectStylePrompt = useMemo(
    () => getStylePromptByPresetId(project?.artStylePresetId, project?.artStylePrompt),
    [project?.artStylePresetId, project?.artStylePrompt]
  );
  useEffect(() => {
    if (!characterDraft) return;
    setCharacterDraft((prev) => {
      if (!prev) return prev;
      const nextDescription = appendProjectStyleToDescription(prev.description || "", projectStylePrompt);
      if (nextDescription === prev.description) return prev;
      return { ...prev, description: nextDescription };
    });
    // 仅在切换草稿对象或项目风格时自动补充一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!characterDraft, characterDraft?.id, projectStylePrompt]);
  useEffect(() => {
    if (!sceneDraft) return;
    setSceneDraft((prev) => {
      if (!prev) return prev;
      const nextDescription = appendProjectStyleToDescription(prev.description || "", projectStylePrompt);
      if (nextDescription === prev.description) return prev;
      return { ...prev, description: nextDescription };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!sceneDraft, sceneDraft?.id, projectStylePrompt]);
  const getMentionedCharacterIds = (text: string) =>
    characters
      .filter((c) => {
        const name = (c.name || "").trim();
        return name ? (text || "").includes(name) : false;
      })
      .map((c) => c.id);
  const getEffectiveShotCharacterIds = (shot: Shot) => {
    const override = shotAssets[shot.id]?.selectedCharacterIds;
    if (override?.length) return override;
    const asset = shotAssets[shot.id];
    const blob = [
      shot.scriptLine || "",
      shot.narration || "",
      asset?.keyframePrompt || "",
      asset?.startFramePrompt || "",
      asset?.endFramePrompt || "",
      asset?.videoPrompt || "",
      asset?.actionPrompt || "",
      asset?.dialogue || "",
    ].join("\n");
    const mentioned = getMentionedCharacterIds(blob);
    return Array.from(new Set([...(shot.characterIds || []), ...mentioned]));
  };
  const selectedScene = useMemo(
    () => (selectedShot ? scenes.find((x) => x.id === selectedShot.sceneId) || null : null),
    [selectedShot, scenes]
  );
  const selectedCharacters = useMemo(
    () => {
      if (!selectedShot) return [];
      const ids = getEffectiveShotCharacterIds(selectedShot);
      return ids.map((id) => characters.find((c) => c.id === id)).filter(Boolean) as Character[];
    },
    [selectedShot, characters, shotAssets]
  );
  const currentAsset = getShotAsset(selectedShot);

  /** 解析主预览 URL：IndexedDB 有与当前 remote 匹配的缓存则用 blob，否则远程；m3u8 不缓存 */
  useEffect(() => {
    let cancelled = false;
    let blobRevoke: string | null = null;
    const sid = selectedShot?.id;
    const remote = selectedShot?.videoFragmentUrl?.trim() || "";
    if (!sid || !remote) {
      setVideoPlaybackUrl("");
      return () => {};
    }
    if (/\.m3u8(\?|#|$)/i.test(remote)) {
      setVideoPlaybackUrl(remote);
      return () => {};
    }
    (async () => {
      try {
        const row = await db.shotVideoCaches.get(sid);
        if (cancelled) return;
        if (row?.remoteUrl === remote && row.blob?.size) {
          blobRevoke = URL.createObjectURL(row.blob);
          setVideoPlaybackUrl(blobRevoke);
        } else {
          setVideoPlaybackUrl(remote);
        }
      } catch {
        if (!cancelled) setVideoPlaybackUrl(remote);
      }
    })();
    return () => {
      cancelled = true;
      if (blobRevoke) URL.revokeObjectURL(blobRevoke);
    };
  }, [selectedShot?.id, selectedShot?.videoFragmentUrl, videoCacheRev]);

  /** 媒体预览：m3u8 在 Chrome 需 Hls.js；普通 mp4 等直接赋 src */
  useEffect(() => {
    const url = videoPlaybackUrl.trim();
    const video = previewVideoRef.current;
    if (previewHlsRef.current) {
      previewHlsRef.current.destroy();
      previewHlsRef.current = null;
    }
    if (!url || !video) return;

    setPreviewVideoBad(false);
    video.removeAttribute("src");
    video.load();

    video.setAttribute("referrerpolicy", "no-referrer");

    const isM3u8 = /\.m3u8(\?|#|$)/i.test(url);
    if (isM3u8) {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          // 部分火山/字节 CDN 对异常 Referer 会拒流；由 video 的 referrerpolicy 与默认策略配合
        });
        previewHlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) setPreviewVideoBad(true);
        });
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = url;
      } else {
        setPreviewVideoBad(true);
      }
    } else {
      video.src = url;
    }

    return () => {
      if (previewHlsRef.current) {
        previewHlsRef.current.destroy();
        previewHlsRef.current = null;
      }
    };
  }, [videoPlaybackUrl, selectedShot?.id]);

  useEffect(() => {
    refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, episodeId]);

  useEffect(() => {
    const restoredTasks = shots
      .filter((shot) => shot.videoTask && !shot.videoFragmentUrl)
      .map((shot) => ({ shotId: shot.id, task: shot.videoTask! }));
    if (!restoredTasks.length) return;

    setPendingVideoTasks((prev) => {
      const next = { ...prev };
      for (const { shotId, task } of restoredTasks) next[shotId] = task;
      return next;
    });
    setVideoGeneratingShotIds((prev) => Array.from(new Set([...prev, ...restoredTasks.map((item) => item.shotId)])));
    setVideoGeneratingStartedAt((prev) => {
      const next = { ...prev };
      for (const { shotId, task } of restoredTasks) {
        const startedAt = Date.parse(task.startedAt);
        next[shotId] = Number.isFinite(startedAt) ? startedAt : Date.now();
      }
      return next;
    });
  }, [shots]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(shotAssetsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, ShotAssetState>;
        if (parsed && typeof parsed === "object") {
          setShotAssets(migrateShotAssetsFromStorage(parsed));
        }
      } else {
        setShotAssets({});
      }
    } catch {
      setShotAssets({});
    } finally {
      setShotAssetsHydrated(true);
    }
  }, [shotAssetsStorageKey]);

  useEffect(() => {
    if (typeof window === "undefined" || !shotAssetsHydrated) return;
    try {
      window.localStorage.setItem(shotAssetsStorageKey, JSON.stringify(shotAssets));
    } catch {
      // ignore quota/storage errors
    }
  }, [shotAssetsStorageKey, shotAssets, shotAssetsHydrated]);

  useEffect(() => {
    if (!selectedShot) return;
    if (!shotAssets[selectedShot.id]) {
      updateShotAsset(selectedShot.id, getDefaultShotAsset(selectedShot));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShot?.id]);

  useEffect(() => {
    if (!selectedShot) return;
    const idx = shots.findIndex((s) => s.id === selectedShot.id);
    if (idx <= 0) return;
    const prev = shots[idx - 1];
    const prevAsset = shotAssets[prev.id];
    if (!prevAsset?.endFrameUrl) return;
    const curAsset = shotAssets[selectedShot.id] || getDefaultShotAsset(selectedShot);
    if (!curAsset.startFrameUrl) {
      updateShotAsset(selectedShot.id, {
        startFrameUrl: prevAsset.endFrameUrl,
        startRefUrl: prevAsset.endFrameUrl,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShot?.id, shots, shotAssets]);

  useEffect(() => {
    if (!selectedShot) return;
    const asset = shotAssets[selectedShot.id];
    if (!asset) return;
    const patch: Partial<ShotAssetState> = {};
    if (!asset.singleImageVideoMode) patch.singleImageVideoMode = "image2video-camera";
    if (asset.keyframeUrl && asset.singleRefUrl !== asset.keyframeUrl) patch.singleRefUrl = asset.keyframeUrl;
    if (asset.startFrameUrl && asset.startRefUrl !== asset.startFrameUrl) patch.startRefUrl = asset.startFrameUrl;
    if (asset.endFrameUrl && asset.endRefUrl !== asset.endFrameUrl) patch.endRefUrl = asset.endFrameUrl;
    if (Object.keys(patch).length) updateShotAsset(selectedShot.id, patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShot?.id, shotAssets]);

  useEffect(() => {
    setReferencePreviewProgress(0);
  }, [selectedShotId, rightTab, pickingRefFromStoryboard]);

  function buildCompactImageToVideoPrompt(shot: Shot, asset: ShotAssetState, mode: JimengMode): string {
    const promptParts = [
      mode === "image2video-first-last"
        ? "图生短剧视频，以首帧和尾帧参考图为准，保持人物身份与场景连续。"
        : "图生短剧视频，以参考图为准，保持人物身份与场景连续。",
      `镜头：${asset.lens}，运动：${asset.movement}，角度：${asset.angle}。`,
      `剧情：${(shot.scriptLine || "").trim().slice(0, 80)}`,
      (asset.actionPrompt || "").trim().slice(0, 80),
    ];
    return promptParts.filter(Boolean).join("\n");
  }

  function getReferencePreviewFrame(asset: ShotAssetState) {
    if (asset.refMode !== "first-last") {
      return {
        url: asset.singleRefUrl || "",
        label: "单图参考",
      };
    }
    if (referencePreviewProgress <= 0) {
      return {
        url: asset.startRefUrl || "",
        label: "首帧参考",
      };
    }
    return {
      url: asset.endRefUrl || asset.startRefUrl || "",
      label: referencePreviewProgress >= 100 ? "尾帧参考" : "图2预览",
    };
  }

  useEffect(() => {
    if (!Object.keys(pendingVideoTasks).length) return;
    const VIDEO_POLL_MS = 3000;
    const VIDEO_MAX_WAIT_MS = 15 * 60 * 1000;
    const MAX_QUERY_FAILS = 12;
    const queryFailByShot: Record<string, number> = {};

    function clearVideoWait(shotId: string, clearPersistedTask = true) {
      setPendingVideoTasks((prev) => {
        const next = { ...prev };
        delete next[shotId];
        return next;
      });
      setVideoGeneratingShotIds((prev) => prev.filter((id) => id !== shotId));
      setVideoGeneratingStartedAt((prev) => {
        const next = { ...prev };
        delete next[shotId];
        return next;
      });
      if (!clearPersistedTask) return;
      const now = new Date().toISOString();
      void db.shots.update(shotId, { videoTask: undefined, updatedAt: now });
      setShots((prev) => prev.map((shot) => (shot.id === shotId ? { ...shot, videoTask: undefined, updatedAt: now } : shot)));
    }

    const timer = setInterval(async () => {
      const tasks = pendingVideoTasksRef.current;
      const started = videoGeneratingStartedAtRef.current;
      const nowMs = Date.now();
      for (const [shotId, task] of Object.entries(tasks)) {
        const t0 = started[shotId];
        if (t0 && nowMs - t0 > VIDEO_MAX_WAIT_MS) {
          clearVideoWait(shotId);
          alert(
            `镜头视频生成已超过 ${VIDEO_MAX_WAIT_MS / 60000} 分钟仍未返回结果。\n` +
              "云端队列可能较慢或任务异常（即梦：火山控制台；MiniMax：开放平台任务列表），请稍后重试或检查密钥/余额。"
          );
          continue;
        }
        try {
          const resultUrl =
            task.provider === "minimax"
              ? "/api/minimax/video/result"
              : task.provider === "minimax-h3"
                ? "/api/minimax-h3/video/result"
              : task.provider === "seedance"
                ? "/api/seedance/video/result"
                : "/api/jimeng/video/result";
          const resultBody =
            task.provider === "minimax" || task.provider === "minimax-h3" || task.provider === "seedance"
              ? JSON.stringify({ taskId: task.taskId })
              : JSON.stringify({
                  taskId: task.taskId,
                  mode: task.mode,
                  resolution: task.resolution,
                });
          const res = await fetch(resultUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: resultBody,
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            const errText = typeof data.error === "string" ? data.error : JSON.stringify(data.error || "");
            let immediateStop = false;
            let friendly = errText;
            try {
              const j = JSON.parse(errText) as { code?: number; message?: string };
              const jm = String(j.message ?? "");
              if (
                j.code === 50521 ||
                /antidirt|text\s*risk|not\s*pass/i.test(jm) ||
                /text\s*risk|not\s*pass/i.test(errText)
              ) {
                immediateStop = true;
                friendly =
                  "未通过即梦「文本/内容风控」（如 Text Risk Not Pass、Antidirt），与分辨率无关。\n请改写剧情、台词、镜头描述、风格词等后重试。\n" +
                  (jm ? `接口：${jm}` : errText);
              }
            } catch {
              if (/50521|antidirt|text\s*risk|not\s*pass/i.test(errText)) {
                immediateStop = true;
                friendly =
                  "未通过即梦「文本/内容风控」。请修改剧情/台词中的敏感表述后重试。\n" + errText;
              }
            }
            if (immediateStop) {
              clearVideoWait(shotId);
              alert(friendly);
              continue;
            }
            queryFailByShot[shotId] = (queryFailByShot[shotId] || 0) + 1;
            if (queryFailByShot[shotId] >= MAX_QUERY_FAILS) {
              clearVideoWait(shotId);
              alert(
                `查询视频生成结果连续失败：${formatJimengVideoErrorForUser(String(data.error || res.statusText || "未知错误"))}\n请检查网络、即梦 AK/SK+Action 或 MiniMAX_API_KEY。`
              );
            }
            continue;
          }
          queryFailByShot[shotId] = 0;
          if (data.status === "failed") {
            clearVideoWait(shotId);
            alert(`视频生成失败：${formatJimengVideoErrorForUser(String(data.error || "即梦返回任务失败"))}`);
            continue;
          }
          if (data.status === "ready" && data.videoUrl) {
            const now = new Date().toISOString();
            const patch: Partial<Shot> = { videoFragmentUrl: data.videoUrl, videoTask: undefined, updatedAt: now };
            if (typeof data.audioUrl === "string" && data.audioUrl.trim()) {
              patch.audioUrl = data.audioUrl.trim();
            }
            await db.shots.update(shotId, patch);
            setShots((prev) => prev.map((s) => (s.id === shotId ? { ...s, ...patch } : s)));
            clearVideoWait(shotId, false);
            void cacheShotVideoLocally(shotId, data.videoUrl).then((ok) => {
              if (ok) setVideoCacheRev((x) => x + 1);
            });
          }
        } catch {
          queryFailByShot[shotId] = (queryFailByShot[shotId] || 0) + 1;
          if (queryFailByShot[shotId] >= MAX_QUERY_FAILS) {
            clearVideoWait(shotId);
            alert("查询视频结果时网络异常次数过多，已停止等待。请检查网络后重新生成。");
          }
        }
      }
    }, VIDEO_POLL_MS);
    return () => clearInterval(timer);
  }, [pendingVideoTasks]);

  useEffect(() => {
    if (!videoGeneratingShotIds.length) return;
    const timer = setInterval(() => {
      setVideoGeneratingNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [videoGeneratingShotIds.length]);

  useEffect(() => {
    setPreviewVideoBad(false);
  }, [selectedShotId, selectedShot?.videoFragmentUrl, videoPlaybackUrl]);

  function buildShotImagePrompt(shot: Shot, frameKind: "关键帧" | "首帧" | "尾帧") {
    const shotType = shot.narration?.match(/镜头类型：([^\n]+)/)?.[1] || frameKind;
    const story = parseNarraLine(shot.narration || "", "剧情描述");
    const visibleCharacterNames = getEffectiveShotCharacterIds(shot)
      .map((id) => characters.find((c) => c.id === id)?.name)
      .filter(Boolean)
      .join("、");
    const frameIntent =
      frameKind === "首帧"
        ? "这是视频开头画面，强调建立场景、角色入画姿态与初始情绪。"
        : frameKind === "尾帧"
          ? "这是视频结尾画面，强调动作收束、情绪落点与下个镜头衔接方向。"
          : "这是视频中段关键画面，强调冲突核心、动作峰值和视觉记忆点。";
    return [
      `镜头类型：${shotType}（${frameKind}）`,
      `剧情描述：${story || shot.scriptLine}`,
      `剧情片段：${shot.scriptLine}`,
      `出场角色：${visibleCharacterNames || "无（空镜头）"}`,
      `运镜：${shot.cameraNote || "中景固定镜头"}`,
      frameIntent,
      visibleCharacterNames
        ? "硬性约束：画面必须包含“出场角色”中的全部角色，并保持与对应角色参考图一致。"
        : "硬性约束：当前为空镜头，不要生成人物。",
      "请仅依据参考图进行构图与主体融合，保持角色身份一致与场景结构一致，禁止引入无关人物，禁止水印和文字。",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function buildShotVideoPrompt(shot: Shot) {
    const scene = scenes.find((x) => x.id === shot.sceneId);
    const story = parseNarraLine(shot.narration || "", "剧情描述");
    return [
      `剧情描述：${story || shot.scriptLine}`,
      `镜头描述：${shot.narration || shot.scriptLine}`,
      `场景信息：${scene?.name || "未绑定"}，${scene?.description || ""}`,
      `运镜信息：${shot.cameraNote || "中景固定镜头"}`,
      "要求：运动连贯、动作自然、光影稳定、主体不崩坏，适合短剧镜头剪辑。",
    ].join("\n");
  }

  function parseNarraLine(narration: string, prefix: string) {
    const reg = new RegExp(`${prefix}：([^\\n]+)`);
    return narration.match(reg)?.[1]?.trim() || "";
  }

  function parseMainShotMeta(narration: string) {
    const first = narration.split("\n")[0] || "";
    return {
      lens: first.match(/景别：([^/\s]+)/)?.[1] || "",
      angle: first.match(/角度：([^/\s]+)/)?.[1] || "",
      movement: first.match(/运动：([^/\s]+)/)?.[1] || "",
    };
  }

  function getDefaultShotAsset(shot: Shot): ShotAssetState {
    const narration = shot.narration || "";
    const mainMeta = parseMainShotMeta(narration);
    const story = parseNarraLine(narration, "剧情描述");
    const action = parseNarraLine(narration, "动作描述");
    const visual = parseNarraLine(narration, "画面描述");
    const dialogue = parseNarraLine(narration, "台词");
    const soundLine = narration.match(/音效：([^|]+)\|\s*背景音乐：([^\n]+)/);
    const sfx = soundLine?.[1]?.trim() || parseNarraLine(narration, "音效");
    const bgm = soundLine?.[2]?.trim() || parseNarraLine(narration, "背景音乐");
    const projectRatio = isVideoAspectRatio(project?.aspectRatio) ? project.aspectRatio : "16:9";
    return {
      keyframePrompt: buildShotImagePrompt(shot, "关键帧"),
      startFramePrompt: buildShotImagePrompt(shot, "首帧"),
      endFramePrompt: buildShotImagePrompt(shot, "尾帧"),
      videoPrompt: [story, visual, shot.scriptLine].filter(Boolean).join("。") || buildShotVideoPrompt(shot),
      actionPrompt: action || "角色动作自然衔接，保持上一镜头动作惯性与视线方向一致。",
      sfx: sfx || "环境氛围音",
      bgm: bgm || "低强度情绪音乐",
      dialogue: dialogue === "无" ? "" : dialogue,
      imageModel: "即梦",
      videoModel: SEEDANCE_MINI_VIDEO_MODEL,
      lens: mainMeta.lens || "中景",
      movement: mainMeta.movement || "静止",
      angle: mainMeta.angle || "平视",
      refMode: "single",
      singleImageVideoMode: "image2video-camera",
      resolution: "720p",
      videoAspectRatio: projectRatio,
      durationSec: snapSeedanceUiDurationSec(Math.round(shot.durationMs / 1000) || 5),
      referenceVideoUrl: "",
      referenceAudioUrl: shot.audioUrl || "",
      generateAudio: true,
      usePrevEndAsStart: false,
      useNextStartAsEnd: false,
      compactVideoRiskPrompt: false,
    };
  }

  function getShotAsset(shot: Shot | null): ShotAssetState | null {
    if (!shot) return null;
    return shotAssets[shot.id] || getDefaultShotAsset(shot);
  }

  function getFrameReferenceItems(shot: Shot, asset: ShotAssetState): FrameReferenceItem[] {
    const list: FrameReferenceItem[] = [];
    // 背景优先，保证图生图构图以场景为底；再放全部可用角色形象。
    const scene = scenes.find((x) => x.id === shot.sceneId);
    const sceneUrl = (asset.backgroundOverrideUrl || scene?.imageUrl || "").trim();
    if (isUsableReferenceImageUrl(sceneUrl)) {
      list.push({
        label: scene?.name ? `场景：${scene.name}` : "场景参考",
        url: sceneUrl,
        source: "scene",
        sceneName: scene?.name || "",
      });
    }
    for (const c of getEffectiveShotCharacterIds(shot)
      .map((id) => characters.find((x) => x.id === id))
      .filter(Boolean) as Character[]) {
      const avatar = getCharacterPrimaryImageUrl(c);
      if (!isUsableReferenceImageUrl(avatar)) continue;
      list.push({
        label: `角色：${c.name}`,
        url: avatar,
        source: "character",
        characterId: c.id,
        characterName: c.name,
      });
    }
    return list;
  }

  function getMissingFrameReferenceNames(shot: Shot, asset: ShotAssetState): string[] {
    const missing: string[] = [];
    const scene = scenes.find((x) => x.id === shot.sceneId);
    const sceneUrl = (asset.backgroundOverrideUrl || scene?.imageUrl || "").trim();
    if (!isUsableReferenceImageUrl(sceneUrl)) {
      missing.push(scene?.name ? `场景「${scene.name}」` : "背景图");
    }
    for (const c of getEffectiveShotCharacterIds(shot)
      .map((id) => characters.find((x) => x.id === id))
      .filter(Boolean) as Character[]) {
      if (!isUsableReferenceImageUrl(getCharacterPrimaryImageUrl(c))) {
        missing.push(`角色「${c.name}」`);
      }
    }
    return missing;
  }

  function getUsableFrameReferenceItems(shot: Shot, asset: ShotAssetState): Array<FrameReferenceItem & { at: string }> {
    let sceneIndex = 0;
    let characterIndex = 0;
    return getFrameReferenceItems(shot, asset).map((item) => ({
      ...item,
      at: item.source === "scene" ? `@场景${++sceneIndex}` : `@角色${++characterIndex}`,
    }));
  }

  function applyAtMentionsToPrompt(
    prompt: string,
    refs: Array<{ at: string; name: string; source: "scene" | "character" }>
  ): string {
    let next = prompt || "";
    const sorted = [...refs]
      .filter((x) => (x.name || "").trim())
      .sort((a, b) => b.name.trim().length - a.name.trim().length);
    for (const item of sorted) {
      const name = item.name.trim();
      if (!name) continue;
      const tagged = `${item.at}（${name}）`;
      if (next.includes(tagged)) continue;
      if (!next.includes(name)) continue;
      next = next.split(name).join(tagged);
    }
    return next;
  }

  /**
   * Seedance 参考图编号：与后端 content 中 image_url 顺序一致。
   * 返回 name -> 图片N 的映射，便于提示词里写「图片1=林野形象」。
   */
  function buildSeedanceImageBindings(
    shot: Shot,
    asset: ShotAssetState,
    options?: { startImageUrl?: string; endImageUrl?: string; singleImageUrl?: string; mode?: JimengMode }
  ) {
    type Binding = {
      token: string;
      url: string;
      role: "first_frame" | "last_frame" | "reference_image";
      label: string;
      name: string;
      source: "frame" | "character" | "scene" | "single";
    };
    const images: Binding[] = [];
    const seen = new Set<string>();
    const push = (
      url: string | undefined,
      role: Binding["role"],
      label: string,
      name: string,
      source: Binding["source"]
    ) => {
      const u = (url || "").trim();
      if (!isUsableReferenceImageUrl(u)) return;
      if (seen.has(u)) return;
      seen.add(u);
      images.push({
        token: `图片${images.length + 1}`,
        url: u,
        role,
        label,
        name: (name || "").trim(),
        source,
      });
    };

    const startUrl = (options?.startImageUrl || "").trim();
    const endUrl = (options?.endImageUrl || "").trim();
    const singleUrl = (options?.singleImageUrl || "").trim();
    const mode = options?.mode || "text2video";

    if (mode === "image2video-first-last") {
      push(startUrl, "first_frame", "首帧", "首帧", "frame");
      push(endUrl, "last_frame", "尾帧", "尾帧", "frame");
    } else if (mode === "image2video-first" || mode === "image2video-camera") {
      push(singleUrl || startUrl, "first_frame", "首帧/主参考", "主参考", "single");
      if (endUrl) push(endUrl, "last_frame", "尾帧", "尾帧", "frame");
    } else {
      if (startUrl) push(startUrl, "first_frame", "首帧", "首帧", "frame");
      if (endUrl) push(endUrl, "last_frame", "尾帧", "尾帧", "frame");
      if (singleUrl) push(singleUrl, "reference_image", "单图参考", "单图参考", "single");
    }

    // 角色图
    for (const c of getEffectiveShotCharacterIds(shot)
      .map((id) => characters.find((x) => x.id === id))
      .filter(Boolean) as Character[]) {
      push(getCharacterPrimaryImageUrl(c), "reference_image", `角色：${c.name}`, c.name, "character");
    }
    // 场景图
    const scene = scenes.find((x) => x.id === shot.sceneId);
    const sceneUrl = (asset.backgroundOverrideUrl || scene?.imageUrl || "").trim();
    push(sceneUrl, "reference_image", scene?.name ? `场景：${scene.name}` : "场景参考", scene?.name || "场景", "scene");

    const nameBindings = images
      .filter((x) => x.source === "character" || x.source === "scene")
      .map((x) => ({ name: x.name, token: x.token }))
      .filter((x) => x.name);

    const legend = images.map((x) => `${x.token}=${x.label}`).join("；");
    return { images, nameBindings, legend };
  }

  function resolveAdjacentSeedanceFrames(shot: Shot, asset: ShotAssetState) {
    const idx = shots.findIndex((s) => s.id === shot.id);
    const prev = idx > 0 ? shots[idx - 1] : null;
    const next = idx >= 0 && idx < shots.length - 1 ? shots[idx + 1] : null;
    const prevAsset = prev ? getShotAsset(prev) : null;
    const nextAsset = next ? getShotAsset(next) : null;
    const prevEndUrl = (prevAsset?.endFrameUrl || prevAsset?.endRefUrl || "").trim();
    const nextStartUrl = (nextAsset?.startFrameUrl || nextAsset?.startRefUrl || "").trim();
    return {
      idx,
      prev,
      next,
      prevEndUrl,
      nextStartUrl,
      usePrevEndAsStart: asset.usePrevEndAsStart === true && idx > 0,
      useNextStartAsEnd: asset.useNextStartAsEnd === true && !!next,
    };
  }

  function updateShotAsset(shotId: string, patch: Partial<ShotAssetState>) {
    setShotAssets((prev) => {
      const base = prev[shotId] || (shots.find((x) => x.id === shotId) ? getDefaultShotAsset(shots.find((x) => x.id === shotId) as Shot) : undefined);
      if (!base) return prev;
      return { ...prev, [shotId]: { ...base, ...patch } };
    });
  }

  async function upsertCharacterAvatar(character: Character, url: string) {
    const now = new Date().toISOString();
    const avatar = character.images.find((x) => x.type === "avatar");
    const images = avatar
      ? character.images.map((x) => (x.type === "avatar" ? { ...x, url } : x))
      : [...character.images, { id: createId(), type: "avatar" as const, url, createdAt: now }];
    await db.characters.update(character.id, { images, updatedAt: now });
  }

  async function saveScript() {
    if (!episode) return;
    setSavingScript(true);
    try {
      const now = new Date().toISOString();
      await db.chapters.update(episode.id, { script: scriptText, updatedAt: now });
      setEpisode({ ...episode, script: scriptText, updatedAt: now });
      setEditingScript(false);
    } finally {
      setSavingScript(false);
    }
  }

  async function extractAI() {
    if (!episode) return;
    setExtracting(true);
    try {
      const now = new Date().toISOString();
      const res = await fetch("/api/ai/extract-character-scenes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: scriptText || episode.script || "" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "提取失败");

      for (const c of (data.characters || [])) {
        const ex = characters.find((x) => x.name === c.name);
        const characterDescription = appendProjectStyleToDescription(c.description || "", projectStylePrompt);
        if (ex) {
          await db.characters.update(ex.id, {
            description: characterDescription,
            ageGroup: c.ageGroup,
            gender: c.gender,
            personaSummary: c.personaSummary,
            backstory: c.backstory,
            updatedAt: now,
          });
        } else {
          await db.characters.add({
            id: createId(),
            dramaId: projectId,
            name: c.name,
            description: characterDescription,
            styleId: project?.artStylePresetId || "",
            images: [],
            ageGroup: c.ageGroup,
            gender: c.gender,
            personaSummary: c.personaSummary,
            backstory: c.backstory,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      for (const s of (data.scenes || [])) {
        const ex = scenes.find((x) => x.name === s.name);
        const sceneDescription = appendProjectStyleToDescription(s.description || "", projectStylePrompt);
        if (ex) {
          await db.scenes.update(ex.id, { description: sceneDescription, updatedAt: now });
        } else {
          await db.scenes.add({
            id: createId(),
            dramaId: projectId,
            chapterId: episodeId,
            name: s.name,
            description: sceneDescription,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      await refreshAll();
      alert("提取成功");
    } finally {
      setExtracting(false);
    }
  }

  function goNext() {
    if (currentStepIndex < STEP_KEYS.length - 1) setStep(STEP_KEYS[currentStepIndex + 1]);
  }

  async function saveCharacter() {
    if (!characterDraft || !characterDraft.name.trim()) return;
    const now = new Date().toISOString();
    const normalizedDescription = appendProjectStyleToDescription(characterDraft.description || "", projectStylePrompt);
    const normalizedBackstory = stripText2ImageWords(characterDraft.backstory || "");
    if (characterDraft.id) {
      const old = characters.find((x) => x.id === characterDraft.id);
      if (!old) return;
      const avatar = old.images.find((x) => x.type === "avatar");
      const images = characterDraft.imageUrl
        ? avatar
          ? old.images.map((x) => (x.type === "avatar" ? { ...x, url: characterDraft.imageUrl! } : x))
          : [...old.images, { id: createId(), type: "avatar" as const, url: characterDraft.imageUrl, createdAt: now }]
        : old.images;
      await db.characters.update(old.id, {
        name: characterDraft.name,
        ageGroup: characterDraft.ageGroup,
        gender: characterDraft.gender,
        description: normalizedDescription,
        backstory: normalizedBackstory,
        images,
        updatedAt: now,
      });
    } else {
      await db.characters.add({
        id: createId(),
        dramaId: projectId,
        name: characterDraft.name,
        styleId: project?.artStylePresetId || "",
        images: characterDraft.imageUrl
          ? [{ id: createId(), type: "avatar" as const, url: characterDraft.imageUrl, createdAt: now }]
          : [],
        ageGroup: characterDraft.ageGroup,
        gender: characterDraft.gender,
        description: normalizedDescription,
        backstory: normalizedBackstory,
        createdAt: now,
        updatedAt: now,
      });
    }
    setCharacterDraft(null);
    await refreshAll();
  }

  async function deleteCharacterDraft() {
    if (!characterDraft?.id) return;
    if (!confirm(`确认删除角色「${characterDraft.name || "未命名"}」吗？`)) return;
    const targetId = characterDraft.id;
    await db.characters.delete(targetId);
    const chapterShots = await db.shots.where("chapterId").equals(episodeId).toArray();
    await Promise.all(
      chapterShots.map((s) => {
        if (!s.characterIds.includes(targetId)) return Promise.resolve();
        return db.shots.update(s.id, {
          characterIds: s.characterIds.filter((id) => id !== targetId),
          updatedAt: new Date().toISOString(),
        });
      })
    );
    setShotAssets((prev) => {
      const next: Record<string, ShotAssetState> = {};
      for (const [shotId, asset] of Object.entries(prev)) {
        next[shotId] = {
          ...asset,
          selectedCharacterIds: asset.selectedCharacterIds?.filter((id) => id !== targetId),
        };
      }
      return next;
    });
    setCharacterDraft(null);
    await refreshAll();
  }

  async function saveScene() {
    if (!sceneDraft || !sceneDraft.name.trim()) return;
    const now = new Date().toISOString();
    const normalizedDescription = appendProjectStyleToDescription(sceneDraft.description || "", projectStylePrompt);
    if (sceneDraft.id) {
      await db.scenes.update(sceneDraft.id, {
        name: sceneDraft.name,
        description: normalizedDescription,
        imageUrl: sceneDraft.imageUrl,
        updatedAt: now,
      });
    } else {
      await db.scenes.add({
        id: createId(),
        dramaId: projectId,
        chapterId: episodeId,
        name: sceneDraft.name,
        description: normalizedDescription,
        imageUrl: sceneDraft.imageUrl,
        createdAt: now,
        updatedAt: now,
      });
    }
    setSceneDraft(null);
    await refreshAll();
  }

  async function deleteSceneDraft() {
    if (!sceneDraft?.id) return;
    if (!confirm(`确认删除场景「${sceneDraft.name || "未命名"}」吗？`)) return;
    const targetId = sceneDraft.id;
    await db.scenes.delete(targetId);
    const chapterShots = await db.shots.where("chapterId").equals(episodeId).toArray();
    await Promise.all(
      chapterShots.map((s) => {
        if (s.sceneId !== targetId) return Promise.resolve();
        return db.shots.update(s.id, {
          sceneId: "",
          updatedAt: new Date().toISOString(),
        });
      })
    );
    setSceneDraft(null);
    await refreshAll();
  }

  async function addCharacterFromLibrary(source: Character) {
    const exists = characters.some((x) => x.name.trim() === source.name.trim());
    if (exists) {
      alert(`角色「${source.name}」已存在于当前项目`);
      return;
    }
    const now = new Date().toISOString();
    await db.characters.add({
      id: createId(),
      dramaId: projectId,
      name: source.name,
      styleId: source.styleId || project?.artStylePresetId || "",
      images: source.images.map((img) => ({ ...img, id: createId(), createdAt: now })),
      ageGroup: source.ageGroup,
      gender: source.gender,
      description: source.description || "",
      backstory: source.backstory || "",
      personaSummary: source.personaSummary || "",
      createdAt: now,
      updatedAt: now,
    });
    await refreshAll();
  }

  async function addSceneFromLibrary(source: Scene) {
    const exists = scenes.some((x) => x.name.trim() === source.name.trim());
    if (exists) {
      alert(`场景「${source.name}」已存在于当前分集`);
      return;
    }
    const now = new Date().toISOString();
    await db.scenes.add({
      id: createId(),
      dramaId: projectId,
      chapterId: episodeId,
      name: source.name,
      description: source.description || "",
      imageUrl: source.imageUrl,
      prompt: source.prompt,
      tags: source.tags,
      createdAt: now,
      updatedAt: now,
    });
    await refreshAll();
  }

  async function generateAllCharacterImages() {
    if (!characters.length) return;
    setBatchGeneratingCharacters(true);
    try {
      for (const c of characters) {
        setGeneratingCharacterIds((prev) => (prev.includes(c.id) ? prev : [...prev, c.id]));
        const aiUrl = await generateAIImage("character", {
          name: c.name,
          description: c.description || "",
          ageGroup: c.ageGroup,
          gender: c.gender,
          backstory: c.backstory,
        });
        if (aiUrl) await upsertCharacterAvatar(c, aiUrl);
        setGeneratingCharacterIds((prev) => prev.filter((id) => id !== c.id));
      }
      await refreshAll();
    } finally {
      setBatchGeneratingCharacters(false);
      setGeneratingCharacterIds([]);
    }
  }

  async function generateAllSceneImages() {
    if (!scenes.length) return;
    setBatchGeneratingScenes(true);
    try {
      const now = new Date().toISOString();
      for (const s of scenes) {
        setGeneratingSceneIds((prev) => (prev.includes(s.id) ? prev : [...prev, s.id]));
        const aiUrl = await generateAIImage("scene", {
          name: s.name,
          description: s.description || "",
        });
        if (aiUrl) await db.scenes.update(s.id, { imageUrl: aiUrl, updatedAt: now });
        setGeneratingSceneIds((prev) => prev.filter((id) => id !== s.id));
      }
      await refreshAll();
    } finally {
      setBatchGeneratingScenes(false);
      setGeneratingSceneIds([]);
    }
  }

  function openCharacterPicker() {
    if (!selectedShot) return;
    setCharacterPickDraft(getEffectiveShotCharacterIds(selectedShot));
    setPickingCharacters(true);
  }

  function confirmCharacterPicker() {
    if (!selectedShot) return;
    updateShotAsset(selectedShot.id, { selectedCharacterIds: characterPickDraft });
    setPickingCharacters(false);
  }

  async function generateShots() {
    if (!episode) return;
    setGeneratingShots(true);
    try {
      const now = new Date().toISOString();
      const oldIds = shots.map((x) => x.id);
      if (oldIds.length) await db.shots.bulkDelete(oldIds);
      const res = await fetch("/api/ai/generate-storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          script: scriptText || episode.script || "",
          sceneNames: scenes.map((s) => s.name),
          sceneCatalog: scenes.map((s) => ({ name: s.name, description: s.description || "" })),
          characterNames: characters.map((c) => c.name),
          stylePrompt: projectStylePrompt,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "分镜生成失败");
      const generated: Array<{
        scriptLine: string;
        cameraNote: string;
        durationSec: number;
        storyDescription?: string;
        sceneName: string;
        characterNames: string[];
        shotType?: string;
        angle?: string;
        movement?: string;
        lens?: string;
        visualDescription?: string;
        actionDescription?: string;
        sfx?: string;
        bgm?: string;
        dialogue?: string;
        imagePrompt?: string;
        videoPrompt?: string;
      }> = data.shots || [];
      const resolveCharacterIds = (g: { scriptLine: string; characterNames: string[] }) => {
        // 优先使用“镜头文本里明确提到的人物”，避免把上下文相关但未出场角色也关联进来。
        const ids = new Set<string>();
        for (const character of characters) {
          const name = (character.name || "").trim();
          if (name && g.scriptLine.includes(name)) ids.add(character.id);
        }
        for (const name of g.characterNames || []) {
          const normalized = String(name || "").trim();
          const character = characters.find((item) => item.name.trim() === normalized);
          if (character) ids.add(character.id);
        }
        return Array.from(ids);
      };
      const pickDialogue = (g: { dialogue?: string; scriptLine: string }) => {
        const fromModel = (g.dialogue || "").trim();
        if (fromModel && fromModel !== "无") return fromModel;
        const line = (g.scriptLine || "").trim();
        const withColon = line.match(/[：:]\s*(.+)$/);
        if (withColon?.[1]) return withColon[1].trim();
        const quoted = line.match(/[“"]([^”"]+)[”"]/);
        if (quoted?.[1]) return quoted[1].trim();
        return "无";
      };
      await db.shots.bulkAdd(
        generated.map((g) => {
          const shotType = normalizeStoryboardLabel(g.shotType, "关键帧");
          const lens = normalizeStoryboardLabel(g.lens, "中景");
          const angle = normalizeStoryboardLabel(g.angle, "平视");
          const movement = normalizeStoryboardLabel(g.movement, "静止");
          return {
          chapterId: episodeId,
          order: 0,
          sceneId: scenes.find((s) => s.name === g.sceneName)?.id || "",
          characterIds: resolveCharacterIds({
            scriptLine: g.scriptLine || "",
            characterNames: g.characterNames || [],
          }),
          scriptLine: g.scriptLine?.slice(0, 500) || "",
          narration: [
            `镜头类型：${shotType} / 景别：${lens} / 角度：${angle} / 运动：${movement}`,
            `剧情描述：${g.storyDescription || g.scriptLine || ""}`,
            `画面描述：${g.visualDescription || ""}`,
            `动作描述：${g.actionDescription || ""}`,
            `台词：${pickDialogue({ dialogue: g.dialogue, scriptLine: g.scriptLine || "" })}`,
            `音效：${g.sfx || "环境氛围音"} | 背景音乐：${g.bgm || "低强度情绪音乐"}`,
          ].join("\n"),
          durationMs: Math.max(5, Number(g.durationSec || 5)) * 1000,
          cameraNote: `${lens} ${movement} ${angle}`,
          audioUrl: "",
          videoFragmentUrl: "",
          id: createId(),
          createdAt: now,
          updatedAt: now,
          };
        })
      );
      // 修正顺序
      const list = await db.shots.where("chapterId").equals(episodeId).sortBy("createdAt");
      await Promise.all(list.map((s, i) => db.shots.update(s.id, { order: i })));
      await refreshAll();
    } finally {
      setGeneratingShots(false);
    }
  }

  async function generateAIImage(kind: "character" | "scene" | "shot", payload: {
    name: string;
    description: string;
    ageGroup?: string;
    gender?: string;
    backstory?: string;
    cameraNote?: string;
    shotType?: string;
    sceneName?: string;
    characterNames?: string[];
    referenceImageUrls?: string[];
    referenceImageItems?: Array<{ url: string; label?: string }>;
    useImageToImage?: boolean;
  }): Promise<string | null> {
    try {
      const out = await fetchGeneratedImageWithJimengPoll({
        kind,
        ...payload,
        stylePrompt: projectStylePrompt,
      });
      if (out.error) {
        const need = out.need?.length ? `\n缺少或需确认配置：${out.need.join("、")}` : "";
        alert((out.error || "AI生成失败，已使用本地预览图") + need);
        return svgPlaceholderDataUrl(payload.name || payload.description || "生成失败");
      }
      return out.imageUrl || svgPlaceholderDataUrl(payload.name || payload.description || "AI预览");
    } catch {
      return svgPlaceholderDataUrl(payload.name || payload.description || "AI预览");
    }
  }

  async function generateFrameImage() {
    if (!selectedShot) return;
    const asset = getShotAsset(selectedShot);
    if (!asset) return;
    setGeneratingFrame(true);
    setGeneratingFrameType(frameType);
    setGeneratingFrameShotId(selectedShot.id);
    try {
      const shotTypeMap: Record<FrameType, string> = {
        keyframe: "关键帧",
        startFrame: "首帧",
        endFrame: "尾帧",
      };
      const promptByType: Record<FrameType, string> = {
        keyframe: asset.keyframePrompt,
        startFrame: asset.startFramePrompt,
        endFrame: asset.endFramePrompt,
      };
      const referenceItems = getUsableFrameReferenceItems(selectedShot, asset);
      const missingRefs = getMissingFrameReferenceNames(selectedShot, asset);
      if (!referenceItems.length) {
        alert(
          missingRefs.length
            ? `请先补齐可用参考图后再生成：${missingRefs.join("、")}`
            : "请先为当前镜头关联场景图或角色图，再生成关键帧/首尾帧。"
        );
        return;
      }
      if (missingRefs.length) {
        const cont = confirm(
          `以下素材缺少可用图片，将不会作为图生图参考：\n${missingRefs.join("、")}\n\n是否仍继续生成？`
        );
        if (!cont) return;
      }
      const uploadedReferenceItems = await Promise.all(
        referenceItems.map(async (item, idx) => {
          if (item.url.startsWith("data:image/")) {
            const cloudUrl = await uploadDataUrlToCloud(
              item.url,
              `shot_${selectedShot.id}_${idx + 1}.png`
            );
            return { ...item, url: cloudUrl || item.url };
          }
          return item;
        })
      );
      const mentionRefs = uploadedReferenceItems.map((x) => ({
        at: x.at,
        name: x.source === "scene" ? x.sceneName || selectedScene?.name || "场景" : x.characterName || x.label.replace(/^角色：/, ""),
        source: x.source,
      }));
      const promptWithMentions = applyAtMentionsToPrompt(promptByType[frameType], mentionRefs);
      const atMapping = uploadedReferenceItems.map((x) => `${x.at}=${x.label}`).join("；");
      const hardConstraints = [
        "硬性约束：必须使用下方全部参考图进行融合。",
        ...uploadedReferenceItems.map((x) =>
          x.source === "scene"
            ? `${x.at} 是场景/背景参考，构图、环境与空间结构以其为准。`
            : `${x.at} 是角色形象参考，对应人物外观必须与其一致，不可替换或遗漏。`
        ),
        "画面必须包含全部出场角色（空镜头除外），禁止无关人物，禁止水印和文字。",
      ].join("\n");
      const aiUrl = await generateAIImage("shot", {
        name: `镜头${selectedShot.order + 1}`,
        description: `${promptWithMentions}\n参考图绑定：${atMapping}\n${hardConstraints}`,
        cameraNote: selectedShot.cameraNote || "",
        shotType: shotTypeMap[frameType],
        sceneName: selectedScene?.name || "",
        characterNames: selectedCharacters.map((c) => c.name),
        useImageToImage: true,
        referenceImageUrls: uploadedReferenceItems.map((x) => x.url),
        referenceImageItems: uploadedReferenceItems.map((x) => ({ url: x.url, label: `${x.at} ${x.label}` })),
      });
      if (!aiUrl) return;
      const patch: Partial<ShotAssetState> =
        frameType === "keyframe"
          ? { keyframeUrl: aiUrl, singleRefUrl: aiUrl }
          : frameType === "startFrame"
            ? { startFrameUrl: aiUrl, startRefUrl: aiUrl }
            : { endFrameUrl: aiUrl, endRefUrl: aiUrl };
      updateShotAsset(selectedShot.id, patch);
    } finally {
      setGeneratingFrame(false);
      setGeneratingFrameType(null);
      setGeneratingFrameShotId("");
    }
  }

  async function generateShotVideo(shot: Shot) {
    const asset = getShotAsset(shot);
    if (!asset) return;
    const linkedScene = scenes.find((x) => x.id === shot.sceneId);
    const linkedCharacterNames = getEffectiveShotCharacterIds(shot)
      .map((id) => characters.find((c) => c.id === id)?.name)
      .filter(Boolean)
      .join("、");
    const adjacent = resolveAdjacentSeedanceFrames(shot, asset);
    const provider: VideoGenProvider = getVideoProviderByModel(asset.videoModel);
    const isSeedance = provider === "seedance";

    if (isSeedance && asset.usePrevEndAsStart && adjacent.idx > 0 && !adjacent.prevEndUrl) {
      alert(`上一镜头（镜头${adjacent.idx}）还没有尾帧，无法作为本镜头首帧参考。请先生成上一镜头尾帧。`);
      return;
    }
    if (isSeedance && asset.useNextStartAsEnd) {
      if (!adjacent.next) {
        alert("当前已是最后一个镜头，没有下一镜头首帧可用。");
        return;
      }
      if (!adjacent.nextStartUrl) {
        alert(`下一镜头（镜头${adjacent.idx + 2}）还没有首帧，无法作为本镜头尾帧参考。请先生成下一镜头首帧。`);
        return;
      }
    }

    const seedanceStartUrl = isSeedance && adjacent.usePrevEndAsStart ? adjacent.prevEndUrl : "";
    const seedanceEndUrl = isSeedance && adjacent.useNextStartAsEnd ? adjacent.nextStartUrl : "";

    const hasFirstLastRefs =
      (asset.refMode === "first-last" && asset.startRefUrl && asset.endRefUrl) ||
      (!!seedanceStartUrl && !!seedanceEndUrl);
    const hasSingleRef =
      (asset.refMode === "single" && asset.singleRefUrl) ||
      (!!seedanceStartUrl && !seedanceEndUrl);
    const mode: JimengMode = hasFirstLastRefs
      ? "image2video-first-last"
      : hasSingleRef
        ? seedanceStartUrl
          ? "image2video-first"
          : asset.singleImageVideoMode || "image2video-camera"
        : "text2video";
    const compact = asset.compactVideoRiskPrompt === true;
    const useCompactPrompt = compact || mode !== "text2video";
    const prompt = useCompactPrompt
      ? [
          mode !== "text2video" ? buildCompactImageToVideoPrompt(shot, asset, mode) : "",
          mode === "text2video" ? `景别${asset.lens}，运镜${asset.movement}，角度${asset.angle}，画幅${asset.videoAspectRatio}，${asset.resolution}。` : "",
          mode === "text2video" ? `剧情要点：${(shot.scriptLine || "").trim().slice(0, 200)}` : "",
          mode === "text2video" ? (asset.videoPrompt || "").trim().slice(0, 400) : "",
          mode === "text2video" ? (asset.actionPrompt || "").trim().slice(0, 200) : "",
        ]
          .filter(Boolean)
          .join("\n")
      : [
          projectStylePrompt ? `全局风格：${projectStylePrompt}` : "",
          `关联场景：${linkedScene?.name || "未绑定"}。${linkedScene?.description || ""}`,
          `关联角色：${linkedCharacterNames || "无"}`,
          `剧情片段：${shot.scriptLine || ""}`,
          `镜头备注：${shot.cameraNote || ""}`,
          asset.videoPrompt,
          `动作描述：${asset.actionPrompt}`,
          `景别：${asset.lens}`,
          `运镜：${asset.movement}`,
          `角度：${asset.angle}`,
          `画幅比例：${asset.videoAspectRatio}`,
          `清晰度：${asset.resolution}`,
          `参考图模式：${asset.refMode === "first-last" ? "首尾帧" : "单图"}`,
          asset.refMode === "single" && asset.singleRefUrl ? `参考图(单图)：${asset.singleRefUrl}` : "",
          asset.refMode === "first-last" && asset.startRefUrl ? `参考图(首帧)：${asset.startRefUrl}` : "",
          asset.refMode === "first-last" && asset.endRefUrl ? `参考图(尾帧)：${asset.endRefUrl}` : "",
          `音效：${asset.sfx}`,
          `背景音乐：${asset.bgm}`,
          `台词：${asset.dialogue}`,
        ]
          .filter(Boolean)
          .join("\n");
    // 默认关闭时移除音效、背景音乐和台词，避免这些内容注入视频提示词。
    let promptToSend = includeSoundDetails
      ? prompt
      : prompt
          .split("\n")
          .filter((line) => !line.includes("\u97f3\u6548") && !line.includes("\u80cc\u666f\u97f3\u4e50") && !line.includes("\u53f0\u8bcd"))
          .join("\n");

    const startImageUrl =
      seedanceStartUrl ||
      (mode === "image2video-first-last" ? asset.startRefUrl || "" : "") ||
      "";
    const endImageUrl =
      seedanceEndUrl ||
      (mode === "image2video-first-last" ? asset.endRefUrl || "" : "") ||
      "";
    const singleImageUrl =
      (mode === "image2video-first" || mode === "image2video-camera"
        ? asset.singleRefUrl || seedanceStartUrl || ""
        : asset.singleRefUrl || "") || "";

    // Seedance：先确定最终 mode 与图片列表顺序，再把「图片N」写进 text 提示词
    let seedanceMode: JimengMode = mode;
    if (isSeedance) {
      if (startImageUrl && endImageUrl) seedanceMode = "image2video-first-last";
      else if (startImageUrl && !asset.singleRefUrl && mode === "text2video") seedanceMode = "image2video-first";
    }

    const seedanceBindings = isSeedance
      ? buildSeedanceImageBindings(shot, asset, {
          startImageUrl,
          endImageUrl,
          singleImageUrl: singleImageUrl || startImageUrl,
          mode: seedanceMode,
        })
      : null;

    if (seedanceBindings) {
      // 角色名/场景名 -> 图片N（名字）。图片N/视频N/音频N 编号与 content 顺序一致，总表由后端统一注入。
      const sortedNames = [...seedanceBindings.nameBindings].sort((a, b) => b.name.length - a.name.length);
      for (const item of sortedNames) {
        const tagged = `${item.token}（${item.name}）`;
        if (promptToSend.includes(tagged)) continue;
        if (!promptToSend.includes(item.name)) continue;
        promptToSend = promptToSend.split(item.name).join(tagged);
      }
    }



    const reqBody: Record<string, unknown> = {
      mode: isSeedance ? seedanceMode : mode,
      prompt: promptToSend,
      duration: asset.durationSec,
      /** 传给即梦 API（req_key / resolution 等），此前仅写在 prompt 里未生效 */
      resolution: asset.resolution,
      videoAspectRatio: asset.videoAspectRatio,
      cameraScript: `景别:${asset.lens}; 运镜:${asset.movement}; 角度:${asset.angle}; 画幅:${asset.videoAspectRatio}; 清晰度:${asset.resolution}; ${shot.cameraNote || ""}`,
    };

    if ((isSeedance ? seedanceMode : mode) === "image2video-first") {
      reqBody.imageUrl = singleImageUrl || startImageUrl || asset.singleRefUrl;
    }
    if ((isSeedance ? seedanceMode : mode) === "image2video-camera") {
      reqBody.imageUrl = singleImageUrl || asset.singleRefUrl;
    }
    if ((isSeedance ? seedanceMode : mode) === "image2video-first-last") {
      reqBody.startImageUrl = startImageUrl || asset.startRefUrl;
      reqBody.endImageUrl = endImageUrl || asset.endRefUrl;
    } else if (isSeedance) {
      if (startImageUrl) reqBody.startImageUrl = startImageUrl;
      if (endImageUrl) reqBody.endImageUrl = endImageUrl;
    }

    const videoApi =
      provider === "minimax"
        ? "/api/minimax/video"
        : provider === "minimax-h3"
          ? "/api/minimax-h3/video"
        : provider === "seedance"
          ? "/api/seedance/video"
          : "/api/jimeng/video";
    if (provider === "seedance") {
      reqBody.modelKey = getSeedanceModelKey(asset.videoModel);
      reqBody.referenceVideoUrl = asset.referenceVideoUrl;
      reqBody.referenceAudioUrl = asset.referenceAudioUrl;
      reqBody.generateAudio = asset.generateAudio === true;
      // 角色/场景参考图：后端会按统一顺序编号为 图片N
      reqBody.referenceImages = (seedanceBindings?.images || [])
        .filter((x) => x.source === "character" || x.source === "scene")
        .map((x) => ({
          url: x.url,
          role: "reference_image" as const,
          label: x.label,
        }));
      if (startImageUrl) reqBody.startImageUrl = startImageUrl;
      if (endImageUrl) reqBody.endImageUrl = endImageUrl;
      if (seedanceMode === "image2video-first-last") {
        reqBody.mode = "image2video-first-last";
        reqBody.startImageUrl = startImageUrl || asset.startRefUrl;
        reqBody.endImageUrl = endImageUrl || asset.endRefUrl;
      } else if (seedanceMode === "image2video-first") {
        reqBody.mode = "image2video-first";
        reqBody.imageUrl = singleImageUrl || startImageUrl || asset.singleRefUrl;
      }
    }

    const videoStartedAt = new Date().toISOString();
    setGeneratingVideo(true);
    setVideoGeneratingShotIds((prev) => (prev.includes(shot.id) ? prev : [...prev, shot.id]));
    setVideoGeneratingStartedAt((prev) => (prev[shot.id] ? prev : { ...prev, [shot.id]: Date.parse(videoStartedAt) }));
    let keepGenerating = false;
    try {
      const res = await fetch(videoApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reqBody),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "视频生成失败");
      if (Number(data.billing?.chargedPoints || 0) > 0) {
        emitAccountBalanceChanged({
          scene: "video-generation",
          chargedPoints: Number(data.billing?.chargedPoints || 0),
          billedSeconds: Number(data.billing?.billedSeconds || 0),
          ratePerSecond: Number(data.billing?.ratePerSecond || 0),
        });
      }
      if (data.status === "ready" && data.videoUrl) {
        const patch: Partial<Shot> = {
          videoFragmentUrl: data.videoUrl,
          videoTask: undefined,
          updatedAt: new Date().toISOString(),
        };
        if (typeof data.audioUrl === "string" && data.audioUrl.trim()) {
          patch.audioUrl = data.audioUrl.trim();
        }
        await db.shots.update(shot.id, patch);
        await refreshAll();
        void cacheShotVideoLocally(shot.id, data.videoUrl).then((ok) => {
          if (ok) setVideoCacheRev((x) => x + 1);
        });
      } else if (data.status === "processing" && data.taskId) {
        keepGenerating = true;
        const videoTask: ShotVideoTask = {
          taskId: String(data.taskId),
          mode: isSeedance ? seedanceMode : mode,
          resolution: asset.resolution,
          provider,
          startedAt: videoStartedAt,
        };
        await db.shots.update(shot.id, { videoTask, updatedAt: videoStartedAt });
        setShots((prev) => prev.map((item) => (item.id === shot.id ? { ...item, videoTask, updatedAt: videoStartedAt } : item)));
        setPendingVideoTasks((prev) => ({
          ...prev,
          [shot.id]: videoTask,
        }));
      } else {
        throw new Error("已提交任务，但未返回可用 taskId");
      }
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      alert(`视频生成失败：${formatJimengVideoErrorForUser(raw)}`);
    } finally {
      setGeneratingVideo(false);
      if (!keepGenerating) {
        setVideoGeneratingShotIds((prev) => prev.filter((id) => id !== shot.id));
        setVideoGeneratingStartedAt((prev) => {
          const next = { ...prev };
          delete next[shot.id];
          return next;
        });
      }
    }
  }

  async function compose() {
    const clips = shots.filter((x) => x.videoFragmentUrl);
    if (!clips.length) {
      alert("请先生成镜头视频");
      return;
    }
    setComposing(true);
    try {
      const now = new Date().toISOString();
      await db.works.add({
        id: createId(),
        dramaId: projectId,
        chapterId: episodeId,
        title: episode?.title || "新作品",
        videoUrl: clips[0].videoFragmentUrl || "",
        durationSec: Math.round(clips.reduce((s, c) => s + c.durationMs, 0) / 1000),
        clipCount: clips.length,
        status: "done",
        createdAt: now,
        updatedAt: now,
      });
      await refreshAll();
      setStep("works");
    } finally {
      setComposing(false);
    }
  }

  if (!project || !episode) {
    return <div className="flex min-h-screen items-center justify-center bg-[#020917] text-[#93a6cc]">加载中...</div>;
  }

  return (
    <div className="bg-stage min-h-screen px-4 py-4 text-white lg:px-6">
      <div className="mx-auto w-full max-w-none space-y-5">
        <header className="glass-card hero-sheen overflow-hidden px-4 py-4">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Link href="/" className="glass-pill text-sm text-stage-soft hover:text-white">
                返回工作台
              </Link>
              <button
                type="button"
                className="glass-pill text-sm text-stage-soft hover:text-white"
                onClick={() => router.push(`/project/${projectId}`)}
              >
                返回项目
              </button>
              <span className="glass-pill text-xs">{APP_NAME}</span>
            </div>

            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_660px]">
              <div className="min-w-0">
                <div className="text-2xl font-semibold text-white md:text-3xl">{episode.title}</div>
                <div className="mt-1 text-sm text-stage-soft">{project.title}</div>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-stage-soft">{currentStepMeta.description}</p>

                <div className="mt-3 flex flex-wrap gap-2 text-sm">
                  <span className="glass-pill">{shots.length} 个镜头</span>
                  <span className="glass-pill">{characters.length} 个角色</span>
                  <span className="glass-pill">{scenes.length} 个场景</span>
                  <span className="glass-pill">{works.length} 个作品</span>
                </div>
              </div>

              <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {STEPS.map((label, index) => {
                    const key = STEP_KEYS[index];
                    const active = key === step;
                    const completed = index < currentStepIndex;
                    return (
                      <button
                        key={key}
                        type="button"
                        data-selected={active}
                        onClick={() => setStep(key)}
                        className="glass-option min-h-[84px] px-3 py-2.5 text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-white">{label}</span>
                          <span className="glass-pill px-2 py-1 text-[10px]">{completed ? "已完成" : index + 1}</span>
                        </div>
                        <div className="mt-1 text-[11px] leading-4 text-stage-soft">{STEP_META[key].title}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="glass-panel p-4">
                  <p className="section-kicker">Episode workspace</p>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold text-white">{currentStepMeta.title}</h2>
                    <span className="glass-pill text-[11px]">步骤 {currentStepIndex + 1}</span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-stage-soft">
                    当前进度在第 {currentStepIndex + 1} 步。你可以按顺序推进，也可以随时回到前面的阶段继续调整。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </header>

        <main className="space-y-4">
        {step === "script" && (
          <div className="glass-card">
            <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="section-kicker">Episode script</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">确认本集剧本</h3>
                <p className="mt-2 text-sm leading-7 text-stage-soft">
                  剧本是后续提取角色、识别场景和生成分镜的基础。建议先在这里把本集内容收顺。
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-secondary" onClick={() => setEditingScript(true)}>
                  编辑剧本
                </button>
                <button type="button" className="btn-secondary" onClick={extractAI} disabled={extracting}>
                  {extracting ? "正在提取角色与场景..." : "提取角色与场景"}
                </button>
                <button type="button" className="btn-primary" onClick={() => setStep("characters")}>
                  下一步：角色设定
                </button>
              </div>
            </div>
            {!editingScript ? (
              <div className="glass-panel max-h-[74vh] overflow-auto whitespace-pre-wrap font-mono text-sm leading-7 text-[#d7e5ff]">
                {scriptText || "当前还没有本集剧本内容。"}
              </div>
            ) : (
              <div className="space-y-3">
                <textarea className="input h-[74vh] py-4 text-sm leading-7 outline-none" value={scriptText} onChange={(e) => setScriptText(e.target.value)} />
                <div className="flex flex-wrap justify-end gap-3">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setScriptText(episode.script || "");
                      setEditingScript(false);
                    }}
                  >
                    取消
                  </button>
                  <button type="button" className="btn-primary" onClick={saveScript} disabled={savingScript}>
                    {savingScript ? "正在保存..." : "保存剧本"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {step === "characters" && (
          <div className="glass-card">
            <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="section-kicker">Character setup</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">统一角色设定</h3>
                <p className="mt-2 text-sm leading-7 text-stage-soft">
                  角色形象会被后续关键帧、参考图和视频镜头反复引用，建议先把核心角色整理完整。
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-secondary" onClick={generateAllCharacterImages} disabled={batchGeneratingCharacters || !characters.length}>
                  {batchGeneratingCharacters ? "正在批量生成..." : "一键生成人物"}
                </button>
                <button type="button" className="btn-primary" onClick={() => setStep("scenes")}>
                  下一步：场景设定
                </button>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-7">
              <button type="button" className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30" onClick={() => setCharacterDraft({ name: "", ageGroup: "青年", gender: "其他", description: "", backstory: "" })}>
                <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
                <div className="text-lg font-semibold text-white">新增角色</div>
                <div className="mt-2 text-sm leading-7 text-stage-soft">补充角色名称、外观设定与背景故事，并生成统一形象。</div>
              </button>
              <button
                type="button"
                className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30"
                onClick={() => {
                  setCharacterLibraryMode("add");
                  setCharacterLibraryOpen(true);
                }}
              >
                <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
                <div className="text-lg font-semibold text-white">从角色库添加</div>
                <div className="mt-2 text-sm leading-7 text-stage-soft">复用已有角色资产，加快整部短剧的人物统一。</div>
              </button>
              {characters.map((c) => (
                <div key={c.id} className="glass-panel p-3">
                  <div className="h-36 overflow-hidden rounded-2xl bg-white/5">{c.images[0]?.url ? <img src={c.images[0].url} alt="" className="h-full w-full object-cover object-top" onError={(e) => { e.currentTarget.src = svgPlaceholderDataUrl(c.name, 360, 240); }} /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无形象</div>}</div>
                  <div className="mt-2 text-sm font-semibold">{c.name}</div>
                  <div className="mt-1 line-clamp-2 text-xs text-stage-soft">{c.description || c.backstory || "暂无描述"}</div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => setCharacterDraft({ id: c.id, name: c.name, ageGroup: c.ageGroup || "青年", gender: c.gender || "其他", description: c.description || "", backstory: c.backstory || "", imageUrl: c.images[0]?.url })}>编辑设定</button>
                    <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={generatingCharacterIds.includes(c.id)} onClick={async () => { setGeneratingCharacterIds((prev) => (prev.includes(c.id) ? prev : [...prev, c.id])); const aiUrl = await generateAIImage("character", { name: c.name, description: c.description || "", ageGroup: c.ageGroup, gender: c.gender, backstory: c.backstory }); if (aiUrl) await upsertCharacterAvatar(c, aiUrl); setGeneratingCharacterIds((prev) => prev.filter((id) => id !== c.id)); await refreshAll(); }}>{generatingCharacterIds.includes(c.id) ? "正在生成..." : "AI 生成"}</button>
                    <label className="btn-secondary cursor-pointer px-3 py-2 text-xs">上传形象<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const input = e.currentTarget; const f = input.files?.[0]; if (!f) return; const url = await readFileAsCloudUrl(f, `character_${c.id}`); const now = new Date().toISOString(); const avatar = c.images.find((x) => x.type === "avatar"); const images = avatar ? c.images.map((x) => (x.type === "avatar" ? { ...x, url } : x)) : [...c.images, { id: createId(), type: "avatar" as const, url, createdAt: now }]; await db.characters.update(c.id, { images, updatedAt: now }); await refreshAll(); input.value = ""; }} /></label>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === "scenes" && (
          <div className="glass-card">
            <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="section-kicker">Scene setup</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">统一场景素材</h3>
                <p className="mt-2 text-sm leading-7 text-stage-soft">
                  先把本集常用场景补齐，后面的分镜和镜头生成就能直接调用，不容易跑偏。
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-secondary" onClick={generateAllSceneImages} disabled={batchGeneratingScenes || !scenes.length}>
                  {batchGeneratingScenes ? "正在批量生成..." : "一键生成场景"}
                </button>
                <button type="button" className="btn-primary" onClick={() => setStep("storyboard")}>
                  下一步：分镜拆解
                </button>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-7">
              <button type="button" className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30" onClick={() => setSceneDraft({ name: "", description: "" })}>
                <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
                <div className="text-lg font-semibold text-white">新增场景</div>
                <div className="mt-2 text-sm leading-7 text-stage-soft">补充场景名称、空间描述和参考图，让镜头拥有稳定背景。</div>
              </button>
              <button
                type="button"
                className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30"
                onClick={() => {
                  setSceneLibraryMode("add");
                  setSceneLibraryOpen(true);
                }}
              >
                <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
                <div className="text-lg font-semibold text-white">从场景库添加</div>
                <div className="mt-2 text-sm leading-7 text-stage-soft">复用已有场景资产，统一同一部短剧的空间风格。</div>
              </button>
              {scenes.map((s) => (
                <div key={s.id} className="glass-panel p-3">
                  <div className="h-36 overflow-hidden rounded-2xl bg-white/5">{s.imageUrl ? <img src={s.imageUrl} alt="" className="h-full w-full object-contain" onError={(e) => { e.currentTarget.src = svgPlaceholderDataUrl(s.name, 360, 240); }} /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无场景图</div>}</div>
                  <div className="mt-2 text-sm font-semibold">{s.name}</div>
                  <div className="mt-1 line-clamp-2 text-xs text-stage-soft">{s.description || "暂无描述"}</div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => setSceneDraft({ id: s.id, name: s.name, description: s.description, imageUrl: s.imageUrl })}>编辑场景</button>
                    <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={generatingSceneIds.includes(s.id)} onClick={async () => { setGeneratingSceneIds((prev) => (prev.includes(s.id) ? prev : [...prev, s.id])); const aiUrl = await generateAIImage("scene", { name: s.name, description: s.description || "" }); if (aiUrl) await db.scenes.update(s.id, { imageUrl: aiUrl, updatedAt: new Date().toISOString() }); setGeneratingSceneIds((prev) => prev.filter((id) => id !== s.id)); await refreshAll(); }}>{generatingSceneIds.includes(s.id) ? "正在生成..." : "AI 生成"}</button>
                    <label className="btn-secondary cursor-pointer px-3 py-2 text-xs">上传场景图<input type="file" accept="image/*" className="hidden" onChange={async (e) => { const input = e.currentTarget; const f = input.files?.[0]; if (!f) return; const url = await readFileAsCloudUrl(f, `scene_${s.id}`); await db.scenes.update(s.id, { imageUrl: url, updatedAt: new Date().toISOString() }); await refreshAll(); input.value = ""; }} /></label>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {step === "storyboard" && (
          <div className="glass-card storyboard-panel">
            <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="section-kicker">Storyboard</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">拆解镜头分镜</h3>
                <p className="mt-2 text-sm leading-7 text-stage-soft">
                  这里会把剧本拆成镜头单元，并关联场景、角色和时长信息，方便后续直接进入生成。
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-secondary" onClick={generateShots} disabled={generatingShots}>{generatingShots ? "正在生成分镜..." : "根据剧本自动生成"}</button>
                <button type="button" className="btn-primary" onClick={() => setStep("production")}>下一步：镜头制作</button>
              </div>
            </div>
            <div className="space-y-3">
              {shots.map((s, i) => (
                <div key={s.id} className="glass-panel">
                  <div className="mb-2 flex items-start gap-3"><div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-xs">{i + 1}</div><div className="flex-1 text-sm leading-7">{s.scriptLine}</div><div className="glass-pill text-[11px]">{Math.round(s.durationMs / 1000)}s</div></div>
                  <div className="mb-2 text-xs text-[#9fb4df]">镜头说明：{s.cameraNote || "中景固定镜头"}</div>
                  {!!s.narration && (
                    <div className="mb-2 whitespace-pre-wrap rounded-2xl border border-white/8 bg-black/20 p-3 text-xs leading-6 text-[#b9c9eb]">
                      {s.narration
                        .split("\n")
                        .filter((line) => !line.startsWith("图片提示词：") && !line.startsWith("视频提示词："))
                        .join("\n")}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="glass-pill">关联场景：{scenes.find((x) => x.id === s.sceneId)?.name || "未绑定"}</span>
                    {getEffectiveShotCharacterIds(s).map((cid) => (
                      <span key={cid} className="glass-pill">
                        关联角色：{characters.find((c) => c.id === cid)?.name || "未知"}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {!shots.length && <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">当前还没有分镜，点击“根据剧本自动生成”开始拆解。</div>}
            </div>
          </div>
        )}

        {step === "production" && (
          <div className="glass-card space-y-4 production-workspace">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="section-kicker">Shot production</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">镜头生成与合成</h3>
                <p className="mt-2 text-sm leading-7 text-stage-soft">
                  左侧选择镜头，中间预览素材与视频，右侧调整关键帧和视频生成参数。这里尽量保持逐镜头推进，方便排错。
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="btn-secondary" onClick={() => setStep("storyboard")}>
                  返回分镜
                </button>
                <button type="button" className="btn-primary" onClick={() => setStep("works")}>
                  查看作品
                </button>
              </div>
            </div>

            <div className="grid gap-3 lg:grid-cols-[390px_minmax(0,1fr)_540px]">
            <div className="glass-panel lg:max-h-[calc(100vh-130px)] lg:overflow-hidden">
              <div className="mb-3 flex items-center justify-between">
                <div className="text-sm font-semibold text-white">分镜列表</div>
                <span className="glass-pill text-[11px]">{shots.length} 个镜头</span>
              </div>
              <div className="max-h-[70vh] space-y-2 overflow-auto">
                {shots.map((s, idx) => (
                  <button key={s.id} type="button" onClick={() => setSelectedShotId(s.id)} className={`w-full rounded-2xl border p-3 text-left text-xs ${selectedShotId === s.id ? "border-sky-400/50 bg-sky-500/10" : "border-white/8 bg-black/20"}`}>
                    <div className="font-medium text-white">镜头 {idx + 1}</div><div className="mt-2 line-clamp-2 leading-6 text-stage-soft">{s.scriptLine}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="glass-panel">
              <div className="mb-3 flex items-center gap-2">
                <button type="button" className={productionTab === "media" ? "btn-primary px-4 py-2 text-sm" : "btn-secondary px-4 py-2 text-sm"} onClick={() => setProductionTab("media")}>媒体预览</button>
                <button type="button" className={productionTab === "edit" ? "btn-primary px-4 py-2 text-sm" : "btn-secondary px-4 py-2 text-sm"} onClick={() => setProductionTab("edit")}>视频编辑</button>
              </div>
              {productionTab === "media" && (
                <div className="space-y-3">
                  <div className="relative aspect-video overflow-hidden rounded-xl border border-[#1a2744] bg-black">
                    {selectedShot?.videoFragmentUrl ? (
                      <>
                        {/\.m3u8(\?|#|$)/i.test(selectedShot.videoFragmentUrl) && (
                          <div className="absolute left-0 right-0 top-0 z-10 bg-[#2a1f08]/95 px-2 py-1.5 text-center text-[10px] text-[#ffd89a]">
                            当前为 m3u8 流：已用 Hls.js 在 Chrome 中播放；若仍黑屏请点「新窗口打开」或换网络后重试。（直链 mp4/webm 会在后台自动缓存到本机浏览器，同设备可长期播放）
                          </div>
                        )}
                        <video
                          key={`${selectedShot.id}-${videoPlaybackUrl || selectedShot.videoFragmentUrl}`}
                          ref={previewVideoRef}
                          controls
                          playsInline
                          preload="auto"
                          className="h-full w-full"
                          onError={() => setPreviewVideoBad(true)}
                          onLoadedData={(e) => {
                            const v = e.currentTarget;
                            const url = videoPlaybackUrl || selectedShot.videoFragmentUrl || "";
                            if (/\.m3u8(\?|#|$)/i.test(url)) {
                              setPreviewVideoBad(false);
                              return;
                            }
                            if (v.videoWidth === 0 && v.videoHeight === 0) {
                              setPreviewVideoBad(true);
                            } else {
                              setPreviewVideoBad(false);
                            }
                          }}
                        />
                        {previewVideoBad && (
                          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 p-4 text-center text-xs text-[#c7d8fb]">
                            <p className="max-w-sm leading-relaxed">
                              无法播放或<strong className="text-[#ffb4b4]">黑屏 / 0:00</strong>：常见为
                              <strong className="text-white">链已过期</strong>、<strong className="text-white">非视频文件</strong>、
                              <strong className="text-white">浏览器解码不了</strong>，或历史版本误存了<strong className="text-white">错误字段里的链接</strong>。
                              当前服务端已修复：<strong className="text-white">轮询结果无 task_id 回显时仍会解析终态下的 video_url</strong>，并与 task_id 锚定逻辑并存。
                              若仍异常，请先<strong className="text-white">清除本镜头视频地址</strong>后<strong className="text-white">重新生成</strong>（勿反复付费测旧错链）。
                            </p>
                            <a
                              href={selectedShot.videoFragmentUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded bg-[#2c6cff] px-3 py-1.5 text-white hover:opacity-90"
                            >
                              新窗口打开链接自检
                            </a>
                            <button
                              type="button"
                              className="text-[11px] text-[#93a6cc] underline"
                              onClick={async () => {
                                if (!selectedShot) return;
                                const now = new Date().toISOString();
                                await deleteShotVideoCache(selectedShot.id);
                                await db.shots.update(selectedShot.id, { videoFragmentUrl: "", updatedAt: now });
                                setShots((prev) => prev.map((s) => (s.id === selectedShot.id ? { ...s, videoFragmentUrl: "", updatedAt: now } : s)));
                                setPreviewVideoBad(false);
                                setVideoCacheRev((x) => x + 1);
                                await refreshAll();
                              }}
                            >
                              清除本镜头错误视频地址
                            </button>
                          </div>
                        )}
                      </>
                    ) : videoGeneratingShotIds.includes(selectedShotId) ? (
                      <div className="flex h-full items-center justify-center p-3">
                        <div className="flex max-w-md flex-col items-center gap-2 rounded-lg border border-[#2b416e] bg-[#0a1228]/90 px-4 py-3 text-center text-sm text-[#c7d8fb]">
                          <div className="flex items-center gap-3">
                            <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[#7db4ff] border-t-transparent" />
                            <span>
                              视频生成中... 已耗时{" "}
                              {Math.max(
                                0,
                                Math.floor(
                                  (videoGeneratingNow - (videoGeneratingStartedAt[selectedShotId] || videoGeneratingNow)) / 1000
                                )
                              )}
                              s
                            </span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-[#8fa8d4]">
                            即梦文生视频/图生视频在云端排队渲染，常见需 <strong className="text-[#b8d4ff]">2～10 分钟</strong>
                            ，高峰期或 1080p 可能更久；若超过 15 分钟会自动结束等待并提示。
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-[#93a6cc]">当前镜头暂无视频</div>
                    )}
                  </div>
                  {selectedShot?.videoFragmentUrl && !/\.m3u8(\?|#|$)/i.test(selectedShot.videoFragmentUrl) && (
                    <p className="text-[10px] leading-relaxed text-[#6f86b6]">
                      直链视频会在生成成功后经服务器代理拉取并写入本浏览器 IndexedDB；只要不换电脑、不清理站点数据，即可优先离线播放。厂商链接仍会保存在分镜中以便核对。
                    </p>
                  )}
                  <div className="rounded-xl border border-[#1a2744] bg-[#070f24] p-2 text-xs text-[#9fb4df]">
                    <div className="mb-2 flex items-center justify-between">
                      <div className="font-medium text-white">分镜素材</div>
                      <button
                        type="button"
                        className="rounded bg-[#3b1f2a] px-2 py-1 text-[11px] text-[#ffb7c5] hover:bg-[#53283a]"
                        onClick={() => {
                          if (!confirm("确认清空当前分集的分镜素材吗？将清空关键帧/首帧/尾帧、参考图和镜头素材配置。")) return;
                          setShotAssets({});
                          setPendingVideoTasks({});
                          setVideoGeneratingShotIds([]);
                          setVideoGeneratingStartedAt({});
                        }}
                      >
                        清空素材
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { key: "keyframeUrl", label: "关键帧" },
                        { key: "startFrameUrl", label: "首帧" },
                        { key: "endFrameUrl", label: "尾帧" },
                      ].map((item) => {
                        const url = currentAsset?.[item.key as keyof ShotAssetState] as string | undefined;
                        const itemFrameType: FrameType =
                          item.key === "keyframeUrl" ? "keyframe" : item.key === "startFrameUrl" ? "startFrame" : "endFrame";
                        const isGeneratingThisItem =
                          generatingFrame &&
                          generatingFrameShotId === selectedShotId &&
                          generatingFrameType === itemFrameType;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            className="overflow-hidden rounded border border-[#1a2744] bg-[#0a1228] text-left"
                            onClick={() => {
                              if (!url) return;
                              setMaterialPreview({ url, label: item.label });
                            }}
                          >
                            <div className="relative aspect-video bg-[#070f24]">
                              {url ? <img src={url} alt="" className="h-full w-full object-contain" onError={(e) => { e.currentTarget.src = svgPlaceholderDataUrl(item.label, 180, 100); }} /> : <div className="flex h-full items-center justify-center text-[10px] text-[#6f86b6]">未生成</div>}
                              {isGeneratingThisItem && <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-[11px] font-semibold text-white">生成中...</div>}
                            </div>
                            <div className="px-1 py-1 text-[10px]">{item.label}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
              {productionTab === "edit" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    {shots.filter((s) => s.videoFragmentUrl).map((s, idx) => (
                      <div key={s.id} className="overflow-hidden rounded-lg border border-[#1a2744] bg-[#070f24]">
                        <CachedShotVideoPreview shot={s} cacheRev={videoCacheRev} className="h-20 w-full object-cover" />
                        <div className="px-2 py-1 text-xs">镜头{idx + 1}</div>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl border border-[#1a2744] bg-[#070f24] p-2"><div className="mb-2 text-xs text-[#93a6cc]">视频轨道</div><div className="flex gap-2 overflow-auto">{shots.filter((s) => s.videoFragmentUrl).map((s, idx) => (<div key={s.id} className="min-w-[120px] rounded bg-[#12264f] px-3 py-2 text-xs">镜头{idx + 1}</div>))}</div></div>
                </div>
              )}
            </div>
            <div className="glass-panel">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm">
                  <button type="button" data-selected={rightTab === "image"} className={rightTab === "image" ? "btn-primary px-4 py-2 text-sm" : "btn-secondary px-4 py-2 text-sm"} onClick={() => setRightTab("image")}>镜头图片</button>
                  <button type="button" data-selected={rightTab === "video"} className={rightTab === "video" ? "btn-primary px-4 py-2 text-sm" : "btn-secondary px-4 py-2 text-sm"} onClick={() => setRightTab("video")}>视频生成</button>
                </div>
              </div>
              {selectedShot && currentAsset ? (
                <>
                  {rightTab === "image" && (
                    <div className="space-y-2 text-xs lg:max-h-[calc(100vh-220px)] lg:overflow-y-auto lg:pr-1">
                      <div className="mb-1 flex items-center justify-between text-[#93a6cc]">
                        <span>背景图（自动关联镜头场景）</span>
                        <label className="cursor-pointer rounded bg-[#12264f] px-2 py-1 text-[11px]">
                          替换
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const input = e.currentTarget;
                              const f = input.files?.[0];
                              if (!f || !selectedShot) return;
                              const url = await readFileAsCloudUrl(f, `shot_bg_${selectedShot.id}`);
                              updateShotAsset(selectedShot.id, { backgroundOverrideUrl: url });
                              input.value = "";
                            }}
                          />
                        </label>
                      </div>
                      <div className="relative h-28 overflow-hidden rounded-lg border border-[#1a2744]">
                        <img src={currentAsset.backgroundOverrideUrl || selectedScene?.imageUrl || seededImageUrl(selectedShot.scriptLine, 640, 360)} alt="" className="h-full w-full object-cover" onError={(e) => { e.currentTarget.src = svgPlaceholderDataUrl("场景预览", 640, 360); }} />
                      </div>
                      <div className="flex items-center justify-between text-[#93a6cc]">
                        <span>出场角色（自动关联镜头角色）</span>
                        <button type="button" className="rounded bg-[#12264f] px-2 py-1 text-[11px]" onClick={openCharacterPicker}>选择角色</button>
                      </div>
                      <div className="flex gap-2 overflow-auto">
                        {selectedCharacters.map((c) => (
                          <div key={c.id} className="flex min-w-[58px] flex-col items-center gap-1">
                            <img src={getCharacterPrimaryImageUrl(c) || seededImageUrl(c.name, 64, 64)} alt="" className="h-10 w-10 rounded-full object-cover" onError={(e) => { e.currentTarget.src = svgPlaceholderDataUrl(c.name, 64, 64); }} />
                            <span className="line-clamp-1 text-[10px] text-[#c7d8fb]">{c.name}</span>
                          </div>
                        ))}
                        {!selectedCharacters.length && <div className="text-[#6f86b6]">无</div>}
                      </div>
                      {selectedShot && currentAsset && (
                        <div className="rounded border border-[#1a2744] bg-[#070f24] px-2 py-2 text-[11px] leading-5 text-[#9fb4df]">
                          <div className="mb-1 text-[#c7d8fb]">图生图将使用的参考（顺序即 @ 编号）</div>
                          {getUsableFrameReferenceItems(selectedShot, currentAsset).length ? (
                            <div className="space-y-1">
                              {getUsableFrameReferenceItems(selectedShot, currentAsset).map((item) => (
                                <div key={`${item.at}-${item.url}`} className="flex items-center gap-2">
                                  <img src={item.url} alt="" className="h-8 w-8 rounded object-cover" />
                                  <span>{item.at} · {item.label}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-amber-200">尚未关联可用背景/角色图</div>
                          )}
                          {getMissingFrameReferenceNames(selectedShot, currentAsset).length > 0 && (
                            <div className="mt-1 text-amber-200">
                              缺少：{getMissingFrameReferenceNames(selectedShot, currentAsset).join("、")}
                            </div>
                          )}
                        </div>
                      )}
                      <div>
                        <label className="mb-1 block text-[#c7d8fb]">图片模型</label>
                        <select className="w-full rounded border border-[#1a2744] bg-[#070f24] px-2 py-2" value={currentAsset.imageModel} onChange={(e) => updateShotAsset(selectedShot.id, { imageModel: e.target.value })}>
                          <option value="即梦">即梦</option>
                        </select>
                      </div>
                      <div className="flex gap-1">
                        <button type="button" data-selected={frameType === "keyframe"} className={`rounded px-2 py-1 ${frameType === "keyframe" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`} onClick={() => setFrameType("keyframe")}>关键帧</button>
                        <button type="button" data-selected={frameType === "startFrame"} className={`rounded px-2 py-1 ${frameType === "startFrame" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`} onClick={() => setFrameType("startFrame")}>首帧</button>
                        <button type="button" data-selected={frameType === "endFrame"} className={`rounded px-2 py-1 ${frameType === "endFrame" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`} onClick={() => setFrameType("endFrame")}>尾帧</button>
                      </div>
                      <textarea
                        className="h-36 w-full rounded border border-[#1a2744] bg-[#070f24] p-2"
                        value={frameType === "keyframe" ? currentAsset.keyframePrompt : frameType === "startFrame" ? currentAsset.startFramePrompt : currentAsset.endFramePrompt}
                        onChange={(e) =>
                          updateShotAsset(
                            selectedShot.id,
                            frameType === "keyframe"
                              ? { keyframePrompt: e.target.value }
                              : frameType === "startFrame"
                                ? { startFramePrompt: e.target.value }
                                : { endFramePrompt: e.target.value }
                          )
                        }
                      />
                      <div className="rounded border border-sky-400/15 bg-sky-500/10 px-3 py-2 text-[11px] leading-6 text-sky-100">
                        文生图 / 图生图每次扣 20 积分。
                      </div>
                      <div className="flex gap-2">
                        <button type="button" className="rounded bg-[#9ed0ff] px-3 py-2 text-[#0b1d3d]" onClick={generateFrameImage} disabled={generatingFrame}>
                          {generatingFrame ? "生成中..." : "生成图片"}
                        </button>
                        <button type="button" className="rounded bg-[#2c6cff] px-3 py-2" onClick={() => setRightTab("video")}>进入视频生成</button>
                      </div>
                    </div>
                  )}
                  {rightTab === "video" && (
                    <div className="space-y-2 text-xs lg:max-h-[calc(100vh-220px)] lg:overflow-y-auto lg:pr-1">
                      <div>
                        <label className="mb-1 block text-[#c7d8fb]">模型</label>
                        <select
                          className="w-full rounded border border-[#1a2744] bg-[#070f24] px-2 py-2"
                          value={currentAsset.videoModel}
                          onChange={(e) => {
                            const v = e.target.value;
                            setShowSeedanceReferences(false);
                            const res = coerceResolutionForVideoModel(v, currentAsset.resolution);
                            const durationSec =
                              v === MINIMAX_VIDEO_MODEL
                                ? snapMiniMaxUiDurationSec(currentAsset.durationSec)
                                : v === MINIMAX_H3_VIDEO_MODEL
                                  ? snapH3UiDurationSec(currentAsset.durationSec)
                                : isSeedanceVideoModel(v)
                                  ? snapSeedanceUiDurationSec(currentAsset.durationSec)
                                  : snapJimengUiDurationSec(currentAsset.durationSec);
                            updateShotAsset(selectedShot.id, { videoModel: v, resolution: res, durationSec });
                          }}
                        >
                          <option value={SEEDANCE_MINI_VIDEO_MODEL}>Seedance 2 mini（默认）</option>
                          <option value={JIMENG_VIDEO_MODEL}>即梦视频（火山引擎 3.0）</option>
                          <option value={MINIMAX_VIDEO_MODEL}>MiniMax 视频（海螺 API）</option>
                          <option value={MINIMAX_H3_VIDEO_MODEL}>MiniMax H3（本地 RTX 4090）</option>
                          <option value={SEEDANCE_PRO_VIDEO_MODEL}>Seedance 2.0（预留）</option>
                        </select>
                        {currentAsset.videoModel === MINIMAX_VIDEO_MODEL && (
                          <p className="mt-1 text-[10px] leading-relaxed text-[#6f86b6]">
                            需在服务端配置 <code className="text-[#9fb4df]">MINIMAX_API_KEY</code>
                            ；可选 <code className="text-[#9fb4df]">MINIMAX_MODEL_*</code> 覆盖默认模型（见 .env.example）。
                          </p>
                        )}
                        {currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL && (
                          <p className="mt-1 text-[10px] leading-relaxed text-[#6f86b6]">
                            使用你在 AutoDL 4090 上运行的 ComfyUI H3。服务端需配置 <code className="text-[#9fb4df]">MINIMAX_H3_COMFYUI_URL</code> 和对应的 API Format 工作流。
                          </p>
                        )}
                        {isSeedanceVideoModel(currentAsset.videoModel) && (
                          <p className="mt-1 text-[10px] leading-relaxed text-[#6f86b6]">
                            需在服务端配置 <code className="text-[#9fb4df]">SEEDANCE_API_KEY</code>。
                            {currentAsset.videoModel === SEEDANCE_PRO_VIDEO_MODEL
                              ? " Seedance 2.0 还需要填写 SEEDANCE_MODEL_2_0；未购买时会直接返回提示。"
                              : " Mini 版默认回退到官方 model id。"}
                          </p>
                        )}
                        <div className="mt-2 rounded border border-amber-400/15 bg-amber-500/10 px-3 py-2 text-[11px] leading-6 text-amber-100">
                          <div>Seedance 2.0：100 积分/秒</div>
                          <div>即梦 / MiniMax / Seedance 2 mini：60 积分/秒</div>
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <button type="button" data-selected={currentAsset.refMode === "single"} className={`rounded px-2 py-1 ${currentAsset.refMode === "single" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`} onClick={() => updateShotAsset(selectedShot.id, { refMode: "single" })}>单图</button>
                        <button type="button" data-selected={currentAsset.refMode === "first-last"} className={`rounded px-2 py-1 ${currentAsset.refMode === "first-last" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`} onClick={() => updateShotAsset(selectedShot.id, { refMode: "first-last" })}>首尾帧</button>
                      </div>
                      {currentAsset.refMode === "single" && (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            data-selected={currentAsset.singleImageVideoMode === "image2video-first"}
                            className={`rounded px-2 py-1 ${currentAsset.singleImageVideoMode === "image2video-first" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`}
                            onClick={() => updateShotAsset(selectedShot.id, { singleImageVideoMode: "image2video-first" })}
                          >
                            首帧图生
                          </button>
                          <button
                            type="button"
                            data-selected={currentAsset.singleImageVideoMode === "image2video-camera"}
                            className={`rounded px-2 py-1 ${currentAsset.singleImageVideoMode === "image2video-camera" ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`}
                            onClick={() => updateShotAsset(selectedShot.id, { singleImageVideoMode: "image2video-camera" })}
                          >
                            运镜图生
                          </button>
                        </div>
                      )}
                      <div className="flex gap-1">
                        {(["16:9", "9:16", "4:3", "3:4", "1:1"] as VideoAspectRatio[]).map((r) => (
                          <button key={r} type="button" data-selected={currentAsset.videoAspectRatio === r} className={`rounded px-2 py-1 ${currentAsset.videoAspectRatio === r ? "bg-[#1b4ea4]" : "bg-[#12264f]"}`} onClick={() => updateShotAsset(selectedShot.id, { videoAspectRatio: r })}>{r}</button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(currentAsset.videoModel === MINIMAX_VIDEO_MODEL
                          ? (["768p", "1080p"] as const)
                          : currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL
                            ? (["768p"] as const)
                          : (["720p", "1080p"] as const)
                        ).map((r) => (
                          <button
                            key={r}
                            type="button"
                            disabled={currentAsset.videoModel === SEEDANCE_MINI_VIDEO_MODEL && r === "1080p"}
                            data-selected={currentAsset.resolution === r}
                            className={`rounded px-2 py-1 ${
                              currentAsset.videoModel === SEEDANCE_MINI_VIDEO_MODEL && r === "1080p"
                                ? "cursor-not-allowed bg-[#0f1a33] text-[#5f729d]"
                                : currentAsset.resolution === r
                                  ? "bg-[#1b4ea4]"
                                  : "bg-[#12264f]"
                            }`}
                            onClick={() => updateShotAsset(selectedShot.id, { resolution: r })}
                          >
                            {r === "768p" ? "768P" : r === "720p" ? "720P" : "1080P"}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[#9fb4df]">时长</span>
                          <input
                            type="range"
                            min={currentAsset.videoModel === MINIMAX_VIDEO_MODEL ? 6 : currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL ? 4 : isSeedanceVideoModel(currentAsset.videoModel) ? 4 : 5}
                            max={currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL || isSeedanceVideoModel(currentAsset.videoModel) ? 15 : 10}
                            step={currentAsset.videoModel === MINIMAX_VIDEO_MODEL ? 4 : 1}
                            value={
                              currentAsset.videoModel === MINIMAX_VIDEO_MODEL
                                ? snapMiniMaxUiDurationSec(currentAsset.durationSec)
                                : currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL
                                  ? snapH3UiDurationSec(currentAsset.durationSec)
                                : isSeedanceVideoModel(currentAsset.videoModel)
                                  ? snapSeedanceUiDurationSec(currentAsset.durationSec)
                                  : snapJimengUiDurationSec(currentAsset.durationSec)
                            }
                            onChange={(e) => updateShotAsset(selectedShot.id, { durationSec: Number(e.target.value) })}
                            className="flex-1"
                          />
                          <span>
                            {currentAsset.videoModel === MINIMAX_VIDEO_MODEL
                              ? snapMiniMaxUiDurationSec(currentAsset.durationSec)
                              : currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL
                                ? snapH3UiDurationSec(currentAsset.durationSec)
                              : isSeedanceVideoModel(currentAsset.videoModel)
                                ? snapSeedanceUiDurationSec(currentAsset.durationSec)
                                : snapJimengUiDurationSec(currentAsset.durationSec)}
                            s
                          </span>
                        </div>
                        <p className="text-[10px] leading-relaxed text-[#6f86b6]">
                          {currentAsset.videoModel === MINIMAX_VIDEO_MODEL
                            ? "MiniMax（海螺）多为 6s / 10s，更短按 6s。"
                            : currentAsset.videoModel === MINIMAX_H3_VIDEO_MODEL
                              ? "H3 支持 4-15 秒；具体帧数和分辨率由你配置的 ComfyUI 工作流决定，网站会透传当前时长和比例。"
                            : currentAsset.videoModel === SEEDANCE_MINI_VIDEO_MODEL
                              ? "Seedance 2 mini 支持 4-15s，当前按官方限制锁到 720P。"
                              : currentAsset.videoModel === SEEDANCE_PRO_VIDEO_MODEL
                                ? "Seedance 2.0 支持 4-15s；先开放到 1080P，4K 等你买完再接。"
                                : "即梦 3.0 多为 5s / 10s，最短一般 5s（见火山文档）；服务端会按档位对齐。"}
                        </p>
                      </div>
                      {currentAsset.videoModel === JIMENG_VIDEO_MODEL && (
                        <label className="flex cursor-pointer items-start gap-2 rounded border border-[#2b416e] bg-[#070f24] p-2 text-[11px] leading-snug text-[#b8cce8]">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={currentAsset.compactVideoRiskPrompt === true}
                          onChange={(e) => updateShotAsset(selectedShot.id, { compactVideoRiskPrompt: e.target.checked })}
                        />
                        <span>
                          <span className="font-medium text-[#e6f0ff]">精简送审文案</span>
                          （推荐在出现「Text Risk Not Pass」时勾选）只向即梦发送短 prompt，不带全局风格/场景长描述/参考图
                          URL，图生视频仍以参考图为准。
                        </span>
                        </label>
                      )}
                      <div className="rounded border border-[#1a2744] bg-[#070f24] p-2">
                        <div className="mb-1 flex items-center justify-between text-[#9fb4df]">
                          <span>参考图</span>
                          <button type="button" className="rounded bg-[#12264f] px-2 py-1 text-[11px]" onClick={() => setPickingRefFromStoryboard(true)}>
                            从分镜素材选择
                          </button>
                        </div>
                        {currentAsset.refMode === "single" ? (
                          <div className="h-16 overflow-hidden rounded border border-[#1a2744]">
                            {currentAsset.singleRefUrl ? <img src={currentAsset.singleRefUrl} alt="" className="h-full w-full object-cover" onError={(e) => { e.currentTarget.src = svgPlaceholderDataUrl("单图参考", 240, 100); }} /> : <div className="flex h-full items-center justify-center text-[#6f86b6]">未选择单图</div>}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <div className="h-16 overflow-hidden rounded border border-[#1a2744]">
                                {getReferencePreviewFrame(currentAsset).url ? (
                                  <img
                                    src={getReferencePreviewFrame(currentAsset).url}
                                    alt=""
                                    className="h-full w-full object-cover"
                                    onError={(e) => {
                                      e.currentTarget.src = svgPlaceholderDataUrl(getReferencePreviewFrame(currentAsset).label, 240, 100);
                                    }}
                                  />
                                ) : (
                                  <div className="flex h-full items-center justify-center text-[#6f86b6]">未选择参考图</div>
                                )}
                              </div>
                              <div className="h-16 overflow-hidden rounded border border-[#1a2744]">
                                {currentAsset.endRefUrl || currentAsset.startRefUrl ? (
                                  <img
                                    src={currentAsset.endRefUrl || currentAsset.startRefUrl || ""}
                                    alt=""
                                    className="h-full w-full object-cover"
                                    onError={(e) => {
                                      e.currentTarget.src = svgPlaceholderDataUrl("尾帧参考", 240, 100);
                                    }}
                                  />
                                ) : (
                                  <div className="flex h-full items-center justify-center text-[#6f86b6]">尾帧未选择</div>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-[#93a6cc]">
                              <span>图2</span>
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={100}
                                value={referencePreviewProgress}
                                onChange={(e) => setReferencePreviewProgress(Number(e.target.value))}
                                className="flex-1"
                              />
                              <span>{getReferencePreviewFrame(currentAsset).label}</span>
                            </div>
                          </div>
                        )}
                        {isSeedanceVideoModel(currentAsset.videoModel) && selectedShot && currentAsset && (() => {
                          const bindings = buildSeedanceImageBindings(selectedShot, currentAsset, {
                            startImageUrl:
                              currentAsset.usePrevEndAsStart
                                ? resolveAdjacentSeedanceFrames(selectedShot, currentAsset).prevEndUrl
                                : currentAsset.refMode === "first-last"
                                  ? currentAsset.startRefUrl || ""
                                  : "",
                            endImageUrl:
                              currentAsset.useNextStartAsEnd
                                ? resolveAdjacentSeedanceFrames(selectedShot, currentAsset).nextStartUrl
                                : currentAsset.refMode === "first-last"
                                  ? currentAsset.endRefUrl || ""
                                  : "",
                            singleImageUrl: currentAsset.singleRefUrl || "",
                            mode:
                              currentAsset.refMode === "first-last" && currentAsset.startRefUrl && currentAsset.endRefUrl
                                ? "image2video-first-last"
                                : currentAsset.singleRefUrl
                                  ? currentAsset.singleImageVideoMode || "image2video-camera"
                                  : "text2video",
                          });
                          return (
                            <div className="mt-2 rounded border border-[#2b416e] bg-[#0a1228] p-2 text-[11px] leading-5 text-[#b8cce8]">
                              <div className="mb-1 font-medium text-[#c7d8fb]">Seedance 素材编号（写入提示词）</div>
                              {bindings.images.length ? (
                                <div className="space-y-1">
                                  {bindings.images.map((item) => (
                                    <div key={`${item.token}-${item.url}`} className="flex items-center gap-2">
                                      <img src={item.url} alt="" className="h-8 w-8 rounded object-cover" />
                                      <span>
                                        {item.token} = {item.label}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[#6f86b6]">当前还没有可编号的图片素材</div>
                              )}
                              {(currentAsset.referenceVideoUrl || "").trim() && <div className="mt-1">视频1 = 参考视频</div>}
                              {(currentAsset.referenceAudioUrl || "").trim() && <div>音频1 = 参考音频</div>}
                              <div className="mt-1 text-[10px] text-[#7f95c0]">
                                生成时会把提示词中的角色/场景名替换为对应「图片N」，并在 text 中声明首尾帧对应关系。
                              </div>
                            </div>
                          );
                        })()}
                        {isSeedanceVideoModel(currentAsset.videoModel) && selectedShot && (() => {
                          const shotIndex = shots.findIndex((s) => s.id === selectedShot.id);
                          if (shotIndex <= 0) return null;
                          const adj = resolveAdjacentSeedanceFrames(selectedShot, currentAsset);
                          return (
                            <div className="mt-2 space-y-2 rounded border border-[#2b416e] bg-[#0a1228] p-2">
                              <div className="text-[11px] font-medium text-[#c7d8fb]">相邻镜头首尾帧衔接（Seedance）</div>
                              <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-[#b8cce8]">
                                <input
                                  type="checkbox"
                                  className="mt-0.5"
                                  checked={currentAsset.usePrevEndAsStart === true}
                                  onChange={(e) => updateShotAsset(selectedShot.id, { usePrevEndAsStart: e.target.checked })}
                                />
                                <span>使用上一镜头尾帧作为首帧</span>
                              </label>
                              {currentAsset.usePrevEndAsStart && (
                                <div className="rounded border border-[#1a2744] bg-[#070f24] p-2">
                                  {adj.prevEndUrl ? (
                                    <img src={adj.prevEndUrl} alt="" className="h-20 w-full rounded object-cover" />
                                  ) : (
                                    <div className="text-[11px] text-amber-200">
                                      上一镜头还没有尾帧，请先生成镜头{shotIndex}的尾帧。
                                    </div>
                                  )}
                                </div>
                              )}
                              <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-[#b8cce8]">
                                <input
                                  type="checkbox"
                                  className="mt-0.5"
                                  checked={currentAsset.useNextStartAsEnd === true}
                                  onChange={(e) => updateShotAsset(selectedShot.id, { useNextStartAsEnd: e.target.checked })}
                                />
                                <span>使用下一镜头首帧作为尾帧</span>
                              </label>
                              {currentAsset.useNextStartAsEnd && (
                                <div className="rounded border border-[#1a2744] bg-[#070f24] p-2">
                                  {!adj.next ? (
                                    <div className="text-[11px] text-amber-200">当前已是最后一个镜头，没有下一镜头首帧。</div>
                                  ) : adj.nextStartUrl ? (
                                    <img src={adj.nextStartUrl} alt="" className="h-20 w-full rounded object-cover" />
                                  ) : (
                                    <div className="text-[11px] text-amber-200">
                                      下一镜头还没有首帧，请先生成镜头{shotIndex + 2}的首帧。
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                      {isSeedanceVideoModel(currentAsset.videoModel) && (
                        <>
                          <button
                            type="button"
                            className="flex w-full items-center justify-between rounded border border-[#2b416e] bg-[#0a1228] px-3 py-2 text-left text-sm text-[#c7d8fb]"
                            aria-expanded={showSeedanceReferences}
                            onClick={() => setShowSeedanceReferences((open) => !open)}
                          >
                            <span>参考视频、参考音频与生成音频</span>
                            <span aria-hidden="true" className="text-base">{showSeedanceReferences ? "▴" : "▾"}</span>
                          </button>
                          {showSeedanceReferences && (
                            <div className="space-y-2">
                          <div className="rounded border border-[#1a2744] bg-[#070f24] p-2">
                            <div className="mb-2 flex items-center justify-between gap-2 text-[#9fb4df]">
                              <span>参考视频（可选）</span>
                              <label className="cursor-pointer rounded bg-[#12264f] px-2 py-1 text-[11px]">
                                上传视频
                                <input
                                  type="file"
                                  accept="video/*"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const input = e.currentTarget;
                                    const f = input.files?.[0];
                                    if (!f) return;
                                    const url = await readFileAsCloudUrl(f, `seedance_ref_video_${selectedShot.id}`);
                                    updateShotAsset(selectedShot.id, { referenceVideoUrl: url });
                                    input.value = "";
                                  }}
                                />
                              </label>
                            </div>
                            <input
                              className="w-full rounded border border-[#1a2744] bg-[#091127] px-2 py-2 text-[12px]"
                              value={currentAsset.referenceVideoUrl || ""}
                              onChange={(e) => updateShotAsset(selectedShot.id, { referenceVideoUrl: e.target.value })}
                              placeholder="粘贴 Seedance 参考视频 URL"
                            />
                          </div>
                          <div className="rounded border border-[#1a2744] bg-[#070f24] p-2">
                            <div className="mb-2 flex items-center justify-between gap-2 text-[#9fb4df]">
                              <span>参考音频（可选）</span>
                              <label className="cursor-pointer rounded bg-[#12264f] px-2 py-1 text-[11px]">
                                上传音频
                                <input
                                  type="file"
                                  accept="audio/*"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const input = e.currentTarget;
                                    const f = input.files?.[0];
                                    if (!f) return;
                                    const url = await readFileAsCloudUrl(f, `seedance_ref_audio_${selectedShot.id}`);
                                    updateShotAsset(selectedShot.id, { referenceAudioUrl: url });
                                    input.value = "";
                                  }}
                                />
                              </label>
                            </div>
                            <input
                              className="w-full rounded border border-[#1a2744] bg-[#091127] px-2 py-2 text-[12px]"
                              value={currentAsset.referenceAudioUrl || ""}
                              onChange={(e) => updateShotAsset(selectedShot.id, { referenceAudioUrl: e.target.value })}
                              placeholder="粘贴 Seedance 参考音频 URL"
                            />
                            {selectedShot.audioUrl && !currentAsset.referenceAudioUrl && (
                              <button
                                type="button"
                                className="mt-2 rounded bg-[#12264f] px-2 py-1 text-[11px] text-[#c7d8fb]"
                                onClick={() => updateShotAsset(selectedShot.id, { referenceAudioUrl: selectedShot.audioUrl || "" })}
                              >
                                使用当前镜头音频
                              </button>
                            )}
                          </div>
                          <label className="flex cursor-pointer items-start gap-2 rounded border border-[#2b416e] bg-[#070f24] p-2 text-[11px] leading-snug text-[#b8cce8]">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={currentAsset.generateAudio === true}
                              onChange={(e) => updateShotAsset(selectedShot.id, { generateAudio: e.target.checked })}
                            />
                            <span>
                              <span className="font-medium text-[#e6f0ff]">生成音频</span>
                              向 Seedance 透传 <code className="text-[#9fb4df]">generate_audio=true</code>，有参考音频时会一并提交。
                            </span>
                          </label>
                            </div>
                          )}
                        </>
                      )}
                      <div>
                        <label className="mb-1 block text-[#9fb4df]">镜头描述</label>
                        <textarea className="h-[7.5rem] w-full rounded border border-[#1a2744] bg-[#070f24] p-2" value={currentAsset.videoPrompt} onChange={(e) => updateShotAsset(selectedShot.id, { videoPrompt: e.target.value })} placeholder="镜头描述（仅保留景别/运镜/角度/音效/台词之外的补充内容）" />
                      </div>
                      <div>
                        <label className="mb-1 block text-[#9fb4df]">动作描述</label>
                        <textarea className="h-24 w-full rounded border border-[#1a2744] bg-[#070f24] p-2" value={currentAsset.actionPrompt} onChange={(e) => updateShotAsset(selectedShot.id, { actionPrompt: e.target.value })} placeholder="动作描述" />
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="mb-1 block text-[#9fb4df]">景别</label>
                          <select className="w-full rounded border border-[#1a2744] bg-[#070f24] px-2 py-2" value={currentAsset.lens} onChange={(e) => updateShotAsset(selectedShot.id, { lens: e.target.value })}>
                            {LENS_OPTIONS.map((x) => (
                              <option key={x} value={x}>{x}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[#9fb4df]">运镜</label>
                          <select className="w-full rounded border border-[#1a2744] bg-[#070f24] px-2 py-2" value={currentAsset.movement} onChange={(e) => updateShotAsset(selectedShot.id, { movement: e.target.value })}>
                            {MOVEMENT_OPTIONS.map((x) => (
                              <option key={x} value={x}>{x}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[#9fb4df]">角度</label>
                          <select className="w-full rounded border border-[#1a2744] bg-[#070f24] px-2 py-2" value={currentAsset.angle} onChange={(e) => updateShotAsset(selectedShot.id, { angle: e.target.value })}>
                            {ANGLE_OPTIONS.map((x) => (
                              <option key={x} value={x}>{x}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 rounded border border-[#2b416e] bg-[#070f24] p-2 text-sm text-[#b8cce8]">
                        <input type="checkbox" checked={includeSoundDetails} onChange={(e) => setIncludeSoundDetails(e.target.checked)} />
                        <span>显示音效、背景音乐和台词</span>
                      </label>
                      {includeSoundDetails && (
                        <>
                          <div>
                            <label className="mb-1 block text-[#9fb4df]">音效</label>
                            <textarea className="h-12 w-full rounded border border-[#1a2744] bg-[#070f24] p-2" value={currentAsset.sfx} onChange={(e) => updateShotAsset(selectedShot.id, { sfx: e.target.value })} placeholder="音效" />
                          </div>
                          <div>
                            <label className="mb-1 block text-[#9fb4df]">背景音乐</label>
                            <textarea className="h-12 w-full rounded border border-[#1a2744] bg-[#070f24] p-2" value={currentAsset.bgm} onChange={(e) => updateShotAsset(selectedShot.id, { bgm: e.target.value })} placeholder="背景音乐" />
                          </div>
                          <div>
                            <label className="mb-1 block text-[#9fb4df]">台词</label>
                            <textarea className="h-12 w-full rounded border border-[#1a2744] bg-[#070f24] p-2" value={currentAsset.dialogue} onChange={(e) => updateShotAsset(selectedShot.id, { dialogue: e.target.value })} placeholder="台词" />
                          </div>
                        </>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" className="rounded-lg bg-white px-3 py-2 text-xs font-medium text-[#0b1d3d]" onClick={() => generateShotVideo(selectedShot)} disabled={generatingVideo}>{generatingVideo ? "生成中..." : "生成视频"}</button>
                        <button type="button" className="rounded-lg bg-[#2c6cff] px-3 py-2 text-xs" onClick={compose} disabled={composing}>{composing ? "合成中..." : "合成"}</button>
                        <button type="button" className="rounded-lg border border-[#39588f] px-3 py-2 text-xs" onClick={() => setStep("works")}>下一步</button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-stage-soft">请先在左侧选择一个镜头，再继续调整素材或生成视频。</div>
              )}
            </div>
          </div>
          </div>
        )}

        {step === "works" && (
          <div className="glass-card">
            <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="section-kicker">Final works</p>
                <h3 className="mt-2 text-2xl font-semibold text-white">查看作品成片</h3>
                <p className="mt-2 text-sm leading-7 text-stage-soft">
                  这里会汇总当前分集已经合成出来的作品，方便你复核、下载和清理版本。
                </p>
              </div>
              <button type="button" className="btn-secondary" onClick={() => refreshAll()}>刷新列表</button>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {works.map((w) => (
                <div key={w.id} className="glass-panel p-3">
                  <video src={w.videoUrl} controls className="h-44 w-full rounded-2xl object-cover" />
                  <div className="mt-2 font-medium">{w.title}</div>
                  <div className="mt-1 text-xs text-stage-soft">{w.clipCount} 个片段 · {w.durationSec}s</div>
                  <div className="mt-3 flex gap-2 text-xs">
                    <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => { const a = document.createElement("a"); a.href = w.videoUrl; a.download = `${w.title}.mp4`; a.click(); }}>下载作品</button>
                    <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={async () => { await db.works.delete(w.id); await refreshAll(); }}>删除版本</button>
                  </div>
                </div>
              ))}
            </div>
            {!works.length && <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">当前还没有作品，先去“制作”阶段生成视频并合成。</div>}
          </div>
        )}
        </main>
      </div>

      {characterDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-5xl p-0 text-white">
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Character design</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">角色设计台</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">
                    在这里统一角色姓名、年龄、性别、人物描述和形象素材，确保后续镜头生成始终沿用同一个角色设定。
                  </p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setCharacterDraft(null)}>
                  关闭
                </button>
              </div>
            </div>

            <div className="grid gap-6 px-6 py-6 lg:grid-cols-[1fr_340px]">
              <section className="glass-panel">
                <div className="relative aspect-square overflow-hidden rounded-[24px] border border-white/10 bg-black/20">
                  {characterDraft.imageUrl ? (
                    <img
                      src={characterDraft.imageUrl}
                      alt=""
                      className="h-full w-full object-contain"
                      onError={(e) => {
                        e.currentTarget.src = svgPlaceholderDataUrl(characterDraft.name || "角色", 768, 1024);
                      }}
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-stage-soft">还没有角色形象</div>
                  )}
                  {draftCharacterGenerating && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-base font-semibold text-white">
                      正在生成形象...
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-3">
                  <label className="btn-secondary cursor-pointer">
                    上传图片
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const input = e.currentTarget;
                        const f = input.files?.[0];
                        if (!f) return;
                        setCharacterDraft({
                          ...characterDraft,
                          imageUrl: await readFileAsCloudUrl(f, `character_draft_${characterDraft.id || "new"}`),
                        });
                        input.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={draftCharacterGenerating}
                    onClick={async () => {
                      setDraftCharacterGenerating(true);
                      const aiUrl = await generateAIImage("character", {
                        name: characterDraft.name,
                        description: characterDraft.description,
                        ageGroup: characterDraft.ageGroup,
                        gender: characterDraft.gender,
                        backstory: characterDraft.backstory,
                      });
                      if (aiUrl) setCharacterDraft({ ...characterDraft, imageUrl: aiUrl });
                      setDraftCharacterGenerating(false);
                    }}
                  >
                    {draftCharacterGenerating ? "正在生成..." : "AI 生成形象"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setCharacterLibraryMode("draft");
                      setCharacterLibraryOpen(true);
                    }}
                  >
                    从角色库引用
                  </button>
                </div>
              </section>

              <section className="glass-panel space-y-4">
                <div>
                  <label className="field-label">角色名称</label>
                  <input className="input" placeholder="请输入角色名称" value={characterDraft.name} onChange={(e) => setCharacterDraft({ ...characterDraft, name: e.target.value })} />
                </div>
                <div>
                  <label className="field-label">年龄阶段</label>
                  <select className="input" value={characterDraft.ageGroup} onChange={(e) => setCharacterDraft({ ...characterDraft, ageGroup: e.target.value })}>
                    {AGE_OPTIONS.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">性别</label>
                  <select className="input" value={characterDraft.gender} onChange={(e) => setCharacterDraft({ ...characterDraft, gender: e.target.value })}>
                    {GENDER_OPTIONS.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">人物描述</label>
                  <textarea className="input min-h-[140px]" placeholder="请输入人物外观、气质、身份或性格等信息。" value={characterDraft.description} onChange={(e) => setCharacterDraft({ ...characterDraft, description: e.target.value })} />
                </div>
                <div>
                  <label className="field-label">背景故事</label>
                  <textarea className="input min-h-[140px]" placeholder="请输入角色的经历、关系和背景设定。" value={characterDraft.backstory} onChange={(e) => setCharacterDraft({ ...characterDraft, backstory: e.target.value })} />
                </div>

                <div className="flex flex-wrap justify-end gap-3 pt-2">
                  {characterDraft.id && (
                    <button type="button" className="btn-ghost-danger" onClick={deleteCharacterDraft}>
                      删除角色
                    </button>
                  )}
                  <button type="button" className="btn-secondary" onClick={() => setCharacterDraft(null)}>
                    取消
                  </button>
                  <button type="button" className="btn-primary" onClick={saveCharacter}>
                    保存角色
                  </button>
                </div>
              </section>
            </div>
          </div>
        </div>
      )}

      {pickingCharacters && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-6xl p-0 text-white">
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Shot casting</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">选择出场角色</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">
                    这里会决定当前镜头关联哪些角色，后续关键帧和视频生成会优先参考这些人物素材。
                  </p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setPickingCharacters(false)}>
                  关闭
                </button>
              </div>
            </div>

            <div className="px-6 py-6">
              <div className="grid max-h-[60vh] gap-4 overflow-auto sm:grid-cols-2 lg:grid-cols-4">
                {characters.map((c) => {
                  const checked = characterPickDraft.includes(c.id);
                  return (
                    <div
                      key={c.id}
                      className={`glass-panel text-left ${checked ? "border-sky-400/45 bg-sky-500/10" : ""}`}
                    >
                      <div className="h-40 overflow-hidden rounded-2xl bg-white/5">
                        {c.images[0]?.url ? <img src={c.images[0].url} alt="" className="h-full w-full object-cover object-top" /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无形象</div>}
                      </div>
                      <div className="mt-3 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold text-white">{c.name}</div>
                          <div className="mt-1 line-clamp-2 text-xs text-stage-soft">{c.description || "暂未填写角色描述。"}</div>
                        </div>
                        <span className="glass-pill text-[11px]">{checked ? "已选中" : "未选中"}</span>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 text-xs">
                        <button
                          type="button"
                          className={checked ? "btn-primary px-3 py-2 text-xs" : "btn-secondary px-3 py-2 text-xs"}
                          onClick={() =>
                            setCharacterPickDraft((prev) =>
                              prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                            )
                          }
                        >
                          {checked ? "取消选择" : "选择角色"}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary px-3 py-2 text-xs"
                          disabled={generatingCharacterIds.includes(c.id)}
                          onClick={async () => {
                            setGeneratingCharacterIds((prev) => (prev.includes(c.id) ? prev : [...prev, c.id]));
                            const aiUrl = await generateAIImage("character", {
                              name: c.name,
                              description: c.description || "",
                              ageGroup: c.ageGroup,
                              gender: c.gender,
                              backstory: c.backstory,
                            });
                            if (aiUrl) await upsertCharacterAvatar(c, aiUrl);
                            setGeneratingCharacterIds((prev) => prev.filter((id) => id !== c.id));
                            await refreshAll();
                          }}
                        >
                          {generatingCharacterIds.includes(c.id) ? "生成中..." : "AI 生成"}
                        </button>
                        <label className="btn-secondary cursor-pointer px-3 py-2 text-xs">
                          替换图片
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const input = e.currentTarget;
                              const f = input.files?.[0];
                              if (!f) return;
                              const url = await readFileAsCloudUrl(f, `shot_character_${c.id}`);
                              await upsertCharacterAvatar(c, url);
                              await refreshAll();
                              input.value = "";
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-3 border-t border-white/8 px-6 py-5">
              <button type="button" className="btn-secondary" onClick={() => setPickingCharacters(false)}>
                取消
              </button>
              <button type="button" className="btn-primary" onClick={confirmCharacterPicker}>
                确认角色
              </button>
            </div>
          </div>
        </div>
      )}

      {pickingRefFromStoryboard && selectedShot && currentAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-4xl p-0 text-white">
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Reference picker</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">从分镜素材选择参考图</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">
                    选择关键帧、首帧或尾帧作为当前镜头的视频参考图，帮助画面延续同一构图和角色状态。
                  </p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setPickingRefFromStoryboard(false)}>
                  关闭
                </button>
              </div>
            </div>

            <div className="grid gap-4 px-6 py-6 sm:grid-cols-3">
              {[
                { key: "keyframeUrl", label: "关键帧" },
                { key: "startFrameUrl", label: "首帧" },
                { key: "endFrameUrl", label: "尾帧" },
              ].map((item) => {
                const url = currentAsset[item.key as keyof ShotAssetState] as string | undefined;
                return (
                  <div key={item.key} className="glass-panel">
                    <div className="h-32 overflow-hidden rounded-2xl border border-white/10 bg-black/20">
                      {url ? <img src={url} alt="" className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-sm text-stage-soft">还没有生成素材</div>}
                    </div>
                    <div className="mt-3 text-sm font-medium text-white">{item.label}</div>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <button
                        type="button"
                        className="btn-secondary px-3 py-2 text-xs"
                        disabled={!url}
                        onClick={() => {
                          if (!url) return;
                          if (currentAsset.refMode === "single") {
                            updateShotAsset(selectedShot.id, { singleRefUrl: url });
                          } else {
                            updateShotAsset(selectedShot.id, { startRefUrl: url });
                          }
                        }}
                      >
                        设为首图
                      </button>
                      <button
                        type="button"
                        className="btn-secondary px-3 py-2 text-xs"
                        disabled={!url}
                        onClick={() => {
                          if (!url) return;
                          updateShotAsset(selectedShot.id, { endRefUrl: url });
                        }}
                      >
                        设为尾图
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end border-t border-white/8 px-6 py-5">
              <button type="button" className="btn-primary" onClick={() => setPickingRefFromStoryboard(false)}>
                完成选择
              </button>
            </div>
          </div>
        </div>
      )}

      {characterLibraryOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-6xl p-0 text-white">
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Character library</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">从角色库添加</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">
                    直接复用已生成的角色形象与设定，减少重复制作，保持多集之间人物一致。
                  </p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setCharacterLibraryOpen(false)}>
                  关闭
                </button>
              </div>
            </div>

            <div className="px-6 py-6">
              <div className="grid max-h-[65vh] gap-4 overflow-auto sm:grid-cols-2 lg:grid-cols-4">
                {characterLibrary.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="glass-panel text-left hover:border-sky-400/30"
                    onClick={async () => {
                      if (characterLibraryMode === "add") {
                        await addCharacterFromLibrary(c);
                      } else {
                        setCharacterDraft((prev) => (prev ? { ...prev, imageUrl: c.images[0]?.url } : prev));
                      }
                      setCharacterLibraryOpen(false);
                    }}
                  >
                    <div className="aspect-square overflow-hidden rounded-2xl bg-white/5">
                      {c.images[0]?.url ? <img src={c.images[0].url} alt="" className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无形象</div>}
                    </div>
                    <div className="mt-3 text-sm font-semibold text-white">{c.name}</div>
                    <div className="mt-2 line-clamp-2 text-xs text-stage-soft">{c.description || c.backstory || "暂未填写角色描述。"}</div>
                  </button>
                ))}
                {!characterLibrary.length && <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">角色库还没有可复用的内容。</div>}
              </div>
            </div>
          </div>
        </div>
      )}

      {sceneLibraryOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-6xl p-0 text-white">
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Scene library</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">从场景库添加</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">
                    复用已有场景图和场景描述，让不同分集共享统一空间风格和视觉氛围。
                  </p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setSceneLibraryOpen(false)}>
                  关闭
                </button>
              </div>
            </div>

            <div className="px-6 py-6">
              <div className="grid max-h-[65vh] gap-4 overflow-auto sm:grid-cols-2 lg:grid-cols-4">
                {sceneLibrary.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="glass-panel text-left hover:border-sky-400/30"
                    onClick={async () => {
                      if (sceneLibraryMode === "add") {
                        await addSceneFromLibrary(s);
                      } else {
                        setSceneDraft((prev) => (prev ? { ...prev, imageUrl: s.imageUrl } : prev));
                      }
                      setSceneLibraryOpen(false);
                    }}
                  >
                    <div className="aspect-square overflow-hidden rounded-2xl bg-white/5">
                      {s.imageUrl ? <img src={s.imageUrl} alt="" className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无场景图</div>}
                    </div>
                    <div className="mt-3 text-sm font-semibold text-white">{s.name}</div>
                    <div className="mt-2 line-clamp-2 text-xs text-stage-soft">{s.description || "暂未填写场景描述。"}</div>
                  </button>
                ))}
                {!sceneLibrary.length && <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">场景库还没有可复用的内容。</div>}
              </div>
            </div>
          </div>
        </div>
      )}

      {materialPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4 backdrop-blur-sm" onClick={() => setMaterialPreview(null)}>
          <div className="glass-card w-full max-w-5xl p-0 text-white" onClick={(e) => e.stopPropagation()}>
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Material preview</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">分镜素材预览</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">{materialPreview.label}</p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setMaterialPreview(null)}>
                  关闭
                </button>
              </div>
            </div>
            <div className="px-6 py-6">
              <div className="overflow-hidden rounded-[24px] border border-white/10 bg-black/20">
                <img src={materialPreview.url} alt={materialPreview.label} className="max-h-[75vh] w-full object-contain" />
              </div>
            </div>
          </div>
        </div>
      )}

      {sceneDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-5xl p-0 text-white">
            <div className="hero-sheen rounded-t-[28px] px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="section-kicker">Scene design</p>
                  <h3 className="mt-2 text-2xl font-semibold text-white">场景设计台</h3>
                  <p className="mt-2 text-sm leading-7 text-stage-soft">
                    在这里统一场景名称、空间描述和场景图，方便后续镜头直接继承背景与氛围设定。
                  </p>
                </div>
                <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={() => setSceneDraft(null)}>
                  关闭
                </button>
              </div>
            </div>

            <div className="grid gap-6 px-6 py-6 lg:grid-cols-[1fr_340px]">
              <section className="glass-panel">
                <div className="relative aspect-square overflow-hidden rounded-[24px] border border-white/10 bg-black/20">
                  {sceneDraft.imageUrl ? (
                    <img
                      src={sceneDraft.imageUrl}
                      alt=""
                      className="h-full w-full object-contain"
                      onError={(e) => {
                        e.currentTarget.src = svgPlaceholderDataUrl(sceneDraft.name || "场景", 1280, 720);
                      }}
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-stage-soft">还没有场景图</div>
                  )}
                  {draftSceneGenerating && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-base font-semibold text-white">
                      正在生成场景...
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-3">
                  <label className="btn-secondary cursor-pointer">
                    上传场景图
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const input = e.currentTarget;
                        const f = input.files?.[0];
                        if (!f) return;
                        setSceneDraft({
                          ...sceneDraft,
                          imageUrl: await readFileAsCloudUrl(f, `scene_draft_${sceneDraft.id || "new"}`),
                        });
                        input.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={draftSceneGenerating}
                    onClick={async () => {
                      setDraftSceneGenerating(true);
                      const aiUrl = await generateAIImage("scene", { name: sceneDraft.name, description: sceneDraft.description });
                      if (aiUrl) setSceneDraft({ ...sceneDraft, imageUrl: aiUrl });
                      setDraftSceneGenerating(false);
                    }}
                  >
                    {draftSceneGenerating ? "正在生成..." : "AI 生成场景"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setSceneLibraryMode("draft");
                      setSceneLibraryOpen(true);
                    }}
                  >
                    从场景库引用
                  </button>
                </div>
              </section>

              <section className="glass-panel space-y-4">
                <div>
                  <label className="field-label">场景名称</label>
                  <input className="input" placeholder="请输入场景名称" value={sceneDraft.name} onChange={(e) => setSceneDraft({ ...sceneDraft, name: e.target.value })} />
                </div>
                <div>
                  <label className="field-label">场景描述</label>
                  <textarea className="input min-h-[340px]" placeholder="请输入场景位置、时间、空间氛围和视觉重点。" value={sceneDraft.description} onChange={(e) => setSceneDraft({ ...sceneDraft, description: e.target.value })} />
                </div>

                <div className="flex flex-wrap justify-end gap-3 pt-2">
                  {sceneDraft.id && (
                    <button type="button" className="btn-ghost-danger" onClick={deleteSceneDraft}>
                      删除场景
                    </button>
                  )}
                  <button type="button" className="btn-secondary" onClick={() => setSceneDraft(null)}>
                    取消
                  </button>
                  <button type="button" className="btn-primary" onClick={saveScene}>
                    保存场景
                  </button>
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
