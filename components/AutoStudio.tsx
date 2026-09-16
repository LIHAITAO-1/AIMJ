"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  AUTO_DIALOGUE_SUBTITLE_RULE,
  buildAutoStoryboardPrompt,
  compactStoryboardPrompt,
  extractScriptSceneAssetNames,
  parseAutoScriptScenes,
  splitAutoScriptScenes,
  type AutoDialogueSegment,
  type AutoSubshot,
} from "@/lib/auto-storyboard";
import type { AutoDLVideoResolution } from "@/lib/autodl-comfyui-types";
import {
  DEFAULT_AUTO_AUDIO_LANGUAGES,
  type AutoAudioVariant,
  type AutoVoiceAsset,
  normalizeAutoAudioLanguage,
  sourceDialogueHash,
} from "@/lib/auto-audio";
import {
  normalizeLanguageModel,
  type LanguageModelKey,
} from "@/lib/language-model-types";
import type {
  AssistantAttachment,
  AssistantCommand,
  AssistantMessage,
} from "@/lib/auto-assistant";

type Tab = "script" | "characters" | "scenes" | "props" | "storyboard" | "settings";
type ModelKey = "h3" | "autodl-h3" | "seedance-mini" | "seedance-pro";
type H3Quality = "standard" | "high";
type H3WorkflowProfile = "standard" | "director";
type AutoDLQuality = "480p" | "768p" | "1080p";
type ScriptFontSize = 12 | 14 | 16 | 18 | 20;
type ShotStatus =
  | "idle"
  | "queued"
  | "processing"
  | "ready"
  | "failed"
  | "stopped";

type ImageTaskAction = "character-sheet" | "character-text" | "scene" | "prop";
type CharacterBatchAction = "character-text" | "character-sheet" | null;
type CharacterType = "individual" | "group";
type ImageGenerationOptions = {
  silent?: boolean;
  onFailure?: (message: string) => void;
};

type PendingImageTask = {
  taskId: string;
  action: ImageTaskAction;
  startedAt: number;
};

type PendingAnalysisTask = {
  id: string;
  script: string;
  startedAt: number;
  visualMode: "live-action" | "anime";
  languageModel: LanguageModelKey;
  // 实体识别完成后立即展示角色和场景，分镜继续在后台生成。
  entitiesReady?: boolean;
};

type Character = {
  id: string;
  name: string;
  gender: string;
  age: string;
  role: string;
  description: string;
  backstory: string;
  image: string;
  characterType?: CharacterType;
  referenceImage?: string;
  style?: string;
  imageTask?: PendingImageTask;
  voiceAsset?: AutoVoiceAsset;
  voiceAssets?: Record<string, AutoVoiceAsset>;
};

type Scene = {
  id: string;
  name: string;
  time: string;
  description: string;
  image: string;
  style?: string;
  imageTask?: PendingImageTask;
};

type Prop = {
  id: string;
  name: string;
  description: string;
  image: string;
  style?: string;
  imageTask?: PendingImageTask;
};

const IMAGE_STYLE_PRESETS = [
  {
    value: "cinematic-realistic",
    label: "电影写实",
    prompt:
      "电影级写实风格，真实人物与真实材质，电影布光，细腻皮肤纹理，统一的视觉连续性",
  },
  {
    value: "pixel-art",
    label: "像素风",
    prompt: "精致像素艺术风格，清晰像素边缘，复古游戏色彩，统一像素比例",
  },
  {
    value: "miyazaki-anime",
    label: "宫崎骏动漫风",
    prompt: "温暖手绘动画风格，柔和自然光，细腻背景，富有想象力的日式动画质感",
  },
  {
    value: "ink-wash",
    label: "国风水墨",
    prompt: "中国水墨画风格，留白构图，墨色层次，东方审美，简洁而有意境",
  },
  {
    value: "3d-animation",
    label: "3D动画",
    prompt: "高质量3D动画风格，立体建模，柔和材质，清晰轮廓，统一角色比例",
  },
  {
    value: "comic-illustration",
    label: "漫画插画",
    prompt: "精致漫画插画风格，清晰线稿，丰富色彩，戏剧化构图，统一角色设定",
  },
] as const;

const DEFAULT_IMAGE_STYLE = IMAGE_STYLE_PRESETS[0].value;

function stylePromptFor(value?: string) {
  return (
    IMAGE_STYLE_PRESETS.find((item) => item.value === value)?.prompt ||
    IMAGE_STYLE_PRESETS[0].prompt
  );
}

function normalizeImageTask(value: unknown): PendingImageTask | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Partial<PendingImageTask>;
  if (
    typeof item.taskId !== "string" ||
    !item.taskId ||
    (item.action !== "character-sheet" &&
      item.action !== "character-text" &&
      item.action !== "scene" &&
      item.action !== "prop") ||
    typeof item.startedAt !== "number" ||
    !Number.isFinite(item.startedAt)
  ) {
    return undefined;
  }
  return {
    taskId: item.taskId,
    action: item.action,
    startedAt: item.startedAt,
  };
}

function normalizeAnalysisTask(value: unknown): PendingAnalysisTask | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Partial<PendingAnalysisTask>;
  if (
    typeof item.id !== "string" ||
    !/^[A-Za-z0-9-]{20,80}$/.test(item.id) ||
    typeof item.script !== "string" ||
    !item.script.trim() ||
    typeof item.startedAt !== "number" ||
    !Number.isFinite(item.startedAt)
  ) {
    return undefined;
  }
  return {
    id: item.id,
    script: item.script,
    startedAt: item.startedAt,
    visualMode: item.visualMode === "anime" ? "anime" : "live-action",
    languageModel: normalizeLanguageModel(item.languageModel),
    entitiesReady: item.entitiesReady === true,
  };
}

function isUsableCharacterReference(value?: string): boolean {
  const source = value?.trim() || "";
  if (!source) return false;
  try {
    const url = new URL(source, "http://auto.local");
    // /styles/ 下的图片是系统示例图，不能作为用户角色参考图生成四视图。
    return !url.pathname.startsWith("/styles/");
  } catch {
    return false;
  }
}

type Shot = {
  id: string;
  number: number;
  sceneNo: string;
  shotIndex?: number;
  shotCount?: number;
  time: string;
  // sceneId 保留为旧项目兼容的主场景；新逻辑始终读取有序 sceneIds。
  sceneId: string;
  sceneIds: string[];
  characterIds: string[];
  propIds: string[];
  duration: number;
  continuity: boolean;
  story: string;
  beatIds?: string[];
  camera: string;
  prompt?: string;
  subshots?: AutoSubshot[];
  dialogueSegments?: AutoDialogueSegment[];
  status: ShotStatus;
  videoUrl: string;
  // 保存原始视频、对白音频和最终合成视频，刷新后仍能继续使用。
  finalVideoUrl?: string;
  audioUrl?: string;
  audioTaskId?: string;
  audioStatus?: "processing" | "ready" | "failed";
  lipSyncStatus?: "processing" | "ready" | "skipped" | "failed";
  audioError?: string;
  audioVariants?: Record<string, AutoAudioVariant>;
  // 当前镜头完成后提取的尾帧，用于下一镜头承接。
  lastFrameUrl?: string;
  error: string;
  // 保存外部视频任务信息，等待超时或刷新页面后仍可继续查询结果。
  taskId?: string;
  provider?: ModelKey;
  taskStartedAt?: number;
};

type VideoQueueInfo = {
  position: number | null;
  ahead: number | null;
  total: number;
  isRunning: boolean;
};

type GeneratedStoryboardShot = {
  scriptSceneId?: string;
  sceneNo?: string;
  shotIndex?: number;
  shotCount?: number;
  sceneName?: string;
  time?: string;
  sourceText?: string;
  characterNames?: string[];
  durationSec?: number;
  prompt?: string;
  beatIds?: string[];
  subshots?: AutoSubshot[];
  dialogueSegments?: AutoDialogueSegment[];
  imagePrompt?: string;
  videoPrompt?: string;
  scriptLine?: string;
  cameraNote?: string;
  shotType?: string;
  angle?: string;
  movement?: string;
  lens?: string;
};

function generatedCameraDescription(shot: GeneratedStoryboardShot | undefined) {
  if (!shot) return "";
  const cameraNote =
    typeof shot.cameraNote === "string" ? shot.cameraNote.trim() : "";
  const details = [shot.shotType, shot.angle, shot.movement, shot.lens]
    .filter(
      (item): item is string =>
        typeof item === "string" && item.trim().length > 0,
    )
    .map((item) => item.trim());
  return Array.from(new Set([cameraNote, ...details]))
    .filter(Boolean)
    .join("，");
}

type StudioProject = {
  id: string;
  title: string;
  sourceScript: string;
  script: string;
  characters: Character[];
  scenes: Scene[];
  props: Prop[];
  shots: Shot[];
  analysisTask?: PendingAnalysisTask;
  model: ModelKey;
  languageModel: LanguageModelKey;
  ratio: string;
  autoDownload: boolean;
  inheritPreviousShot: boolean;
  audioProcessingEnabled: boolean;
  audioLanguage: string;
  visualMode: "live-action" | "anime";
  h3Quality: H3Quality;
  h3WorkflowProfile: H3WorkflowProfile;
  autoDLQuality: AutoDLQuality;
  scriptFontSize: ScriptFontSize;
  updatedAt: string;
};

// 集中维护 Auto 页面各项默认配置，避免新建项目和页面初始状态不一致。
const DEFAULT_H3_QUALITY: H3Quality = "high";
const DEFAULT_H3_WORKFLOW_PROFILE: H3WorkflowProfile = "standard";
const DEFAULT_AUTO_DL_QUALITY: AutoDLQuality = "768p";
const DEFAULT_SCRIPT_FONT_SIZE: ScriptFontSize = 14;

function persistProjectsLocally(projects: StudioProject[], activeProjectId: string) {
  try {
    window.localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(projects));
    window.localStorage.setItem(`${PROJECT_STORAGE_KEY}:active`, activeProjectId);
  } catch {
    // 自动保存仍会继续尝试，缓存空间不足时由页面统一提示。
  }
}

type LoadingImageProps = {
  src?: string;
  alt: string;
  onPersistentUrl?: (url: string) => void;
};

const persistedAutoImageUrls = new Map<string, Promise<string>>();

function persistLegacyAutoImageUrl(imageUrl: string): Promise<string> {
  const source = new URL(imageUrl, window.location.origin);
  if (source.pathname !== "/api/auto/images/file") return Promise.resolve(imageUrl);
  const cached = persistedAutoImageUrls.get(source.toString());
  if (cached) return cached;
  const request = fetch("/api/auto/images/persist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      taskId: source.searchParams.get("taskId") || "",
      filename: source.searchParams.get("filename") || "",
      subfolder: source.searchParams.get("subfolder") || "",
      type: source.searchParams.get("type") || "output",
    }),
  })
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok || typeof data.url !== "string") {
        throw new Error(data.error || "旧图片持久化失败");
      }
      return data.url;
    })
    .catch((error) => {
      persistedAutoImageUrls.delete(source.toString());
      throw error;
    });
  persistedAutoImageUrls.set(source.toString(), request);
  return request;
}

function LoadingImage({ src, alt, onPersistentUrl }: LoadingImageProps) {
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
            // 图片地址失效时使用统一占位图，不把系统示例图当作真实角色图。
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

type LoadingVideoProps = {
  src: string;
};

function LoadingVideo({ src }: LoadingVideoProps) {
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

const PROJECT_STORAGE_KEY = "aimj:auto-projects";
const WORKSPACE_STORAGE_KEY = "aimj:auto-workspace-key";
const AUTO_PROJECT_REQUEST_TIMEOUT = 6000;
// 仅用于兼容旧版前端残留代码；实际任务超时与恢复由服务端租约控制。
const ANALYSIS_TASK_TIMEOUT_MS = 45 * 60 * 1000;
// 视频任务每 3.5 秒查询一次，最长按任务创建时间等待 24 小时。
const VIDEO_POLL_INTERVAL_MS = 3_500;
const VIDEO_POLL_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const VIDEO_POLL_TIMEOUT = "VIDEO_POLL_TIMEOUT";
const VIDEO_LAST_FRAME_TIMEOUT_MS = 120_000;
const AUDIO_POLL_INTERVAL_MS = 10_000;
const AUDIO_POLL_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
// 图片任务同样由服务器异步执行，刷新后按任务创建时间恢复查询。
const IMAGE_POLL_INTERVAL_MS = 10_000;
const IMAGE_POLL_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const IMAGE_POLL_TIMEOUT = "IMAGE_POLL_TIMEOUT";

type VideoApiResponse = {
  ok?: boolean;
  error?: string;
  status?: string;
  taskId?: string;
  videoUrl?: string;
  queue?: VideoQueueInfo;
};

// 网关超时可能返回 HTML，先读取文本并给出可理解的接口错误，避免 JSON 解析报错掩盖真实原因。
async function parseVideoApiResponse(response: Response): Promise<VideoApiResponse> {
  const text = await response.text();
  try {
    const data = JSON.parse(text) as VideoApiResponse;
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // 由下面的统一错误信息说明非 JSON 响应状态。
  }
  const contentType = response.headers.get("content-type") || "未知响应类型";
  const detail = text
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  throw new Error([
    `视频接口返回异常：HTTP ${response.status}`,
    contentType,
    detail ? `服务端信息：${detail}` : "",
  ].filter(Boolean).join("，"));
}

// 统一处理空 Error.message，避免失败状态只有“生成失败”而没有任何可追踪信息。
function videoErrorMessage(error: unknown, fallback = "视频生成失败，服务端未返回具体原因"): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

// 新分析结果必须用剧情节拍 ID 精确匹配；只有旧数据没有节拍 ID 时才兼容镜号匹配。
function generatedMatchesShot(item: GeneratedStoryboardShot, shot: Shot): boolean {
  if (item.sceneNo !== shot.sceneNo) return false;
  const expected = shot.beatIds || [];
  if (expected.length) return Array.isArray(item.beatIds) && JSON.stringify(item.beatIds) === JSON.stringify(expected);
  return Number(item.shotIndex || 0) === Number(shot.shotIndex || 0);
}

// 仅对服务端生成失败重试，主动停止、过期轮询和参数错误必须保持原状态。
function isRetryableVideoError(error: unknown): boolean {
  const message = videoErrorMessage(error);
  if (message === "TASK_STOPPED" || message === "STALE_VIDEO_TASK" || message === VIDEO_POLL_TIMEOUT) return false;
  if (error instanceof Error && error.name === "AbortError") return false;
  return !/(参数|校验|缺少|无效|不支持|INVALID|VALIDATION|ABORTED|CANCELLED)/i.test(message);
}

function autoDLResolutionFor(ratio: string, quality: AutoDLQuality): AutoDLVideoResolution {
  const vertical = ratio === "9:16" || ratio === "3:4";
  if (quality === "480p") return vertical ? "480p竖" : "480p横";
  if (quality === "1080p") return vertical ? "1080p竖" : "1080p横";
  return vertical ? "768p竖" : "768p横";
}

function isGroupCharacter(character?: Pick<Character, "characterType"> | null): boolean {
  return character?.characterType === "group";
}

function safeIdList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
}

function isUsableVisualAsset(value?: string): boolean {
  const source = value?.trim() || "";
  if (!source) return false;
  try {
    const url = new URL(source, "http://auto.local");
    return !url.pathname.startsWith("/styles/");
  } catch {
    return false;
  }
}

function normalizeSceneIds(value: unknown, legacySceneId: unknown, fallbackId = ""): string[] {
  const sceneIds = safeIdList(value);
  if (sceneIds.length) return sceneIds;
  const legacy = typeof legacySceneId === "string" ? legacySceneId.trim() : "";
  return legacy ? [legacy] : fallbackId ? [fallbackId] : [];
}

function primarySceneId(shot: Pick<Shot, "sceneId" | "sceneIds">): string {
  return shot.sceneIds[0] || shot.sceneId;
}

function normalizeShotForRender(shot: Shot): Shot {
  // 兼容固定道具功能上线前保存的旧分镜，避免异常字段中断整张分镜表渲染。
  return {
    ...shot,
    sceneIds: normalizeSceneIds(shot.sceneIds, shot.sceneId),
    sceneId: primarySceneId({ ...shot, sceneIds: normalizeSceneIds(shot.sceneIds, shot.sceneId) }),
    characterIds: safeIdList(shot.characterIds),
    propIds: safeIdList(shot.propIds),
    error: shot.status === "failed"
      ? shot.error?.trim() || "视频任务失败，未返回具体原因"
      : shot.error || "",
  };
}
const AUTO_PUBLIC_WORKSPACE_KEY = (() => {
  const configured = process.env.NEXT_PUBLIC_AUTO_WORKSPACE_KEY?.trim() || "";
  return /^[A-Za-z0-9_-]{20,160}$/.test(configured)
    ? configured
    : "ws-40c6094c-18a3-4d67-b66e-22380723efbe";
})();

// 数据库连接异常时及时结束请求，避免阻塞本地项目的加载和保存。
async function fetchAutoProjects(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(
    () => controller.abort(),
    AUTO_PROJECT_REQUEST_TIMEOUT,
  );
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function getAutoWorkspaceKey(): string {
  const url = new URL(window.location.href);
  try {
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      AUTO_PUBLIC_WORKSPACE_KEY,
    );
  } catch {
    // 本地存储不可用时仍使用固定的公开工作区令牌。
  }
  if (url.searchParams.get("workspace") !== AUTO_PUBLIC_WORKSPACE_KEY) {
    url.searchParams.set("workspace", AUTO_PUBLIC_WORKSPACE_KEY);
    window.history.replaceState(null, "", url.toString());
  }
  return AUTO_PUBLIC_WORKSPACE_KEY;
}

const SAMPLE_SCRIPT = `# 第一季分镜剧本（第1-20集）

## 第1集（全班倒数）
### 1-1 日/内 教室
出场人物：沈默、顾承泽、林知夏、班主任、同学
【特写】讲台里，一张被揉皱的全国竞赛报名表。顾承泽把报名表夹出来，举到沈默面前。
顾承泽（笑）：全国竞赛的报名表，怎么会在垃圾桶里？
沈默（平静）：资格不是你说了算。

### 1-2 日/外 校园走廊
出场人物：沈默、林知夏、周野
林知夏把笔记递给沈默：你真的要放弃？
沈默低头：我只是还没找到赢的方法。

### 1-3 日/内 沈家厨房
出场人物：沈默、沈母
沈默把成绩单压在桌角，打开饭盒，里面只有半碗白粥。
沈母（端来咸菜）：今天先吃这个，明天妈发工资就买肉。
沈默看着她手上的创可贴：你的手怎么了？
沈母缩回手：洗碗碰了一下，不碍事。

### 1-4 夜/内 沈默房间
出场人物：沈默、沈母
台灯下，沈默把错题按题型分成三摞。手机屏幕亮起，群里有人发来顾承泽的比赛训练照。
沈默按灭屏幕，重新拿起笔：我会参加。`;

const characterSeed: Character[] = [
  {
    id: "shen-mo",
    name: "沈默",
    gender: "男",
    age: "17岁",
    role: "主角 / 高中生",
    description: "黑色短发，清瘦挺拔，校服穿得整洁，眼神安静而专注。",
    backstory: "成绩长期垫底，却拥有异常清晰的记忆力，习惯把情绪藏在行动里。",
    image: "/styles/real/01.jpg",
  },
  {
    id: "shen-mu",
    name: "沈母",
    gender: "女",
    age: "43岁",
    role: "母亲 / 下岗工人",
    description: "短发，面容疲惫但温和，旧针织衫，手指上贴着创可贴。",
    backstory: "独自抚养沈默，嘴上总说不碍事，心里把儿子的每一步都看得很重。",
    image: "/styles/real/02.jpg",
  },
  {
    id: "lin-zhi-xia",
    name: "林知夏",
    gender: "女",
    age: "17岁",
    role: "同桌 / 朋友",
    description: "利落的黑色长发，校服外搭浅色针织衫，目光明亮直接。",
    backstory: "班级里最早发现沈默能力的人，愿意给他一张重新开始的草稿纸。",
    image: "/styles/anime/03.jpg",
  },
  {
    id: "gu-cheng-ze",
    name: "顾承泽",
    gender: "男",
    age: "18岁",
    role: "对手 / 年级第一",
    description: "短发，身形挺拔，制服剪裁利落，笑容克制又带着优越感。",
    backstory: "习惯站在第一名的位置，不相信有人可以突然改变排名。",
    image: "/styles/urban/01.jpg",
  },
  {
    id: "zhou-ye",
    name: "周野",
    gender: "男",
    age: "17岁",
    role: "朋友 / 篮球队员",
    description: "高个子，短寸头，运动外套，动作幅度大，气氛活跃。",
    backstory: "看起来粗线条，关键时刻总是最先站到朋友身边。",
    image: "/styles/3d/04.jpg",
  },
];

const sceneSeed: Scene[] = [
  {
    id: "classroom",
    name: "教室",
    time: "日 / 内",
    description:
      "旧教学楼的普通教室，黑板与课桌形成整齐纵深，午后的硬光从窗侧切入，空气里有粉笔灰。",
    image: "/styles/urban/02.jpg",
  },
  {
    id: "corridor",
    name: "校园走廊",
    time: "日 / 外",
    description:
      "教学楼连接走廊，白色栏杆、公告栏和远处操场构成连续背景，风把纸张边角轻轻掀起。",
    image: "/styles/urban/03.jpg",
  },
  {
    id: "kitchen",
    name: "沈家厨房",
    time: "日 / 内",
    description:
      "狭小的旧厨房，暖白灯照在木桌和搪瓷饭盒上，墙面有生活留下的细小痕迹，安静而真实。",
    image: "/styles/illustration/02.jpg",
  },
  {
    id: "bedroom",
    name: "沈默房间",
    time: "夜 / 内",
    description:
      "窄小的学生房间，书桌、错题本与单盏台灯形成明确的光影焦点，窗外是深蓝色夜色。",
    image: "/styles/real/01.jpg",
  },
];

function scriptShotsFromText(
  script: string,
  sourceCharacters: Character[],
  sourceScenes: Scene[],
  visualMode: "live-action" | "anime" = "live-action",
  sourceProps: Prop[] = [],
): Shot[] {
  const parsedScenes = splitAutoScriptScenes(
    parseAutoScriptScenes(
      script,
      sourceScenes.map((scene) => scene.name),
      sourceCharacters.map((character) => character.name),
    ),
    15,
  );
  return parsedScenes.map((scene, index) => {
    const resolvedSceneIds = Array.from(new Set(scene.sceneNames
      .map((sceneName) => sourceScenes.find((item) => sceneNamesReferToSameAsset(item.name, sceneName))?.id)
      .filter((id): id is string => Boolean(id))));
    // 没有匹配到地点时保留空引用并在界面中暴露问题，绝不能按数组下标绑定到错误场景。
    const sceneIds = resolvedSceneIds;
    const generatedPrompt = buildAutoStoryboardPrompt(scene, scene.estimatedDurationSec, visualMode);
    const characterIds = sourceCharacters
      .filter((character) => scene.characterNames.includes(character.name))
      .map((character) => character.id);
    // 按当前场次正文绑定固定道具，后续可在分镜表中手动补充或删除。
    const propIds = sourceProps
      .filter((prop) => scene.sourceText.includes(prop.name))
      .map((prop) => prop.id);
    return {
      id: `shot-${Date.now()}-${index + 1}`,
      number: index + 1,
      sceneNo: scene.sceneNo,
      shotIndex: scene.shotIndex,
      shotCount: scene.shotCount,
      time: scene.time,
      sceneId: sceneIds[0] || "",
      sceneIds,
      characterIds,
      propIds,
      duration: scene.estimatedDurationSec,
      continuity: index > 0 && parsedScenes[index - 1]?.sceneNo === scene.sceneNo,
      story: scene.sourceText,
      beatIds: scene.beats.map((beat) => beat.beatId),
      camera: "",
      prompt: generatedPrompt.prompt,
      subshots: generatedPrompt.subshots,
      dialogueSegments: scene.dialogueSegments,
      status: "idle" as ShotStatus,
      videoUrl: "",
      error: "",
    };
  });
}

function makeSeedShots(): Shot[] {
  return scriptShotsFromText(SAMPLE_SCRIPT, characterSeed, sceneSeed);
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("图片读取失败"));
    reader.readAsDataURL(file);
  });
}

function compressImageToDataUrl(file: Blob): Promise<string> {
  if (!file.type.startsWith("image/")) return fileToDataUrl(file);

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        // 将上传图片压缩后再写入本地缓存，避免多张原图超过浏览器容量限制。
        const maxSize = 1024;
        const scale = Math.min(
          1,
          maxSize / Math.max(image.naturalWidth, image.naturalHeight),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("图片处理失败");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      } catch (imageError) {
        reject(
          imageError instanceof Error ? imageError : new Error("图片处理失败"),
        );
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("图片读取失败"));
    };
    image.src = objectUrl;
  });
}

async function persistAutoDataUrl(dataUrl: string, filename: string): Promise<string> {
  try {
    const response = await fetch("/api/storage/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl, filename }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && typeof data.url === "string" && data.url) return data.url;
  } catch {
    // 云存储暂不可用时返回 data URL，保证本次任务仍能继续传给 H3。
  }
  return dataUrl;
}

async function captureVideoLastFrame(videoUrl: string, filename: string): Promise<string> {
  const source = videoUrl.trim();
  if (!source) throw new Error("缺少可提取尾帧的视频地址");
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = source;
  // 元数据、定位尾帧和导出上传共享同一个总截止时间，避免分阶段超时叠加。
  const deadline = Date.now() + VIDEO_LAST_FRAME_TIMEOUT_MS;
  const waitFor = async (event: "metadata" | "seeked"): Promise<void> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(event === "metadata" ? "读取视频尾帧元数据超时" : "定位视频尾帧超时");
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error(event === "metadata" ? "读取视频尾帧元数据超时" : "定位视频尾帧超时")),
        remaining,
      );
      const cleanup = () => window.clearTimeout(timer);
      if (event === "metadata") {
        video.onloadedmetadata = () => { cleanup(); resolve(); };
      } else {
        video.onseeked = () => { cleanup(); resolve(); };
      }
      video.onerror = () => { cleanup(); reject(new Error(event === "metadata" ? "读取视频尾帧失败，视频地址可能不允许跨域读取" : "定位视频尾帧失败")); };
    });
  };
  try {
    const metadataPromise = waitFor("metadata");
    video.load();
    await metadataPromise;
    const target = Math.max(0, Number.isFinite(video.duration) ? video.duration - 0.08 : 0);
    const seekPromise = waitFor("seeked");
    video.currentTime = target;
    await seekPromise;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 768;
    canvas.height = video.videoHeight || 432;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("视频尾帧画布初始化失败");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("导出视频尾帧超时");
    return await Promise.race([
      persistAutoDataUrl(dataUrl, filename),
      new Promise<string>((_, reject) => window.setTimeout(() => reject(new Error("导出视频尾帧超时")), remaining)),
    ]);
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

async function resolveReferenceImage(image: string) {
  const source = image.trim();
  if (!source || source.startsWith("data:")) return source;
  const absoluteUrl = /^https?:\/\//i.test(source)
    ? source
    : new URL(source, window.location.origin).toString();
  // 将本站图片转成 data URL，既能兼容 H3 服务端上传，也能避免把 localhost 地址交给外部模型。
  if (absoluteUrl.startsWith(window.location.origin)) {
    try {
      const response = await fetch(absoluteUrl);
      if (response.ok) return fileToDataUrl(await response.blob());
    } catch {
      // 读取失败时保留原 URL，让后端返回明确的模型错误。
    }
  }
  return absoluteUrl;
}

// AutoDL 只接收外部 URL；本站或 data URL 参考图先转存为公开地址。
async function resolveAutoDLReferenceImage(image: string) {
  const resolved = await resolveReferenceImage(image);
  if (!resolved.startsWith("data:")) return resolved;
  const response = await fetch("/api/storage/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dataUrl: resolved,
      filename: `autodl-reference-${Date.now()}.png`,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.url !== "string") {
    throw new Error(data.error || "AutoDL 参考图上传失败，请先配置云端存储");
  }
  return data.url;
}

function safeFilenamePart(value: string, fallback: string) {
  const cleaned = value
    .trim()
    .replace(/[\\/?:*|"<>]/g, "_")
    .replace(/[. ]+$/g, "");
  return cleaned || fallback;
}

function videoTaskKey(projectId: string, shotId: string) {
  return `${projectId}:${shotId}`;
}

function triggerDownload(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.target = "_blank";
  link.rel = "noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function downloadUrl(url: string, filename: string) {
  const withShotLabel =
    filename.match(/^(.*)-(\d+)\.mp4$/i) && !filename.includes("第")
      ? filename.replace(/-(\d+)\.mp4$/i, "-第$1镜.mp4")
      : filename;
  const normalizedFilename = `${safeFilenamePart(withShotLabel.replace(/\.mp4$/i, ""), "视频")}.mp4`;
  try {
    // 先转成 Blob，避免浏览器采用视频服务返回的原始文件名。
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) throw new Error("视频下载失败");
    const blobUrl = URL.createObjectURL(await response.blob());
    triggerDownload(blobUrl, normalizedFilename);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } catch {
    // 外部视频地址可能不允许跨域读取，此时保留直接下载兜底。
    triggerDownload(url, normalizedFilename);
  }
}

async function downloadImageUrl(url: string, filename: string) {
  let sourceUrl = url;
  try {
    // 旧版任务代理地址可能已经失效，先尝试迁移到持久化图片地址。
    const parsed = new URL(url, window.location.origin);
    if (parsed.pathname === "/api/auto/images/file") {
      sourceUrl = await persistLegacyAutoImageUrl(url);
    }
  } catch {
    sourceUrl = url;
  }
  const normalizedFilename = `${safeFilenamePart(filename, "图片")}.jpg`;
  try {
    const response = await fetch(sourceUrl, { credentials: "same-origin" });
    if (!response.ok) throw new Error("图片下载失败");
    const contentType = response.headers.get("content-type") || "image/jpeg";
    const extension = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
    const blobUrl = URL.createObjectURL(await response.blob());
    triggerDownload(blobUrl, normalizedFilename.replace(/\.jpg$/i, `.${extension}`));
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } catch {
    // 跨域图片无法读取时仍保留浏览器直接打开下载的兜底路径。
    triggerDownload(sourceUrl, normalizedFilename);
  }
}

function fallbackEntities(script: string) {
  const names = [
    "沈默",
    "沈母",
    "林知夏",
    "顾承泽",
    "周野",
    "班主任",
    "同学",
  ].filter((name) => script.includes(name));
  const scenes = sceneSeed.filter((scene) => script.includes(scene.name));
  const props = ["手机", "汽车", "车", "钥匙", "笔记本", "报名表", "书包", "雨伞", "电脑", "文件", "照片", "奖杯"]
    .filter((name) => script.includes(name))
    .map((name, index) => ({
      id: `prop-fallback-${index}-${name}`,
      name,
      description: `${name} 作为固定道具，保持材质、颜色、尺寸和状态前后一致。`,
      image: "/styles/illustration/02.jpg",
      style: DEFAULT_IMAGE_STYLE,
    }));
  return {
    characters: names.map(
      (name) =>
        characterSeed.find((item) => item.name === name) || {
          id: `character-${name}`,
          name,
          gender: "未知",
          age: "未知",
          role: "剧本角色",
          description: "请补充角色外观、服装与气质设定。",
          backstory: "根据剧本自动提取的角色。",
          image: "/styles/illustration/01.jpg",
        },
    ),
    scenes: scenes.length ? scenes : sceneSeed.slice(0, 3),
    props,
  };
}

function fallbackShots(
  script: string,
  sourceCharacters: Character[],
  sourceScenes: Scene[],
  visualMode: "live-action" | "anime" = "live-action",
): Shot[] {
  return scriptShotsFromText(script, sourceCharacters, sourceScenes, visualMode);
}

// 根据当前项目列表生成不重复的新剧本名称，避免多个草稿看起来像同一个项目。
function nextProjectTitle(projects: StudioProject[]): string {
  const baseTitle = "新剧本";
  const titles = new Set(projects.map((project) => project.title.trim()));
  if (!titles.has(baseTitle)) return baseTitle;

  let suffix = 2;
  while (titles.has(`${baseTitle}${suffix}`)) suffix += 1;
  return `${baseTitle}${suffix}`;
}

function makeEmptyProject(
  id = `project-${Date.now()}`,
  projectTitle = "新剧本",
): StudioProject {
  return {
    id,
    title: projectTitle,
    sourceScript: "",
    script: "",
    characters: [],
    scenes: [],
    props: [],
    shots: [],
    model: "h3",
    languageModel: "deepseek-v4-flash",
    ratio: "9:16",
    autoDownload: true,
    inheritPreviousShot: false,
    audioProcessingEnabled: false,
    audioLanguage: "zh-CN",
    visualMode: "live-action",
    h3Quality: DEFAULT_H3_QUALITY,
    h3WorkflowProfile: DEFAULT_H3_WORKFLOW_PROFILE,
    autoDLQuality: DEFAULT_AUTO_DL_QUALITY,
    scriptFontSize: DEFAULT_SCRIPT_FONT_SIZE,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeVoiceAssets(value: unknown): Record<string, AutoVoiceAsset> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, AutoVoiceAsset> = {};
  for (const [language, raw] of Object.entries(value)) {
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(language)) continue;
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<AutoVoiceAsset>;
    result[language] = {
      provider: typeof item.provider === "string" ? item.provider : undefined,
      voiceId: typeof item.voiceId === "string" ? item.voiceId : undefined,
      referenceAudioUrl: typeof item.referenceAudioUrl === "string" ? item.referenceAudioUrl : undefined,
      status: item.status === "processing" || item.status === "ready" || item.status === "failed" ? item.status : undefined,
      taskId: typeof item.taskId === "string" ? item.taskId : undefined,
      error: typeof item.error === "string" ? item.error : undefined,
    };
  }
  return result;
}

function normalizeAudioVariants(item: Partial<Shot>): Record<string, AutoAudioVariant> {
  const result: Record<string, AutoAudioVariant> = {};
  if (item.audioVariants && typeof item.audioVariants === "object") {
    for (const [language, raw] of Object.entries(item.audioVariants)) {
      if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(language)) continue;
      if (!raw || typeof raw !== "object") continue;
      const variant = raw as Partial<AutoAudioVariant>;
      const translatedSegments = Array.isArray(variant.translatedSegments)
        ? variant.translatedSegments.filter((segment) =>
            Boolean(segment && typeof segment.characterName === "string" && typeof segment.text === "string"),
          ).map((segment) => ({
            characterName: segment.characterName,
            text: segment.text,
            startSec: Number(segment.startSec) || 0,
            endSec: Number(segment.endSec) || 0,
          }))
        : undefined;
      result[language] = {
        language,
        translatedSegments,
        audioUrl: typeof variant.audioUrl === "string" ? variant.audioUrl : undefined,
        audioTaskId: typeof variant.audioTaskId === "string" ? variant.audioTaskId : undefined,
        audioStatus: variant.audioStatus === "processing" || variant.audioStatus === "ready" || variant.audioStatus === "failed" ? variant.audioStatus : undefined,
        finalVideoUrl: typeof variant.finalVideoUrl === "string" ? variant.finalVideoUrl : undefined,
        sourceVideoUrl: typeof variant.sourceVideoUrl === "string" ? variant.sourceVideoUrl : undefined,
        lipSyncStatus: variant.lipSyncStatus === "processing" || variant.lipSyncStatus === "ready" || variant.lipSyncStatus === "skipped" || variant.lipSyncStatus === "failed" ? variant.lipSyncStatus : undefined,
        audioError: typeof variant.audioError === "string" ? variant.audioError : undefined,
        sourceDialogueHash: typeof variant.sourceDialogueHash === "string" ? variant.sourceDialogueHash : undefined,
      };
    }
  }
  if (!result["zh-CN"] && (item.audioUrl || item.finalVideoUrl || item.audioTaskId)) {
    result["zh-CN"] = {
      language: "zh-CN",
      translatedSegments: item.dialogueSegments,
      audioUrl: typeof item.audioUrl === "string" ? item.audioUrl : undefined,
      audioTaskId: typeof item.audioTaskId === "string" ? item.audioTaskId : undefined,
      audioStatus: item.audioStatus,
      finalVideoUrl: typeof item.finalVideoUrl === "string" ? item.finalVideoUrl : undefined,
      sourceVideoUrl: typeof item.videoUrl === "string" ? item.videoUrl : undefined,
      lipSyncStatus: item.lipSyncStatus,
      audioError: typeof item.audioError === "string" ? item.audioError : undefined,
    };
  }
  return result;
}

function audioVariantFor(shot: Shot, language: string): AutoAudioVariant | undefined {
  return shot.audioVariants?.[language]
    || (language === "zh-CN" && (shot.audioUrl || shot.finalVideoUrl)
      ? {
          language,
          audioUrl: shot.audioUrl,
          finalVideoUrl: shot.finalVideoUrl,
          audioStatus: shot.audioStatus,
          lipSyncStatus: shot.lipSyncStatus,
          audioError: shot.audioError,
          audioTaskId: shot.audioTaskId,
          sourceVideoUrl: shot.videoUrl,
        }
      : undefined);
}

function audioVideoUrlFor(shot: Shot, language: string): string {
  const variant = audioVariantFor(shot, language);
  return variant?.finalVideoUrl || (language === "zh-CN" ? shot.finalVideoUrl : "") || shot.videoUrl;
}

function normalizedSceneKey(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function sceneNamesReferToSameAsset(assetName: string, scriptName: string): boolean {
  const assetKey = normalizedSceneKey(assetName);
  const scriptKey = normalizedSceneKey(scriptName);
  if (!assetKey || !scriptKey) return false;
  if (assetKey === scriptKey) return true;
  // 仅接受足够具体的单向包含关系，例如“赵辰的香港公寓”对应“香港公寓”。
  return (assetKey.length >= 3 && assetKey.includes(scriptKey))
    || (scriptKey.length >= 3 && scriptKey.includes(assetKey));
}

function mergeScenesWithScriptAssets(script: string, detectedScenes: Scene[]): Scene[] {
  const scriptSceneNames = extractScriptSceneAssetNames(script);
  if (!scriptSceneNames.length) return detectedScenes;

  const usedDetectedIndexes = new Set<number>();
  const canonicalScenes = scriptSceneNames.map((name) => {
    const detectedIndex = detectedScenes.findIndex((scene, index) =>
      !usedDetectedIndexes.has(index) && sceneNamesReferToSameAsset(scene.name, name));
    const detected = detectedIndex >= 0 ? detectedScenes[detectedIndex] : undefined;
    if (detectedIndex >= 0) usedDetectedIndexes.add(detectedIndex);
    const key = normalizedSceneKey(name);
    return {
      id: detected?.id || `scene-script-${encodeURIComponent(key).replace(/%/g, "")}`,
      name,
      time: detected?.time || "日 / 内",
      description: detected?.description || `剧本场次地点“${name}”的稳定环境资产，请补充空间结构、材质和光线。`,
      image: detected?.image || "/styles/illustration/02.jpg",
      style: detected?.style || DEFAULT_IMAGE_STYLE,
      imageTask: detected?.imageTask,
    };
  });
  // 仍保留模型从正文中额外识别到的地点，但场次标题资产始终排在前面并使用原始名称。
  return [...canonicalScenes, ...detectedScenes.filter((_, index) => !usedDetectedIndexes.has(index))];
}

// 历史项目曾按包含关系合并地点。加载时按剧本场次拆回精确地点，并保留镜头的媒体与状态字段。
function repairHistoricalSceneAssignments(
  script: string,
  scenes: Scene[],
  shots: Shot[],
): { scenes: Scene[]; shots: Shot[] } {
  if (!script.trim()) return { scenes, shots };
  const parsedScenes = parseAutoScriptScenes(script);
  const names = Array.from(new Set(parsedScenes.flatMap((scene) => scene.sceneNames)
    .map((name) => name.trim())
    .filter((name) => name && name !== "未命名场景")));
  if (!names.length) return { scenes, shots };

  const nextScenes = [...scenes];
  const idsByName = new Map(nextScenes.map((scene) => [normalizedSceneKey(scene.name), scene.id]));
  for (const name of names) {
    const key = normalizedSceneKey(name);
    if (idsByName.has(key)) continue;
    // 只在历史修复时从复合场景复制资源；正常分析流程始终走精确名称匹配。
    const composite = nextScenes.find((scene) => {
      const sourceKey = normalizedSceneKey(scene.name);
      return sourceKey !== key && sourceKey.includes(key);
    });
    const id = `scene-script-${encodeURIComponent(key).replace(/%/g, "")}`;
    nextScenes.push({
      ...(composite || {}),
      id,
      name,
      time: composite?.time || "日 / 内",
      description: composite?.description || "请补充场景、光线与材质设定。",
      image: composite?.image || "/styles/illustration/02.jpg",
      style: composite?.style || DEFAULT_IMAGE_STYLE,
      imageTask: composite?.imageTask,
    });
    idsByName.set(key, id);
  }

  const targetIdsBySceneNo = new Map<string, string[]>();
  for (const parsed of parsedScenes) {
    const ids = Array.from(new Set(parsed.sceneNames
      .map((name) => idsByName.get(normalizedSceneKey(name)))
      .filter((id): id is string => Boolean(id))));
    if (ids.length) targetIdsBySceneNo.set(parsed.sceneNo, ids);
  }
  const nextShots = shots.map((shot) => {
    const sceneIds = targetIdsBySceneNo.get(shot.sceneNo);
    return sceneIds?.length ? { ...shot, sceneIds, sceneId: sceneIds[0] } : shot;
  });
  const referenced = new Set(nextShots.flatMap((shot) => shot.sceneIds));
  const expectedKeys = new Set(names.map(normalizedSceneKey));
  return {
    scenes: nextScenes.filter((scene) => {
      const key = normalizedSceneKey(scene.name);
      // 删除已不再引用的复合场景，避免再次被人工选择并重新合并。
      return expectedKeys.has(key) || referenced.has(scene.id)
        || !names.some((name) => key !== normalizedSceneKey(name) && key.includes(normalizedSceneKey(name)));
    }),
    shots: nextShots,
  };
}

function normalizeProject(value: unknown, index: number): StudioProject | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Partial<StudioProject>;
  const fallback = makeEmptyProject(
    typeof source.id === "string"
      ? source.id
      : `project-${Date.now()}-${index}`,
  );
  const characters = Array.isArray(source.characters)
    ? source.characters.filter(Boolean).map((value) => {
        const item = value as Partial<Character>;
        return {
          ...item,
          style:
            typeof item.style === "string" ? item.style : DEFAULT_IMAGE_STYLE,
          characterType: item.characterType === "group" ? "group" : "individual",
          referenceImage:
            typeof item.referenceImage === "string"
              ? item.referenceImage
              : undefined,
          imageTask: normalizeImageTask(item.imageTask),
          voiceAsset: item.voiceAsset && typeof item.voiceAsset === "object"
            ? item.voiceAsset
            : undefined,
          voiceAssets: normalizeVoiceAssets(item.voiceAssets),
        } as Character;
      })
    : [];
  const scenes = Array.isArray(source.scenes)
    ? source.scenes.filter(Boolean).map((value) => {
        const item = value as Partial<Scene>;
        return {
          ...item,
          style:
            typeof item.style === "string" ? item.style : DEFAULT_IMAGE_STYLE,
          imageTask: normalizeImageTask(item.imageTask),
        } as Scene;
      })
    : [];
  const props = Array.isArray(source.props)
    ? source.props.filter(Boolean).map((value) => {
        const item = value as Partial<Prop>;
        return {
          ...item,
          id: typeof item.id === "string" ? item.id : `prop-migrated-${Date.now()}-${Math.random()}`,
          name: typeof item.name === "string" ? item.name : "未命名道具",
          description: typeof item.description === "string" ? item.description : "保持道具外观、材质、颜色和状态前后一致。",
          image: typeof item.image === "string" ? item.image : "/styles/illustration/02.jpg",
          style: typeof item.style === "string" ? item.style : DEFAULT_IMAGE_STYLE,
          imageTask: normalizeImageTask(item.imageTask),
        } as Prop;
      })
    : [];
  const shots = Array.isArray(source.shots)
    ? source.shots.filter(Boolean).map((shot) => {
        const item = shot as Partial<Shot>;
        return {
          ...item,
          id:
            typeof item.id === "string"
              ? item.id
              : `shot-migrated-${Date.now()}-${Math.random()}`,
          number: Number(item.number) || 1,
          sceneNo: typeof item.sceneNo === "string" ? item.sceneNo : "1-1",
          shotIndex:
            typeof item.shotIndex === "number" && Number.isFinite(item.shotIndex)
              ? item.shotIndex
              : undefined,
          shotCount:
            typeof item.shotCount === "number" && Number.isFinite(item.shotCount)
              ? item.shotCount
              : undefined,
          time: typeof item.time === "string" ? item.time : "日 / 内",
          sceneIds: normalizeSceneIds(item.sceneIds, item.sceneId, scenes[0]?.id || ""),
          sceneId: normalizeSceneIds(item.sceneIds, item.sceneId, scenes[0]?.id || "")[0] || "",
          characterIds: safeIdList(item.characterIds),
          duration: Number(item.duration) || 8,
          continuity: item.continuity === true,
          story: typeof item.story === "string" ? item.story : "",
          beatIds: safeIdList(item.beatIds),
          camera: typeof item.camera === "string" ? item.camera : "",
          prompt:
            typeof item.prompt === "string" && item.prompt.trim()
              ? compactStoryboardPrompt(item.prompt)
              : [item.story, item.camera].filter(Boolean).join("\n\n"),
          subshots: Array.isArray(item.subshots) ? item.subshots as AutoSubshot[] : [],
          dialogueSegments: Array.isArray(item.dialogueSegments)
            ? item.dialogueSegments as AutoDialogueSegment[]
            : [],
          propIds: safeIdList(item.propIds),
          // 历史项目可能只有失败状态没有错误文本，加载时补上可识别的默认原因。
          error:
            item.status === "failed"
              ? typeof item.error === "string" && item.error.trim()
                ? item.error.trim()
                : "视频任务失败，未返回具体原因"
              : typeof item.error === "string"
                ? item.error
                : "",
          status:
            item.status === "ready" ||
            item.status === "processing" ||
            item.status === "queued" ||
            item.status === "failed" ||
            item.status === "stopped"
              ? item.status
              : "idle",
          videoUrl: typeof item.videoUrl === "string" ? item.videoUrl : "",
          finalVideoUrl: typeof item.finalVideoUrl === "string" ? item.finalVideoUrl : undefined,
          audioUrl: typeof item.audioUrl === "string" ? item.audioUrl : undefined,
          audioTaskId: typeof item.audioTaskId === "string" ? item.audioTaskId : undefined,
          audioStatus:
            item.audioStatus === "processing" || item.audioStatus === "ready" || item.audioStatus === "failed"
              ? item.audioStatus
              : undefined,
          lipSyncStatus:
            item.lipSyncStatus === "processing" || item.lipSyncStatus === "ready" || item.lipSyncStatus === "skipped" || item.lipSyncStatus === "failed"
              ? item.lipSyncStatus
              : undefined,
          audioError: typeof item.audioError === "string" ? item.audioError : undefined,
          audioVariants: normalizeAudioVariants(item),
          lastFrameUrl: typeof item.lastFrameUrl === "string" ? item.lastFrameUrl : undefined,
          taskId: typeof item.taskId === "string" ? item.taskId : undefined,
          provider:
            item.provider === "h3" ||
            item.provider === "autodl-h3" ||
            item.provider === "seedance-mini" ||
            item.provider === "seedance-pro"
              ? item.provider
              : undefined,
          taskStartedAt:
            typeof item.taskStartedAt === "number" &&
            Number.isFinite(item.taskStartedAt)
              ? item.taskStartedAt
              : undefined,
        } as Shot;
      })
    : [];
  const script = typeof source.script === "string" ? source.script : "";
  const sourceScript = typeof source.sourceScript === "string" ? source.sourceScript : script;
  const repaired = repairHistoricalSceneAssignments(script, scenes, shots);
  return {
    ...fallback,
    ...source,
    id: fallback.id,
    title: typeof source.title === "string" ? source.title : fallback.title,
    sourceScript,
    script,
    characters,
    scenes: repaired.scenes,
    props,
    shots: repaired.shots,
    analysisTask: normalizeAnalysisTask(source.analysisTask),
    model:
      source.model === "autodl-h3" ||
      source.model === "seedance-mini" ||
      source.model === "seedance-pro"
        ? source.model
        : "h3",
    languageModel: normalizeLanguageModel(source.languageModel),
    ratio:
      typeof source.ratio === "string" && source.ratio !== "16:9"
        ? source.ratio
        : fallback.ratio,
    autoDownload: source.autoDownload !== false,
    inheritPreviousShot: source.inheritPreviousShot === true,
    audioProcessingEnabled: source.audioProcessingEnabled === true,
    audioLanguage: normalizeAutoAudioLanguage(source.audioLanguage),
    visualMode: source.visualMode === "anime" ? "anime" : "live-action",
    h3Quality:
      source.h3Quality === "high" || source.h3Quality === "standard"
        ? source.h3Quality
        : DEFAULT_H3_QUALITY,
    h3WorkflowProfile:
      source.h3WorkflowProfile === "director"
        ? "director"
        : DEFAULT_H3_WORKFLOW_PROFILE,
    autoDLQuality:
      source.autoDLQuality === "480p" ||
      source.autoDLQuality === "1080p"
        ? source.autoDLQuality
        : DEFAULT_AUTO_DL_QUALITY,
    scriptFontSize:
      source.scriptFontSize === 14 ||
      source.scriptFontSize === 16 ||
      source.scriptFontSize === 18 ||
      source.scriptFontSize === 20
        ? source.scriptFontSize
        : DEFAULT_SCRIPT_FONT_SIZE,
    updatedAt:
      typeof source.updatedAt === "string"
        ? source.updatedAt
        : fallback.updatedAt,
  };
}

function makeSampleProject(): StudioProject {
  return {
    ...makeEmptyProject("project-super-memory"),
    title: "超人记忆",
    sourceScript: SAMPLE_SCRIPT,
    script: SAMPLE_SCRIPT,
    characters: characterSeed,
    scenes: sceneSeed,
    shots: makeSeedShots(),
    visualMode: "live-action",
  };
}

export default function AutoStudio() {
  const [tab, setTab] = useState<Tab>("script");
  const [projects, setProjects] = useState<StudioProject[]>(() => [
    makeSampleProject(),
  ]);
  const [activeProjectId, setActiveProjectId] = useState(
    "project-super-memory",
  );
  const [title, setTitle] = useState("超人记忆");
  const [sourceScript, setSourceScript] = useState(SAMPLE_SCRIPT);
  const [script, setScript] = useState(SAMPLE_SCRIPT);
  const [scriptView, setScriptView] = useState<"source" | "normalized">("source");
  const [characters, setCharacters] = useState<Character[]>(() =>
    characterSeed.map((item) => ({
      ...item,
      style: DEFAULT_IMAGE_STYLE,
    })),
  );
  const [scenes, setScenes] = useState<Scene[]>(() =>
    sceneSeed.map((item) => ({ ...item, style: DEFAULT_IMAGE_STYLE })),
  );
  const [props, setProps] = useState<Prop[]>([]);
  const [shots, setShots] = useState(makeSeedShots);
  const [videoQueues, setVideoQueues] = useState<Record<string, VideoQueueInfo>>(
    {},
  );
  const [selectedCharacter, setSelectedCharacter] = useState<Character | null>(
    null,
  );
  const [selectedScene, setSelectedScene] = useState<Scene | null>(null);
  const [selectedProp, setSelectedProp] = useState<Prop | null>(null);
  const [characterDrafts, setCharacterDrafts] = useState<
    Record<string, Character>
  >({});
  const [sceneDrafts, setSceneDrafts] = useState<Record<string, Scene>>({});
  const [propDrafts, setPropDrafts] = useState<Record<string, Prop>>({});
  const [imageGenerating, setImageGenerating] = useState<Record<string, string>>(
    {},
  );
  const [model, setModel] = useState<ModelKey>("h3");
  const [languageModel, setLanguageModel] = useState<LanguageModelKey>("deepseek-v4-flash");
  const [ratio, setRatio] = useState("9:16");
  const [autoDownload, setAutoDownload] = useState(true);
  const [inheritPreviousShot, setInheritPreviousShot] = useState(false);
  const [audioProcessingEnabled, setAudioProcessingEnabled] = useState(false);
  const [audioLanguage, setAudioLanguage] = useState("zh-CN");
  const [audioLanguages, setAudioLanguages] = useState(DEFAULT_AUTO_AUDIO_LANGUAGES);
  const [audioBatchRunning, setAudioBatchRunning] = useState(false);
  const [visualMode, setVisualMode] = useState<"live-action" | "anime">("live-action");
  const [h3Quality, setH3Quality] = useState<H3Quality>(DEFAULT_H3_QUALITY);
  const [h3WorkflowProfile, setH3WorkflowProfile] = useState<H3WorkflowProfile>(DEFAULT_H3_WORKFLOW_PROFILE);
  const [autoDLQuality, setAutoDLQuality] =
    useState<AutoDLQuality>(DEFAULT_AUTO_DL_QUALITY);
  const [scriptFontSize, setScriptFontSize] =
    useState<ScriptFontSize>(DEFAULT_SCRIPT_FONT_SIZE);
  const [uploadingProjects, setUploadingProjects] = useState<
    Record<string, boolean>
  >({});
  const [normalizingScript, setNormalizingScript] = useState(false);
  const [analyzingProjects, setAnalyzingProjects] = useState<
    Record<string, boolean>
  >({});
  const [cancellingProjects, setCancellingProjects] = useState<
    Record<string, boolean>
  >({});
  const [notice, setNotice] = useState("已载入示例剧本，可直接调整后生成");
  const [error, setError] = useState("");
  const [batchAction, setBatchAction] = useState<"generate" | "regenerate" | null>(null);
  const [characterBatchAction, setCharacterBatchAction] =
    useState<CharacterBatchAction>(null);
  const [sceneBatchRunning, setSceneBatchRunning] = useState(false);
  const [propBatchRunning, setPropBatchRunning] = useState(false);
  const [downloadAllRunning, setDownloadAllRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeProjectIdRef = useRef(activeProjectId);
  const projectsRef = useRef<StudioProject[]>(projects);
  projectsRef.current = projects;
  const charactersRef = useRef<Character[]>(characters);
  // 让异步视频批处理始终读取最新的角色音色资产。
  charactersRef.current = characters;
  const analysisTaskPollers = useRef(new Set<string>());
  const analysisCancelledTasks = useRef(new Set<string>());
  const analysisPollAbortControllers = useRef(new Map<string, AbortController>());
  const analysisRequestIds = useRef(new Map<string, string>());
  const generating = useRef(new Set<string>());
  const stopped = useRef(new Set<string>());
  const videoPollControllers = useRef(new Map<string, AbortController>());
  const videoGenerationTokens = useRef(new Map<string, string>());
  // 记录每个镜头已经自动重试的次数，避免失败任务无限重入。
  const videoRetryCounts = useRef(new Map<string, number>());
  const videoEndFrames = useRef(new Map<string, string>());
  const activeH3Tasks = useRef(new Set<string>());
  const audioFinalizing = useRef(new Set<string>());
  const audioProcessingEnabledRef = useRef(audioProcessingEnabled);
  const audioLanguageRef = useRef(audioLanguage);
  const finalizeShotAudioRef = useRef<
    ((projectId: string, shot: Shot, videoUrl: string) => Promise<string>) | null
  >(null);
  const imageGeneratingKeys = useRef(new Set<string>());
  const resumeImageTaskRef = useRef<
    ((
      projectId: string,
      kind: "character" | "scene" | "prop",
      id: string,
      task: PendingImageTask,
    ) => Promise<void>) | null
  >(null);
  const batchActionRef = useRef<"generate" | "regenerate" | null>(null);
  // 批量视频生成的取消标记，避免停止后继续提交后续镜头。
  const batchCancelRef = useRef(false);
  const characterBatchActionRef = useRef<CharacterBatchAction>(null);
  const sceneBatchRunningRef = useRef(false);
  const propBatchRunningRef = useRef(false);
  const downloadAllRunningRef = useRef(false);
  const [projectsHydrated, setProjectsHydrated] = useState(false);
  const [workspaceKey, setWorkspaceKey] = useState("");
  const [remoteHydrated, setRemoteHydrated] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>([]);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantAttachments, setAssistantAttachments] = useState<AssistantAttachment[]>([]);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantThinking, setAssistantThinking] = useState("");
  const [assistantStreamingAnswer, setAssistantStreamingAnswer] = useState("");
  const [assistantExpandedThinking, setAssistantExpandedThinking] = useState<string[]>([]);
  const assistantMessagesRef = useRef<HTMLDivElement>(null);
  const [assistantPending, setAssistantPending] = useState<AssistantCommand[]>([]);
  const assistantUndoRef = useRef<StudioProject | null>(null);
  const [assistantUndoAvailable, setAssistantUndoAvailable] = useState(false);
  const [assistantPosition, setAssistantPosition] = useState({ x: 0, y: 0 });
  const assistantDragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const assistantFileRef = useRef<HTMLInputElement>(null);
  const remoteSaveWarning = useRef(false);
  const storageError = useRef(false);

  const assistantProjectSnapshot = useMemo(() => ({
    id: activeProjectId, title, script, characters, scenes, props, shots, model,
    languageModel, ratio, autoDownload, inheritPreviousShot, audioProcessingEnabled, audioLanguage,
    visualMode, h3Quality, h3WorkflowProfile, autoDLQuality, scriptFontSize,
  }), [activeProjectId, title, script, characters, scenes, props, shots, model, languageModel, ratio, autoDownload, inheritPreviousShot, audioProcessingEnabled, audioLanguage, visualMode, h3Quality, h3WorkflowProfile, autoDLQuality, scriptFontSize]);

  useEffect(() => {
    if (!workspaceKey || !activeProjectId) return;
    let cancelled = false;
    void fetch(`/api/auto/assistant?workspaceKey=${encodeURIComponent(workspaceKey)}&projectId=${encodeURIComponent(activeProjectId)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => { if (!cancelled && Array.isArray(data.messages)) setAssistantMessages(data.messages); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [workspaceKey, activeProjectId]);

  useEffect(() => {
    const element = assistantMessagesRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [assistantMessages, assistantThinking, assistantStreamingAnswer, assistantBusy]);

  function assistantDragStart(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    assistantDragRef.current = { startX: event.clientX, startY: event.clientY, x: assistantPosition.x, y: assistantPosition.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function assistantDragMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = assistantDragRef.current;
    if (!drag) return;
    const maxX = Math.max(0, window.innerWidth - 390);
    const maxY = Math.max(0, window.innerHeight - 180);
    setAssistantPosition({
      x: Math.min(0, Math.max(-maxX, drag.x + event.clientX - drag.startX)),
      y: Math.min(0, Math.max(-maxY, drag.y + event.clientY - drag.startY)),
    });
  }

  function assistantDragEnd() { assistantDragRef.current = null; }

  async function uploadAssistantFile(file: File) {
    if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024 || assistantAttachments.length >= 4) {
      setError("助手图片需为图片格式，单张不超过 10 MiB，最多 4 张");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const response = await fetch("/api/storage/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl: reader.result, filename: file.name }) });
        const data = await response.json();
        if (!response.ok || !data.url) throw new Error(data.error || "图片上传失败");
        setAssistantAttachments((current) => [...current, { url: data.url, mimeType: file.type, name: file.name }]);
      } catch (uploadError) { setError(uploadError instanceof Error ? uploadError.message : "图片上传失败"); }
    };
    reader.readAsDataURL(file);
  }

  async function sendAssistantMessage() {
    const message = assistantInput.trim();
    if (!message || assistantBusy || !workspaceKey) return;
    const attachments = assistantAttachments;
    const localUserMessage: AssistantMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content: message,
      attachments,
      createdAt: new Date().toISOString(),
    };
    setAssistantBusy(true);
    setAssistantInput("");
    setAssistantThinking("AI 正在准备分析…");
    setAssistantStreamingAnswer("");
    setAssistantMessages((current) => [...current, localUserMessage]);
    try {
      const response = await fetch("/api/auto/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceKey, projectId: activeProjectId, message, attachments, project: assistantProjectSnapshot }) });
      if (!response.ok || !response.body) throw new Error("助手服务未返回有效响应");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let data: any = { ok: true };
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const eventLine = frame.split(/\r?\n/).find((line) => line.startsWith("event:"));
          const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith("data:"));
          if (!eventLine || !dataLine) continue;
          const eventType = eventLine.slice(6).trim();
          let payload: any;
          try { payload = JSON.parse(dataLine.slice(5).trim()); } catch { continue; }
          if (eventType === "thinking_start") setAssistantThinking(String(payload.text || ""));
          else if (eventType === "thinking_delta") setAssistantThinking((current) => payload.append === "text"
            ? `${current}${String(payload.text || "")}`
            : `${current}${current ? "\n" : ""}${String(payload.text || "")}`);
          else if (eventType === "thinking_done" && payload.text) setAssistantThinking(String(payload.text));
          else if (eventType === "answer_delta") setAssistantStreamingAnswer((current) => `${current}${String(payload.text || "")}`);
          else if (eventType === "answer_reset") setAssistantStreamingAnswer(String(payload.answer || ""));
          else if (eventType === "answer") data.message = payload.message;
          else if (eventType === "commands") data.response = { commands: payload.commands };
          else if (eventType === "error") throw new Error(String(payload.message || "助手请求失败"));
        }
      }
      if (!response.ok || !data.ok) throw new Error(data.error || "助手请求失败");
      if (data.message) setAssistantMessages((current) => [...current, data.message]);
      setAssistantAttachments([]);
      if (Array.isArray(data.response?.commands)) {
        const commands = data.response.commands as AssistantCommand[];
        const riskyNames = new Set(["set_script", "delete_character", "delete_scene", "delete_prop", "delete_project", "analyze_script", "generate_character_image", "generate_character_sheet", "generate_scene_image", "generate_prop_image", "generate_all_character_images", "generate_all_character_sheets", "generate_all_scene_images", "generate_all_prop_images", "generate_shot_video", "generate_all_videos", "regenerate_all_videos", "cancel_all_videos", "download_image", "download_all_videos"]);
        const safe = commands.filter((item) => item.risk !== "confirm" && !riskyNames.has(item.name));
        const pending = commands.filter((item) => item.risk === "confirm" || riskyNames.has(item.name));
        for (const command of safe) {
          try {
            await executeAssistantCommand(command);
            appendAssistantSystemMessage(`已执行：${command.summary}`);
          } catch (commandError) {
            const messageText = commandError instanceof Error ? commandError.message : "助手命令执行失败";
            setError(messageText);
            appendAssistantSystemMessage(`执行失败：${messageText}`);
          }
        }
        setAssistantPending(pending);
      }
    } catch (sendError) { setError(sendError instanceof Error ? sendError.message : "助手请求失败"); }
    finally { setAssistantBusy(false); setAssistantStreamingAnswer(""); }
  }

  async function executeAssistantCommand(command: AssistantCommand) {
    // 所有修改最终复用工作台已有函数，保证助手和页面按钮使用同一套状态与任务逻辑。
    const previous = projects.find((item) => item.id === activeProjectIdRef.current);
    if (previous) { assistantUndoRef.current = previous; setAssistantUndoAvailable(true); }
    const args = command.args || {};
    // 模型可能按命令语义返回 characterId/sceneId/propId/shotId，统一归一化为内部资源 ID。
    const id = String(args.id || args.characterId || args.sceneId || args.propId || args.shotId || "");
    const findCharacter = () => characters.find((item) => item.id === id || item.name === args.name);
    const findScene = () => scenes.find((item) => item.id === id || item.name === args.name);
    const findProp = () => props.find((item) => item.id === id || item.name === args.name);
    const requireTarget = <T,>(target: T | undefined, label: string): T => {
      if (!target) throw new Error(`助手未找到要操作的${label}（${id || String(args.name || "未提供名称")}）`);
      return target;
    };
    switch (command.name) {
      case "set_title": { const nextTitle = String(args.title || "").trim(); if (!nextTitle) throw new Error("助手修改剧名失败：剧名不能为空"); setTitle(nextTitle); setNotice(`助手已修改剧名：${nextTitle}`); break; }
      case "set_script": { const nextScript = String(args.script || "").trim(); if (!nextScript) throw new Error("助手修改剧本失败：剧本内容不能为空"); updateScriptInput(nextScript); setNotice("助手已更新剧本内容，请重新分析后生成分镜"); break; }
      case "update_character": { const item = requireTarget(findCharacter(), "角色"); saveCharacter({ ...item, ...args, id: item.id } as Character); setNotice(`助手已更新角色：${item.name}`); break; }
      case "update_scene": { const item = requireTarget(findScene(), "场景"); saveScene({ ...item, ...args, id: item.id } as Scene); setNotice(`助手已更新场景：${item.name}`); break; }
      case "update_prop": { const item = requireTarget(findProp(), "道具"); saveProp({ ...item, ...args, id: item.id } as Prop); setNotice(`助手已更新道具：${item.name}`); break; }
      case "delete_character": { const target = requireTarget(characters.find((item) => item.id === id || item.id === String(args.characterId || "") || item.name === args.name), "角色"); deleteCharacter(target.id, true); setNotice(`助手已删除角色：${target.name}`); break; }
      case "delete_scene": { const target = requireTarget(scenes.find((item) => item.id === id || item.id === String(args.sceneId || "") || item.name === args.name), "场景"); deleteScene(target.id, true); setNotice(`助手已删除场景：${target.name}`); break; }
      case "delete_prop": { const target = requireTarget(props.find((item) => item.id === id || item.id === String(args.propId || "") || item.name === args.name), "道具"); deleteProp(target.id, true); setNotice(`助手已删除道具：${target.name}`); break; }
      case "update_shot": { requireTarget(shots.find((shot) => shot.id === id), "分镜"); updateShot(id, args as Partial<Shot>); setNotice("助手已更新分镜"); break; }
      case "set_config": {
        if (typeof args.ratio === "string") setRatio(args.ratio);
        if (typeof args.autoDownload === "boolean") setAutoDownload(args.autoDownload);
        if (typeof args.inheritPreviousShot === "boolean") setInheritPreviousShot(args.inheritPreviousShot);
        if (typeof args.audioProcessingEnabled === "boolean") setAudioProcessingEnabled(args.audioProcessingEnabled);
        if (typeof args.audioLanguage === "string") changeAudioLanguage(args.audioLanguage);
        if (args.visualMode === "anime" || args.visualMode === "live-action") setVisualMode(args.visualMode);
        if (args.model === "h3" || args.model === "autodl-h3" || args.model === "seedance-mini" || args.model === "seedance-pro") setModel(args.model);
        if (args.languageModel) setLanguageModel(normalizeLanguageModel(args.languageModel));
        if (args.h3Quality === "standard" || args.h3Quality === "high") setH3Quality(args.h3Quality);
        if (args.h3WorkflowProfile === "standard" || args.h3WorkflowProfile === "director") setH3WorkflowProfile(args.h3WorkflowProfile);
        if (args.autoDLQuality === "480p" || args.autoDLQuality === "768p" || args.autoDLQuality === "1080p") setAutoDLQuality(args.autoDLQuality);
        if ([12, 14, 16, 18, 20].includes(Number(args.scriptFontSize))) setScriptFontSize(Number(args.scriptFontSize) as ScriptFontSize);
        setNotice("助手已更新生成配置");
        break;
      }
      case "create_character": { const item: Character = { id: `character-${Date.now()}`, name: String(args.name || "新角色"), gender: String(args.gender || "未知"), age: String(args.age || "未知"), role: String(args.role || "剧本角色"), description: String(args.description || ""), backstory: String(args.backstory || ""), image: "/styles/illustration/01.jpg", style: DEFAULT_IMAGE_STYLE }; saveCharacter(item); setNotice(`助手已创建角色：${item.name}`); break; }
      case "create_scene": { const item: Scene = { id: `scene-${Date.now()}`, name: String(args.name || "新场景"), time: String(args.time || "日 / 内"), description: String(args.description || ""), image: "/styles/illustration/02.jpg", style: DEFAULT_IMAGE_STYLE }; saveScene(item); setNotice(`助手已创建场景：${item.name}`); break; }
      case "create_prop": { const item: Prop = { id: `prop-${Date.now()}`, name: String(args.name || "新道具"), description: String(args.description || ""), image: "/styles/illustration/02.jpg", style: DEFAULT_IMAGE_STYLE }; saveProp(item); setNotice(`助手已创建道具：${item.name}`); break; }
      case "analyze_script": await analyzeScript(); break;
      case "generate_character_image": { const item = requireTarget(findCharacter(), "角色"); await generateCharacterTextImage(item); break; }
      case "generate_character_sheet": { const item = requireTarget(findCharacter(), "角色"); await generateCharacterSheet(item); break; }
      case "generate_scene_image": { const item = requireTarget(findScene(), "场景"); await generateSceneImage(item); break; }
      case "generate_prop_image": { const item = requireTarget(findProp(), "道具"); await generatePropImage(item); break; }
      case "generate_all_character_images": await generateAllCharacterImages(); break;
      case "generate_all_character_sheets": await generateAllCharacterSheets(); break;
      case "generate_all_scene_images": await generateAllSceneImages(); break;
      case "generate_all_prop_images": await generateAllPropImages(); break;
      case "generate_shot_video": { const item = requireTarget(shots.find((shot) => shot.id === id), "分镜"); await generateShot(item); break; }
      case "generate_all_videos": await generateAll(); break;
      case "regenerate_all_videos": await regenerateAll(); break;
      case "cancel_all_videos": await cancelAllVideoGeneration(); break;
      case "download_image": { const item = requireTarget(findCharacter() || findScene() || findProp(), "图片资源"); if (!item.image) throw new Error(`助手下载失败：${item.name}没有可下载图片`); await downloadImageUrl(item.image, `${item.name}-图片`); break; }
      case "download_all_videos": await downloadAll(); break;
      case "switch_tab": { const nextTab = String(args.tab || ""); if (!["script", "characters", "scenes", "props", "storyboard", "settings"].includes(nextTab)) throw new Error(`助手无法切换到无效页面：${nextTab}`); setTab(nextTab as Tab); break; }
      case "delete_project": { if (projects.length <= 1) throw new Error("至少保留一个剧本，无法删除当前唯一项目"); deleteProject(activeProjectId); break; }
      default: throw new Error(`助手命令未实现：${command.name}`);
    }
  }

  async function confirmAssistantCommand() {
    const pending = assistantPending;
    if (!pending.length) return;
    setAssistantPending([]);
    const results: string[] = [];
    for (const command of pending) {
      try {
        await executeAssistantCommand(command);
        results.push(`✓ ${command.summary}`);
      } catch (error) {
        results.push(`✕ ${error instanceof Error ? error.message : "执行失败"}`);
      }
    }
    const resultText = results.join("；");
    appendAssistantSystemMessage(`确认执行结果：${resultText}`);
    setNotice(`助手确认执行完成：${resultText}`);
    void fetch("/api/auto/assistant/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceKey, projectId: activeProjectId, event: "approved", summary: resultText }) }).catch(() => undefined);
  }

  function appendAssistantSystemMessage(content: string) {
    setAssistantMessages((current) => [...current, {
      id: `local-system-${Date.now()}-${Math.random()}`,
      role: "system",
      content,
      attachments: [],
      createdAt: new Date().toISOString(),
    }]);
  }

  function cancelAssistantCommands() {
    if (!assistantPending.length) return;
    void fetch("/api/auto/assistant/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceKey, projectId: activeProjectId, event: "cancelled", summary: assistantPending.map((item) => item.summary).join("；") }) }).catch(() => undefined);
    setAssistantPending([]);
  }

  function undoAssistantChange() {
    const snapshot = assistantUndoRef.current;
    if (!snapshot) return;
    applyProject(snapshot);
    assistantUndoRef.current = null;
    setAssistantUndoAvailable(false);
    void fetch("/api/auto/assistant/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceKey, projectId: activeProjectId, event: "undone", summary: "最近一次助手修改" }) }).catch(() => undefined);
  }

  useEffect(() => {
    audioProcessingEnabledRef.current = audioProcessingEnabled;
  }, [audioProcessingEnabled]);

  useEffect(() => {
    audioLanguageRef.current = audioLanguage;
  }, [audioLanguage]);

  function changeAudioLanguage(value: string) {
    const nextLanguage = normalizeAutoAudioLanguage(value);
    setAudioLanguage(nextLanguage);
    if (nextLanguage !== "zh-CN") setAudioProcessingEnabled(true);
  }

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auto/audio/languages", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data.languages) && data.languages.length) {
          setAudioLanguages(data.languages);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  function activateProject(projectId: string) {
    activeProjectIdRef.current = projectId;
    setActiveProjectId(projectId);
  }

  function isCurrentProject(projectId: string): boolean {
    return activeProjectIdRef.current === projectId;
  }

  useEffect(() => {
    if (!selectedCharacter) return;
    setCharacterDrafts((current) => ({
      ...current,
      [selectedCharacter.id]: selectedCharacter,
    }));
  }, [selectedCharacter]);

  useEffect(() => {
    if (!selectedScene) return;
    setSceneDrafts((current) => ({
      ...current,
      [selectedScene.id]: selectedScene,
    }));
  }, [selectedScene]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(PROJECT_STORAGE_KEY);
      const parsedProjects: unknown = saved ? JSON.parse(saved) : [];
      const savedProjects = Array.isArray(parsedProjects)
        ? parsedProjects
            .map((project, index) => normalizeProject(project, index))
            .filter((project): project is StudioProject => Boolean(project))
        : [];
      if (Array.isArray(savedProjects) && savedProjects.length) {
        const savedActiveId =
          window.localStorage.getItem(`${PROJECT_STORAGE_KEY}:active`) ||
          savedProjects[0].id;
        const activeProject =
          savedProjects.find((project) => project.id === savedActiveId) ||
          savedProjects[0];
        setProjects(savedProjects);
        activateProject(activeProject.id);
        setTitle(activeProject.title);
        setSourceScript(activeProject.sourceScript);
        setScript(activeProject.script);
        setCharacters(activeProject.characters);
        setScenes(activeProject.scenes);
        setProps(activeProject.props);
        const hasContinuitySetting =
          typeof activeProject.inheritPreviousShot === "boolean";
        const hasLegacyCameraNotes = activeProject.shots.some(
          (shot) =>
            shot.story.includes("保持中景") || shot.story.includes("固定中景"),
        );
        const migratedShots =
          hasLegacyCameraNotes && activeProject.script
            ? scriptShotsFromText(
                activeProject.script,
                activeProject.characters,
                activeProject.scenes,
              )
            : activeProject.shots.map((shot) => ({
                ...shot,
                continuity: hasContinuitySetting ? shot.continuity : false,
                camera: shot.camera || "",
              }));
        setShots(migratedShots);
        setModel(activeProject.model);
        setLanguageModel(activeProject.languageModel);
        setRatio(activeProject.ratio);
        setAutoDownload(activeProject.autoDownload);
        setInheritPreviousShot(
          hasContinuitySetting ? activeProject.inheritPreviousShot : false,
        );
        setAudioProcessingEnabled(activeProject.audioProcessingEnabled);
        setAudioLanguage(normalizeAutoAudioLanguage(activeProject.audioLanguage));
        setVisualMode(activeProject.visualMode);
        setH3Quality(activeProject.h3Quality);
        setH3WorkflowProfile(activeProject.h3WorkflowProfile);
        setAutoDLQuality(activeProject.autoDLQuality);
        setScriptFontSize(activeProject.scriptFontSize);
      }
    } catch {
      // 本地缓存损坏时保留默认示例剧本，避免阻塞页面使用。
    } finally {
      setProjectsHydrated(true);
    }
  }, []);

  useEffect(() => {
    const key = getAutoWorkspaceKey();
    setWorkspaceKey(key);
    let cancelled = false;

    async function loadRemoteProjects() {
      try {
        const response = await fetchAutoProjects(
          `/api/auto/projects?workspaceKey=${encodeURIComponent(key)}`,
          { cache: "no-store" },
        );
        const data = await response.json().catch(() => ({}));
        const remoteRows = Array.isArray(data.projects)
          ? (data.projects as unknown[])
          : null;
        if (!response.ok || !remoteRows)
          throw new Error(String(data.error || "数据库暂不可用"));
        const localProjects = (() => {
          try {
            const saved = window.localStorage.getItem(PROJECT_STORAGE_KEY);
            const parsed: unknown = saved ? JSON.parse(saved) : [];
            return Array.isArray(parsed)
              ? parsed
                  .map((project, index) => normalizeProject(project, index))
                  .filter((project): project is StudioProject => Boolean(project))
              : [];
          } catch {
            return [];
          }
        })();
        const localProjectMap = new Map(
          localProjects.map((project) => [project.id, project]),
        );
        const remoteProjects = remoteRows
          .map((project: unknown, index: number) =>
            normalizeProject(project, index),
          )
          .filter((project: StudioProject | null): project is StudioProject =>
            Boolean(project),
          )
          .map((project) => {
            const localProject = localProjectMap.get(project.id);
            return localProject &&
              Date.parse(localProject.updatedAt) >= Date.parse(project.updatedAt)
              ? { ...project, analysisTask: localProject.analysisTask }
              : project;
          });
        if (!cancelled && remoteProjects.length) {
          const savedActiveId =
            window.localStorage.getItem(`${PROJECT_STORAGE_KEY}:active`) || "";
          const activeProject =
            remoteProjects.find((project) => project.id === savedActiveId) ||
            remoteProjects[0];
          setProjects(remoteProjects);
          activateProject(activeProject.id);
          setTitle(activeProject.title);
          setSourceScript(activeProject.sourceScript);
          setScript(activeProject.script);
          setCharacters(activeProject.characters);
          setScenes(activeProject.scenes);
          setProps(activeProject.props);
          setShots(activeProject.shots);
          setModel(activeProject.model);
          setLanguageModel(activeProject.languageModel);
          setRatio(activeProject.ratio);
          setAutoDownload(activeProject.autoDownload);
          setInheritPreviousShot(activeProject.inheritPreviousShot);
          setAudioProcessingEnabled(activeProject.audioProcessingEnabled);
          setAudioLanguage(normalizeAutoAudioLanguage(activeProject.audioLanguage));
          setVisualMode(activeProject.visualMode);
          setH3Quality(activeProject.h3Quality);
          setH3WorkflowProfile(activeProject.h3WorkflowProfile);
          setAutoDLQuality(activeProject.autoDLQuality);
          setScriptFontSize(activeProject.scriptFontSize);
          setNotice("已从服务器恢复剧本");
        }
      } catch (remoteError) {
        if (!cancelled)
          setNotice(
            `服务器数据库暂不可用，当前使用本地缓存：${remoteError instanceof Error ? remoteError.message : "连接失败"}`,
          );
      } finally {
        if (!cancelled) setRemoteHydrated(true);
      }
    }

    void loadRemoteProjects();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!projectsHydrated || !remoteHydrated) return;
    setProjects((current) => {
      const next = current.map((project) =>
        project.id === activeProjectId
          ? {
              ...project,
              title,
              sourceScript,
              script,
              characters,
              scenes,
              props,
              shots,
              model,
              languageModel,
              ratio,
              autoDownload,
              inheritPreviousShot,
              audioProcessingEnabled,
              audioLanguage,
              visualMode,
              h3Quality,
              h3WorkflowProfile,
              autoDLQuality,
              scriptFontSize,
              updatedAt: new Date().toISOString(),
            }
          : project,
      );
      try {
        window.localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(next));
        window.localStorage.setItem(
          `${PROJECT_STORAGE_KEY}:active`,
          activeProjectId,
        );
        storageError.current = false;
      } catch {
        // 缓存空间不足时保留当前页面状态，避免未处理异常导致整页崩溃。
        storageError.current = true;
      }
      return next;
    });
  }, [
    projectsHydrated,
    remoteHydrated,
    activeProjectId,
    title,
    sourceScript,
    script,
    characters,
    scenes,
    props,
    shots,
    model,
    languageModel,
    ratio,
    autoDownload,
    inheritPreviousShot,
    audioProcessingEnabled,
    audioLanguage,
    visualMode,
    h3Quality,
    h3WorkflowProfile,
    autoDLQuality,
    scriptFontSize,
  ]);

  useEffect(() => {
    if (!storageError.current) return;
    storageError.current = false;
    setError(
      "图片已显示，但浏览器本地缓存空间不足；请使用较小的图片后重试。当前页面内容仍保留。",
    );
  }, [projects]);

  useEffect(() => {
    if (!remoteHydrated || !workspaceKey || !projects.length) return;
    const timer = window.setTimeout(() => {
      void Promise.all(
        projects.map(async (project) => {
          const response = await fetchAutoProjects("/api/auto/projects", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceKey, project }),
          });
          if (!response.ok) throw new Error("数据库保存失败");
        }),
      ).catch((remoteError) => {
        if (remoteSaveWarning.current) return;
        remoteSaveWarning.current = true;
        setNotice(
          `数据库同步失败，当前仍保存在浏览器：${remoteError instanceof Error ? remoteError.message : "连接失败"}`,
        );
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [remoteHydrated, workspaceKey, projects]);

  const characterMap = useMemo(
    () => new Map(characters.map((item) => [item.id, item])),
    [characters],
  );
  const sceneMap = useMemo(
    () => new Map(scenes.map((item) => [item.id, item])),
    [scenes],
  );
  const propMap = useMemo(
    () => new Map(props.map((item) => [item.id, item])),
    [props],
  );
  const renderShots = useMemo(
    () => shots.map(normalizeShotForRender),
    [shots],
  );
  const readyCount = renderShots.filter((shot) => shot.status === "ready").length;
  const activeCount = renderShots.filter(
    (shot) => shot.status === "processing" || shot.status === "queued",
  ).length;
  const activeProject = projects.find((project) => project.id === activeProjectId);
  const analysisTask = activeProject?.analysisTask;
  const analysisMatchesScript = Boolean(
    analysisTask &&
      analysisTask.script === script.trim(),
  );
  const analysisPending = analysisMatchesScript && !analysisTask?.entitiesReady;
  const storyboardGenerating = analysisMatchesScript && analysisTask?.entitiesReady === true;
  const hasPendingCharacterImageTask = characters.some((character) =>
    Boolean(character.imageTask),
  );
  const hasPendingSceneImageTask = scenes.some((scene) => Boolean(scene.imageTask));
  const hasPendingPropImageTask = props.some((prop) => Boolean(prop.imageTask));
  const hasPendingVideoTask = activeCount > 0;

  useEffect(() => {
    if (!remoteHydrated || !workspaceKey) return;
    for (const project of projects) {
      if (project.analysisTask) void resumeAnalysisTask(project.id, project.analysisTask);
    }
  }, [projects, remoteHydrated, workspaceKey]);

  // 解析请求绑定发起它的剧本，切换剧本后结果仍写回原项目，避免串项目覆盖。
  function commitProjectScript(projectId: string, nextScript: string, nextTitle: string) {
    setProjects((current) => {
      const next = current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              sourceScript: nextScript,
              script: nextScript,
              title: nextTitle,
              analysisTask: undefined,
              updatedAt: new Date().toISOString(),
            }
          : project,
      );
      persistProjectsLocally(next, activeProjectIdRef.current);
      return next;
    });
    if (!isCurrentProject(projectId)) return;
    setSourceScript(nextScript);
    setScript(nextScript);
    setTitle(nextTitle);
  }

  function updateProjectAnalysisTask(
    projectId: string,
    analysisTask: PendingAnalysisTask | undefined,
    expectedStartedAt?: number,
  ) {
    setProjects((current) => {
      const next = current.map((project) =>
      project.id === projectId &&
      (expectedStartedAt === undefined || project.analysisTask?.startedAt === expectedStartedAt)
        ? { ...project, analysisTask, updatedAt: new Date().toISOString() }
        : project,
      );
      persistProjectsLocally(next, activeProjectIdRef.current);
      return next;
    });
  }

  function updateScriptInput(nextScript: string) {
    // 修改正文后允许基于新内容重新识别，避免沿用旧剧本的识别结果。
    analysisRequestIds.current.delete(activeProjectId);
    setProjects((current) => {
      const next = current.map((project) =>
        project.id === activeProjectId
          ? {
              ...project,
              script: nextScript,
              analysisTask: undefined,
              updatedAt: new Date().toISOString(),
            }
          : project,
      );
      persistProjectsLocally(next, activeProjectIdRef.current);
      return next;
    });
    setScript(nextScript);
  }

  function updateSourceScriptInput(nextSourceScript: string) {
    setProjects((current) => {
      const next = current.map((project) => project.id === activeProjectId
        ? { ...project, sourceScript: nextSourceScript, updatedAt: new Date().toISOString() }
        : project);
      persistProjectsLocally(next, activeProjectIdRef.current);
      return next;
    });
    setSourceScript(nextSourceScript);
  }

  async function generateNormalizedScript() {
    const projectId = activeProjectId;
    const sourceSnapshot = sourceScript.trim();
    if (!sourceSnapshot || normalizingScript) return;
    setNormalizingScript(true);
    setError("");
    try {
      const response = await fetch("/api/ai/generate-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceText: sourceSnapshot, title }),
      });
      const data = await response.json().catch(() => ({})) as { script?: unknown; error?: string };
      if (!response.ok) throw new Error(data.error || "规整剧本生成失败");
      const nextScript = typeof data.script === "string" ? data.script.trim() : "";
      if (!nextScript) throw new Error("规整剧本为空");
      setProjects((current) => {
        const next = current.map((project) => project.id === projectId
          ? {
              ...project,
              sourceScript: sourceSnapshot,
              script: nextScript,
              analysisTask: undefined,
              updatedAt: new Date().toISOString(),
            }
          : project);
        persistProjectsLocally(next, activeProjectIdRef.current);
        return next;
      });
      if (isCurrentProject(projectId)) {
        setScript(nextScript);
        setScriptView("normalized");
        setNotice("规整剧本已生成，请确认后识别角色与场景");
      }
    } catch (generationError) {
      if (isCurrentProject(projectId)) {
        setError(generationError instanceof Error ? generationError.message : "规整剧本生成失败");
      }
    } finally {
      setNormalizingScript(false);
    }
  }

  function commitProjectAnalysis(
    projectId: string,
    nextCharacters: Character[],
    nextScenes: Scene[],
    nextProps: Prop[],
    nextShots: Shot[],
  ) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              characters: nextCharacters,
              scenes: nextScenes,
              props: nextProps,
              shots: nextShots,
              analysisTask: undefined,
              updatedAt: new Date().toISOString(),
            }
          : project,
      ),
    );
    if (!isCurrentProject(projectId)) return;
    setCharacters(nextCharacters);
    setScenes(nextScenes);
    setProps(nextProps);
    setShots(nextShots);
  }

  function applyAnalysisSceneResult(
    projectId: string,
    task: PendingAnalysisTask,
    sceneNo: string,
    generatedShots: GeneratedStoryboardShot[],
  ) {
    const project = projectsRef.current.find((item) => item.id === projectId);
    if (!project || project.analysisTask?.id !== task.id) return;
    const fallbackShots = scriptShotsFromText(
      task.script,
      project.characters,
      project.scenes,
      task.visualMode,
      project.props,
    ).filter((shot) => shot.sceneNo === sceneNo);
    if (!fallbackShots.length) return;
    const sceneGenerated = generatedShots.filter((item) => item.sceneNo === sceneNo);
    const nextSceneShots = fallbackShots.map((fallbackShot) => {
      const fallbackBeatIds = fallbackShot.beatIds || [];
      const existing = project.shots.find(
        (shot) => shot.sceneNo === sceneNo
          && fallbackBeatIds.length > 0
          && JSON.stringify(shot.beatIds || []) === JSON.stringify(fallbackBeatIds),
      );
      const matched = sceneGenerated.find(
        (item) => fallbackBeatIds.length
          ? Array.isArray(item.beatIds) && JSON.stringify(item.beatIds) === JSON.stringify(fallbackBeatIds)
          : Number(item.shotIndex || 0) === Number(fallbackShot.shotIndex || 0),
      );
      if (!matched) return existing || fallbackShot;
      const camera = generatedCameraDescription(matched);
      const generatedDuration = Number(matched.durationSec);
      const shotDuration = Number.isFinite(generatedDuration)
        ? Math.max(4, Math.min(15, Math.round(generatedDuration)))
        : fallbackShot.duration;
      const names = Array.isArray(matched.characterNames) ? matched.characterNames : [];
      const characterIds = Array.from(new Set([
        ...(existing || fallbackShot).characterIds,
        ...names.flatMap((name) => project.characters.filter((character) => character.name === name).map((character) => character.id)),
      ]));
      return {
        ...(existing || fallbackShot),
        id: existing?.id || fallbackShot.id,
        beatIds: fallbackBeatIds,
        characterIds,
        // 用户已手动改过的分析字段不被异步结果覆盖；未改动时才写入本场最新分析。
        story: existing?.story && existing.story !== fallbackShot.story
          ? existing.story
          : matched.sourceText || existing?.story || fallbackShot.story,
        prompt: existing?.prompt && existing.prompt !== fallbackShot.prompt
          ? existing.prompt
          : matched.prompt || existing?.prompt || fallbackShot.prompt,
        camera: existing?.camera && existing.camera !== fallbackShot.camera
          ? existing.camera
          : camera || existing?.camera || fallbackShot.camera,
        duration: existing && existing.duration !== fallbackShot.duration
          ? existing.duration
          : shotDuration,
        subshots: existing?.subshots
          && JSON.stringify(existing.subshots) !== JSON.stringify(fallbackShot.subshots)
          ? existing.subshots
          : matched.subshots || existing?.subshots || fallbackShot.subshots,
        dialogueSegments: existing?.dialogueSegments
          && JSON.stringify(existing.dialogueSegments) !== JSON.stringify(fallbackShot.dialogueSegments)
          ? existing.dialogueSegments
          : matched.dialogueSegments || existing?.dialogueSegments || fallbackShot.dialogueSegments,
      };
    });
    const sceneIds = new Set(nextSceneShots.map((shot) => shot.id));
    const mergedShots = [
      ...project.shots.filter((shot) => shot.sceneNo !== sceneNo && !sceneIds.has(shot.id)),
      ...nextSceneShots,
    ].sort((a, b) => a.number - b.number);
    const nextProjects = projectsRef.current.map((item) => item.id === projectId
      ? { ...item, shots: mergedShots, updatedAt: new Date().toISOString() }
      : item);
    projectsRef.current = nextProjects;
    persistProjectsLocally(nextProjects, activeProjectIdRef.current);
    setProjects(nextProjects);
    if (isCurrentProject(projectId)) setShots(mergedShots);
  }

  async function readScriptFile(file: File) {
    const projectId = activeProjectId;
    const titleAtStart = title;
    setUploadingProjects((current) => ({ ...current, [projectId]: true }));
    if (isCurrentProject(projectId)) setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/parse", {
        method: "POST",
        body: form,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "剧本解析失败");
      const nextScript = String(data.text || "");
      const nextTitle =
        !titleAtStart || titleAtStart === "超人记忆"
          ? file.name.replace(/\.[^.]+$/, "")
          : titleAtStart;
      commitProjectScript(projectId, nextScript, nextTitle);
      if (isCurrentProject(projectId))
        setNotice(`已解析 ${file.name}，点击“识别角色与场景”继续`);
    } catch (fileError) {
      if (isCurrentProject(projectId))
        setError(
          fileError instanceof Error ? fileError.message : "剧本解析失败",
        );
    } finally {
      setUploadingProjects((current) => {
        const next = { ...current };
        delete next[projectId];
        return next;
      });
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function applyAnalysisResult(
    projectId: string,
    task: PendingAnalysisTask,
    entityData: Record<string, unknown>,
    generatedShots: GeneratedStoryboardShot[],
    complete = true,
  ) {
    const project = projects.find((item) => item.id === projectId);
    if (!project || project.analysisTask?.id !== task.id) return;

    const fallback = fallbackEntities(task.script);
    const nextCharacters: Character[] = (Array.isArray(entityData.characters) ? entityData.characters : []).map(
      (value, index) => {
        const item = value as Partial<Character> & { ageGroup?: string };
        return {
          id: characterSeed.find((seed) => seed.name === item.name)?.id || `character-${index}-${item.name || "unnamed"}`,
          name: String(item.name || "未命名角色"),
          gender: String(item.gender || "未知"),
          age: String(item.ageGroup || "未知"),
          characterType: item.characterType === "group" ? "group" : "individual",
          role: "剧本角色",
          description: String(item.description || "请补充角色外貌与服装设定。"),
          backstory: String(item.backstory || ""),
          image: characterSeed[index % characterSeed.length].image,
        };
      },
    );
    const detectedScenes: Scene[] = (Array.isArray(entityData.scenes) ? entityData.scenes : []).map(
      (value, index) => {
        const item = value as Partial<Scene>;
        return {
          id: sceneSeed.find((seed) => seed.name === item.name)?.id || `scene-${index}-${item.name || "unnamed"}`,
          name: String(item.name || "未命名场景"),
          time: "日 / 夜",
          description: String(item.description || "请补充场景、光线与材质设定。"),
          image: sceneSeed[index % sceneSeed.length].image,
        };
      },
    );
    const nextProps: Prop[] = (Array.isArray(entityData.props) ? entityData.props : []).map(
      (value, index) => {
        const item = value as Partial<Prop>;
        return {
          id: `prop-${index}-${item.name || "unnamed"}`,
          name: String(item.name || "未命名道具"),
          description: String(item.description || "保持道具材质、颜色、尺寸和状态前后一致。"),
          image: "/styles/illustration/02.jpg",
          style: DEFAULT_IMAGE_STYLE,
        };
      },
    );
    const sourceCharacters = nextCharacters.length ? nextCharacters : fallback.characters;
    const sourceScenes = mergeScenesWithScriptAssets(
      task.script,
      detectedScenes.length ? detectedScenes : fallback.scenes,
    );
    // 保留同名道具的用户编辑和已生成参考图，避免识别结果覆盖资产。
    const sourceProps = Array.from(
      new Map([...project.props, ...(nextProps.length ? nextProps : fallback.props)].map((prop) => [prop.name, prop])).values(),
    );
    if (!complete) {
      setProjects((current) => current.map((item) => item.id === projectId
        ? {
            ...item,
            characters: sourceCharacters,
            scenes: sourceScenes,
            props: sourceProps,
            updatedAt: new Date().toISOString(),
          }
        : item));
      if (isCurrentProject(projectId)) {
        setCharacters(sourceCharacters);
        setScenes(sourceScenes);
        setProps(sourceProps);
      }
      return;
    }
    const nextShots = scriptShotsFromText(task.script, sourceCharacters, sourceScenes, task.visualMode, sourceProps);
    let cameraDescriptionReady = false;
    const enrichedShots = generatedShots.length
      ? nextShots.map((shot) => {
          const scriptSceneId = `E${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(3, "0")}-${shot.sceneNo}`;
          const matched = generatedShots.find((item) =>
            item.scriptSceneId === scriptSceneId && generatedMatchesShot(item, shot),
          );
          if (!matched) return shot;
          const camera = generatedCameraDescription(matched);
          if (camera) cameraDescriptionReady = true;
          const sceneName = sourceScenes.find((scene) => scene.id === primarySceneId(shot))?.name || "未命名场景";
          const generatedDuration = Number(matched.durationSec);
          const shotDuration = Number.isFinite(generatedDuration) ? Math.max(4, Math.min(15, Math.round(generatedDuration))) : shot.duration;
          const fallbackScene = {
            episodeNo: Number(shot.sceneNo.split("-")[0]) || 1,
            episodeId: `E${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(3, "0")}`,
            scriptSceneId: `E${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(3, "0")}-${shot.sceneNo}`,
            sortKey: `${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(4, "0")}:${shot.sceneNo}`,
            formatMode: "compat" as const,
            sceneNo: shot.sceneNo,
            shotIndex: shot.shotIndex,
            shotCount: shot.shotCount,
            time: shot.time,
            sceneName,
            sceneNames: shot.sceneIds.map((id) => sourceScenes.find((scene) => scene.id === id)?.name || "").filter(Boolean),
            sourceText: shot.story,
            characterNames: shot.characterIds.map((id) => sourceCharacters.find((character) => character.id === id)?.name || "").filter(Boolean),
            dialogueSegments: shot.dialogueSegments || [],
            beats: [],
            estimatedDurationSec: shotDuration,
          };
          const fallbackPrompt = buildAutoStoryboardPrompt(fallbackScene, shotDuration, task.visualMode);
          const names = matched.characterNames?.length ? matched.characterNames : fallbackScene.characterNames;
          const characterIds = Array.from(new Set([
            ...shot.characterIds,
            ...names.flatMap((name) => sourceCharacters.filter((character) => character.name === name).map((character) => character.id)),
          ]));
          return {
            ...shot,
            characterIds,
            story: matched.sourceText || shot.story,
            prompt: matched.prompt || fallbackPrompt.prompt,
            camera,
            duration: shotDuration,
            subshots: matched.subshots || fallbackPrompt.subshots,
            dialogueSegments: matched.dialogueSegments || shot.dialogueSegments || [],
          };
        })
      : nextShots;
    const resultShots = enrichedShots.length ? enrichedShots : nextShots;
    commitProjectAnalysis(projectId, sourceCharacters, sourceScenes, sourceProps, resultShots);
    if (!isCurrentProject(projectId)) return;
    setNotice(`识别完成：${sourceCharacters.length} 个角色、${sourceScenes.length} 个场景、${resultShots.length} 个分镜${cameraDescriptionReady ? "，镜头描述已由语言模型补充" : ""}`);
    setTab("storyboard");
  }

  async function resumeAnalysisTask(projectId: string, task: PendingAnalysisTask) {
    if (!workspaceKey || analysisTaskPollers.current.has(task.id)) return;
    analysisTaskPollers.current.add(task.id);
    const pollController = new AbortController();
    let entitiesApplied = false;
    const appliedSceneJobs = new Set<string>();
    analysisPollAbortControllers.current.set(task.id, pollController);
    setAnalyzingProjects((current) => ({ ...current, [projectId]: true }));
    try {
      if (analysisCancelledTasks.current.has(task.id)) return;
      // 即使创建接口的内部执行请求因服务器重启丢失，刷新后的页面也会安全地重新领取同一任务。
      void fetch("/api/auto/analysis/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceKey, taskId: task.id }),
      }).catch(() => undefined);
      for (;;) {
        if (analysisCancelledTasks.current.has(task.id)) return;
        const response = await fetch(`/api/auto/analysis/result?workspaceKey=${encodeURIComponent(workspaceKey)}&taskId=${encodeURIComponent(task.id)}`, {
          signal: pollController.signal,
        });
        const data = await response.json() as {
          ok?: boolean;
          error?: string;
          task?: {
            status?: string;
            entities?: Record<string, unknown>;
            result?: { entities?: Record<string, unknown>; shots?: GeneratedStoryboardShot[] };
            error?: string;
          };
          jobs?: Array<{ id?: string; kind?: string; episodeNo?: number; sceneNo?: string; status?: string; result?: { shots?: GeneratedStoryboardShot[] } }>;
        };
        if (!response.ok || !data.ok || !data.task) throw new Error(data.error || "读取识别任务失败");
        if (data.task.entities && !entitiesApplied) {
          await applyAnalysisResult(projectId, task, data.task.entities, [], false);
          entitiesApplied = true;
          const entityReadyTask = { ...task, entitiesReady: true };
          updateProjectAnalysisTask(projectId, entityReadyTask, task.startedAt);
          if (isCurrentProject(projectId)) {
            setNotice("角色、场景、道具已完成，分镜正在后台生成");
          }
        }
        const sceneJobs = (data.jobs || []).filter((job) => job.kind === "scene");
        for (const job of sceneJobs) {
          if (job.status !== "ready" || !job.id || !job.sceneNo || appliedSceneJobs.has(job.id)) continue;
          appliedSceneJobs.add(job.id);
          applyAnalysisSceneResult(projectId, task, job.sceneNo, job.result?.shots || []);
        }
        if (sceneJobs.length && isCurrentProject(projectId)) {
          const completedScenes = sceneJobs.filter((job) => job.status === "ready").length;
          const entityProgress = data.task.entities ? "角色、场景、道具已识别" : "正在识别角色、场景、道具";
          setNotice(`${entityProgress}；分镜 ${completedScenes}/${sceneJobs.length} 场完成`);
        }
        const episodeJobs = (data.jobs || []).filter((job) => job.kind === "episode");
        if (episodeJobs.length && isCurrentProject(projectId)) {
          const completedEpisodes = episodeJobs.filter((job) => job.status === "ready").length;
          const entityProgress = data.task.entities ? "角色、场景、道具已识别" : "正在识别角色、场景、道具";
          setNotice(`${entityProgress}；分镜 ${completedEpisodes}/${episodeJobs.length} 集完成`);
        }
        if (data.task.status === "ready" && data.task.result?.entities) {
          if (sceneJobs.length) {
            updateProjectAnalysisTask(projectId, undefined, task.startedAt);
            if (isCurrentProject(projectId)) setNotice("分镜分析全部场次完成");
          } else {
            await applyAnalysisResult(projectId, task, data.task.result.entities, Array.isArray(data.task.result.shots) ? data.task.result.shots : []);
          }
          return;
        }
        if (data.task.status === "failed") {
          updateProjectAnalysisTask(projectId, undefined, task.startedAt);
          if (isCurrentProject(projectId)) setError(data.task.error || "AI 识别失败，请重试。");
          return;
        }
        if (data.task.status === "cancelled") {
          updateProjectAnalysisTask(projectId, undefined, task.startedAt);
          analysisCancelledTasks.current.delete(task.id);
          if (isCurrentProject(projectId)) setNotice("识别已取消");
          return;
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 2_500));
      }
    } catch (error) {
      if (!analysisCancelledTasks.current.has(task.id) && (error as { name?: string })?.name !== "AbortError" && isCurrentProject(projectId)) {
        setError(error instanceof Error ? error.message : "识别任务恢复失败");
      }
    } finally {
      analysisTaskPollers.current.delete(task.id);
      analysisPollAbortControllers.current.delete(task.id);
      setAnalyzingProjects((current) => {
        const next = { ...current };
        delete next[projectId];
        return next;
      });
    }
  }

  async function cancelAnalysisTask(projectId: string, task: PendingAnalysisTask) {
    if (!workspaceKey || cancellingProjects[projectId]) return;
    analysisCancelledTasks.current.add(task.id);
    analysisPollAbortControllers.current.get(task.id)?.abort();
    setCancellingProjects((current) => ({ ...current, [projectId]: true }));
    try {
      const response = await fetch("/api/auto/analysis/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceKey, taskId: task.id }),
      });
      const data = await response.json().catch(() => ({})) as {
        ok?: boolean;
        error?: string;
        task?: { status?: string };
      };
      if (!response.ok || !data.ok) throw new Error(data.error || "取消识别任务失败");
      if (data.task?.status === "cancelled") {
        updateProjectAnalysisTask(projectId, undefined, task.startedAt);
        if (isCurrentProject(projectId)) {
          setError("");
          setNotice("识别已取消");
        }
      } else {
        // 任务可能在点击取消的同时已完成，交还给正常轮询处理终态。
        analysisCancelledTasks.current.delete(task.id);
        if (data.task?.status === "ready") void resumeAnalysisTask(projectId, task);
      }
    } catch (error) {
      analysisCancelledTasks.current.delete(task.id);
      if (isCurrentProject(projectId)) setError(error instanceof Error ? error.message : "取消识别任务失败");
    } finally {
      setCancellingProjects((current) => {
        const next = { ...current };
        delete next[projectId];
        return next;
      });
    }
  }

  async function createAndResumeAnalysisTask(projectId: string, scriptSnapshot: string) {
    const response = await fetch("/api/auto/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceKey, projectId, script: scriptSnapshot, visualMode, languageModel }),
    });
    const data = await response.json() as {
      ok?: boolean;
      error?: string;
      task?: { id?: string; script?: string; startedAt?: number; visualMode?: "live-action" | "anime"; languageModel?: LanguageModelKey };
    };
    if (!response.ok || !data.ok || !data.task?.id || !data.task.script || !data.task.startedAt) {
      throw new Error(data.error || "创建识别任务失败");
    }
    const task: PendingAnalysisTask = {
      id: data.task.id,
      script: data.task.script,
      startedAt: data.task.startedAt,
      visualMode: data.task.visualMode === "anime" ? "anime" : "live-action",
      languageModel: normalizeLanguageModel(data.task.languageModel),
      entitiesReady: false,
    };
    updateProjectAnalysisTask(projectId, task);
    const project = projects.find((item) => item.id === projectId);
    if (project) {
      // 先把任务编号同步到项目，浏览器立即刷新时新页面才能找到同一条服务端任务。
      const persistResponse = await fetchAutoProjects("/api/auto/projects", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceKey, project: { ...project, analysisTask: task } }),
      });
      if (!persistResponse.ok) throw new Error("保存识别任务失败");
    }
    await resumeAnalysisTask(projectId, task);
  }

  async function analyzeScript() {
    const projectId = activeProjectId;
    const scriptSnapshot = script.trim();
    if (!scriptSnapshot) {
      setError("请先上传或粘贴剧本");
      return;
    }
    if (!workspaceKey) {
      setError("项目存储尚未准备完成，请稍后重试");
      return;
    }
    const pendingTask = projects.find((project) => project.id === projectId)?.analysisTask;
    if (pendingTask?.script === scriptSnapshot) {
      void resumeAnalysisTask(projectId, pendingTask);
      setNotice("当前剧本正在识别，将继续恢复任务进度。");
      return;
    }
    setError("");
    setAnalyzingProjects((current) => ({ ...current, [projectId]: true }));
    try {
      await createAndResumeAnalysisTask(projectId, scriptSnapshot);
    } catch (error) {
      if (isCurrentProject(projectId)) setError(error instanceof Error ? error.message : "创建识别任务失败");
    } finally {
      setAnalyzingProjects((current) => {
        const next = { ...current };
        delete next[projectId];
        return next;
      });
    }
    return;
  }

  async function analyzeScriptLegacy() {
    const projectId = activeProjectId;
    const scriptSnapshot = script.trim();
    if (!scriptSnapshot) {
      setError("请先上传或粘贴剧本");
      return;
    }
    const pendingTask = projects.find((project) => project.id === projectId)?.analysisTask;
    if (
      pendingTask?.script === scriptSnapshot &&
      Date.now() - pendingTask.startedAt < ANALYSIS_TASK_TIMEOUT_MS
    ) {
      setNotice("当前剧本正在识别，请稍候");
      return;
    }
    const requestId = `${projectId}:${Date.now()}:${Math.random()}`;
    const startedAt = Date.now();
    analysisRequestIds.current.set(projectId, requestId);
    updateProjectAnalysisTask(projectId, {
      id: `legacy-${requestId}`,
      script: scriptSnapshot,
      startedAt,
      visualMode,
      languageModel,
    });
    setAnalyzingProjects((current) => ({ ...current, [projectId]: true }));
    setError("");
    try {
      const entityResponse = await fetch("/api/ai/extract-character-scenes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: scriptSnapshot, languageModel }),
      });
      const entityData = await entityResponse.json();
      if (!entityResponse.ok)
        throw new Error(entityData.error || "角色场景识别失败");
      if (analysisRequestIds.current.get(projectId) !== requestId) return;
      const fallback = fallbackEntities(scriptSnapshot);
      const nextCharacters: Character[] = (entityData.characters || []).map(
        (item: Partial<Character> & { ageGroup?: string }, index: number) => ({
          id:
            characterSeed.find((seed) => seed.name === item.name)?.id ||
            `character-${index}-${item.name}`,
          name: String(item.name || "未命名角色"),
          gender: String(item.gender || "未知"),
          age: String(item.ageGroup || "未知"),
          characterType: item.characterType === "group" ? "group" : "individual",
          role: "剧本角色",
          description: String(item.description || "请补充角色外观与服装设定。"),
          backstory: String(item.backstory || ""),
          image: characterSeed[index % characterSeed.length].image,
        }),
      );
      const detectedScenes: Scene[] = (entityData.scenes || []).map(
        (item: Partial<Scene>, index: number) => ({
          id:
            sceneSeed.find((seed) => seed.name === item.name)?.id ||
            `scene-${index}-${item.name}`,
          name: String(item.name || "未命名场景"),
          time: "日 / 内",
          description: String(
            item.description || "请补充场景、光线与材质设定。",
          ),
          image: sceneSeed[index % sceneSeed.length].image,
        }),
      );
      const nextProps: Prop[] = (entityData.props || []).map(
        (item: Partial<Prop>, index: number) => ({
          id: `prop-${index}-${item.name || "未命名道具"}`,
          name: String(item.name || "未命名道具"),
          description: String(item.description || "保持道具材质、颜色、尺寸和状态前后一致。"),
          image: "/styles/illustration/02.jpg",
          style: DEFAULT_IMAGE_STYLE,
        }),
      );
      const sourceCharacters = nextCharacters.length
        ? nextCharacters
        : fallback.characters;
      const sourceScenes = mergeScenesWithScriptAssets(
        scriptSnapshot,
        detectedScenes.length ? detectedScenes : fallback.scenes,
      );
      // 重新识别剧本时保留用户已编辑或已生成参考图的同名道具，避免资产被覆盖。
      const sourceProps = Array.from(
        new Map(
          [...props, ...(nextProps.length ? nextProps : fallback.props)].map((prop) => [prop.name, prop]),
        ).values(),
      );
      const nextShots = scriptShotsFromText(
        scriptSnapshot,
        sourceCharacters,
        sourceScenes,
        visualMode,
        sourceProps,
      );
      let enrichedShots = nextShots;
      let cameraDescriptionReady = false;
      if (nextShots.length) {
        try {
          const storyboardResponse = await fetch(
            "/api/ai/generate-storyboard",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                script: scriptSnapshot,
                sceneNames: sourceScenes.map((scene) => scene.name),
                sceneCatalog: sourceScenes.map((scene) => ({
                  name: scene.name,
                  description: scene.description,
                })),
                characterNames: sourceCharacters.map(
                  (character) => character.name,
                ),
                propNames: sourceProps.map((prop) => prop.name),
                // 15 秒只是单行上限，具体时长由 AI 根据对白、动作和反应估算。
                maxDurationSec: 15,
                visualMode,
                languageModel,
              }),
            },
          );
          const storyboardData = (await storyboardResponse.json()) as {
            shots?: GeneratedStoryboardShot[];
          };
          const generatedShots = Array.isArray(storyboardData.shots)
            ? storyboardData.shots
            : [];
          if (storyboardResponse.ok && generatedShots.length) {
            // 优先按剧本片段匹配，匹配不到时再按镜头顺序对应，避免剧情内容被大模型改写。
            enrichedShots = nextShots.map((shot) => {
              const matchedByScene = generatedShots.find(
                (item) => generatedMatchesShot(item, shot),
              );
              if (matchedByScene) {
                const camera = generatedCameraDescription(matchedByScene);
                if (camera) cameraDescriptionReady = true;
                const sceneName = sourceScenes.find((scene) => scene.id === primarySceneId(shot))?.name || "未命名场景";
                const generatedDuration = Number(matchedByScene.durationSec);
                const shotDuration = Number.isFinite(generatedDuration)
                  ? Math.max(4, Math.min(15, Math.round(generatedDuration)))
                  : shot.duration;
                const fallbackScene = {
                  episodeNo: Number(shot.sceneNo.split("-")[0]) || 1,
                  episodeId: `E${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(3, "0")}`,
                  scriptSceneId: `E${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(3, "0")}-${shot.sceneNo}`,
                  sortKey: `${String(Number(shot.sceneNo.split("-")[0]) || 1).padStart(4, "0")}:${shot.sceneNo}`,
                  formatMode: "compat" as const,
                  sceneNo: shot.sceneNo,
                  shotIndex: shot.shotIndex,
                  shotCount: shot.shotCount,
                  time: shot.time,
                  sceneName,
                  sceneNames: shot.sceneIds.map((id) => sourceScenes.find((scene) => scene.id === id)?.name || "").filter(Boolean),
                  sourceText: shot.story,
                  characterNames: shot.characterIds
                    .map((id) => sourceCharacters.find((character) => character.id === id)?.name || "")
                    .filter(Boolean),
                  dialogueSegments: shot.dialogueSegments || [],
                  beats: [],
                  estimatedDurationSec: shotDuration,
                };
                const fallbackPrompt = buildAutoStoryboardPrompt(fallbackScene, shotDuration, visualMode);
                const names = matchedByScene.characterNames?.length ? matchedByScene.characterNames : fallbackScene.characterNames;
                const characterIds = Array.from(new Set([
                  ...shot.characterIds,
                  ...names.flatMap((name) => sourceCharacters.filter((character) => character.name === name).map((character) => character.id)),
                ]));
                return {
                  ...shot,
                  characterIds,
                  story: matchedByScene.sourceText || shot.story,
                  prompt: matchedByScene.prompt || fallbackPrompt.prompt,
                  camera,
                  // 时长由 AI 结合当前剧情估算，前端只负责限制在视频接口支持的 4-15 秒范围内。
                  duration: shotDuration,
                  subshots: matchedByScene.subshots || fallbackPrompt.subshots,
                  dialogueSegments: matchedByScene.dialogueSegments || shot.dialogueSegments || [],
                };
              }
              // 新分析结果必须能按 beatIds 精确定位，无法定位时保留本地单镜头结果。
              return shot;
            });
          }
        } catch {
          // 镜头补充失败时保留本地分镜，用户仍可手动填写镜头描述。
        }
      }
      if (analysisRequestIds.current.get(projectId) !== requestId) return;
      const resultShots = enrichedShots.length ? enrichedShots : nextShots;
      commitProjectAnalysis(
        projectId,
        sourceCharacters,
        sourceScenes,
        sourceProps,
        resultShots,
      );
      if (!isCurrentProject(projectId)) return;
      setNotice(
        `识别完成：${sourceCharacters.length} 个角色、${sourceScenes.length} 个场景、${resultShots.length} 个分镜${cameraDescriptionReady ? "，镜头描述已由语言模型补充" : ""}`,
      );
      setTab("storyboard");
    } catch (analyzeError) {
      if (analysisRequestIds.current.get(projectId) !== requestId) return;
      const fallback = fallbackEntities(scriptSnapshot);
      const fallbackShotsResult = fallbackShots(
        scriptSnapshot,
        fallback.characters,
        fallback.scenes,
        visualMode,
      );
      commitProjectAnalysis(
        projectId,
        fallback.characters,
        fallback.scenes,
        fallback.props,
        fallbackShotsResult,
      );
      if (isCurrentProject(projectId)) {
        setNotice("AI 服务暂不可用，已用本地规则完成基础识别，可继续编辑");
        setError(
          analyzeError instanceof Error ? analyzeError.message : "AI 识别失败",
        );
      }
    } finally {
      if (analysisRequestIds.current.get(projectId) === requestId) {
        analysisRequestIds.current.delete(projectId);
        updateProjectAnalysisTask(projectId, undefined, startedAt);
        setAnalyzingProjects((current) => {
          const next = { ...current };
          delete next[projectId];
          return next;
        });
      }
    }
  }

  function updateProjectShot(
    projectId: string,
    id: string,
    patch: Partial<Shot>,
  ) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              shots: project.shots.map((shot) =>
                shot.id === id ? { ...shot, ...patch } : shot,
              ),
              updatedAt: new Date().toISOString(),
            }
          : project,
      ),
    );
    if (!isCurrentProject(projectId)) return;
    setShots((current) =>
      current.map((shot) => (shot.id === id ? { ...shot, ...patch } : shot)),
    );
  }

  function updateShot(id: string, patch: Partial<Shot>) {
    updateProjectShot(activeProjectIdRef.current, id, patch);
  }

  function hasPreviousShot(shot: Shot, shotList = shots) {
    return shotList.some(
      (item) => item.sceneNo === shot.sceneNo && item.number < shot.number,
    );
  }

  function toggleInheritPreviousShot() {
    const nextValue = !inheritPreviousShot;
    setInheritPreviousShot(nextValue);
    setShots((current) =>
      current.map((shot) => ({
        ...shot,
        continuity: nextValue && hasPreviousShot(shot, current),
      })),
    );
  }

  function addShot() {
    const lastShot = shots[shots.length - 1];
    const sceneNo = lastShot?.sceneNo || "1-1";
    const scene = lastShot ? sceneMap.get(primarySceneId(lastShot)) : scenes[0];
    const nextNumber = shots.length + 1;
    setShots((current) => [
      ...current,
      {
        id: `shot-manual-${Date.now()}`,
        number: nextNumber,
        sceneNo,
        time: scene?.time || "日 / 内",
        sceneId: scene?.id || "",
        sceneIds: scene?.id ? [scene.id] : [],
        characterIds: [],
        propIds: [],
        duration: 8,
        continuity: false,
        story: "",
        camera: "",
        prompt: "",
        subshots: [],
        dialogueSegments: [],
        status: "idle",
        videoUrl: "",
        error: "",
      },
    ]);
  }

  function promptForShot(shot: Shot) {
    const shotScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
    const scene = shotScenes[0];
    const cast = shot.characterIds
      .map((id) => characterMap.get(id))
      .filter(Boolean) as Character[];
    const characterPrompt = cast
      .map(
        (item) =>
          `${item.name}：${item.description}。视觉风格：${stylePromptFor(item.style)}`,
      )
      .join("；");
    const propPrompt = shot.propIds
      .map((id) => propMap.get(id))
      .filter(Boolean)
      .map((prop) => `${prop!.name}：${prop!.description}`)
      .join("；");
    const promptBody = compactStoryboardPrompt(shot.prompt?.trim() || [
      shot.story,
      shot.camera ? `镜头补充：${shot.camera}` : "",
    ].filter(Boolean).join("\n"));
    const visualModePrompt = visualMode === "anime"
      ? "二维动漫表现，清晰线稿、赛璐璐光影、稳定角色比例，强调表情、眨眼、口型、发丝和衣物的有限动画，避免真人皮肤和摄影质感。"
      : "电影化视频表现，保持角色形象、服装、空间和光影连续。";
    return [
      `场景基础信息：${shot.time}，${shotScenes.map((item) => item.name).join("、") || "未命名场景"}`,
      `场景环境：${shotScenes.map((item) => `${item.name}：${item.description}`).join("；") || "保持当前环境连续"}`,
      `主要角色资料：${characterPrompt || "根据剧情安排角色出镜"}`,
      `固定道具资料：${propPrompt || "根据当前分镜剧情保持必要道具连续"}`,
      `视觉风格：${stylePromptFor(scene?.style)}。${visualModePrompt}`,
      shot.continuity
        ? "镜头连续性：严格承接上一镜尾帧，保持人物、道具、空间关系、光影、视线和动作方向连续。"
        : "镜头关系：本镜独立建立首帧，但保持角色和场景设定稳定。",
      "分镜正文：",
      promptBody,
      AUTO_DIALOGUE_SUBTITLE_RULE,
    ].filter(Boolean).join("\n");
  }

  function extractShotDialogue(story: string, segments?: AutoDialogueSegment[]): string {
    if (segments?.length) return segments.map((segment) => segment.text).join(" ").trim();
    const lines = story
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const dialogue: string[] = [];
    for (const line of lines) {
      if (/^出场人物\s*[：:]/.test(line)) continue;
      const colonIndex = Math.max(line.lastIndexOf("："), line.lastIndexOf(":"));
      if (colonIndex < 0) continue;
      const text = line.slice(colonIndex + 1).trim();
      if (text && !/^[/（(]/.test(text)) dialogue.push(text);
    }
    return dialogue.join(" ").replace(/[“”「」『』]/g, "").trim();
  }

  function projectShotsFor(projectId: string): Shot[] {
    if (isCurrentProject(projectId)) return shots;
    return projects.find((project) => project.id === projectId)?.shots || [];
  }

  function patchShotAudioVariant(
    projectId: string,
    shotId: string,
    language: string,
    patch: Partial<AutoAudioVariant>,
  ) {
    const current = projectShotsFor(projectId).find((item) => item.id === shotId);
    const currentVariant = audioVariantFor(current || ({ id: shotId } as Shot), language);
    const nextVariant: AutoAudioVariant = { ...(currentVariant || {}), ...patch, language };
    const variants = { ...(current?.audioVariants || {}), [language]: nextVariant };
    const legacy = language === "zh-CN"
      ? {
          audioUrl: nextVariant.audioUrl,
          audioTaskId: nextVariant.audioTaskId,
          audioStatus: nextVariant.audioStatus,
          finalVideoUrl: nextVariant.finalVideoUrl,
          lipSyncStatus: nextVariant.lipSyncStatus,
          audioError: nextVariant.audioError,
        }
      : {};
    updateProjectShot(projectId, shotId, { audioVariants: variants, ...legacy });
  }

  function previousShotFor(projectId: string, shot: Shot): Shot | undefined {
    return projectShotsFor(projectId)
      .filter((item) => item.sceneNo === shot.sceneNo && item.number < shot.number)
      .sort((a, b) => b.number - a.number)[0];
  }

  async function ensureShotLastFrame(projectId: string, shot: Shot, videoUrl: string): Promise<string> {
    const key = videoTaskKey(projectId, shot.id);
    const cached = videoEndFrames.current.get(key) || shot.lastFrameUrl;
    if (cached) {
      videoEndFrames.current.set(key, cached);
      return cached;
    }
    const frame = await captureVideoLastFrame(videoUrl, `auto_${projectId}_${shot.id}_last.jpg`);
    videoEndFrames.current.set(key, frame);
    updateProjectShot(projectId, shot.id, { lastFrameUrl: frame });
    return frame;
  }

  async function pollAutoAudio(taskId: string): Promise<string> {
    const deadline = Date.now() + AUDIO_POLL_MAX_DURATION_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, AUDIO_POLL_INTERVAL_MS));
      if (Date.now() >= deadline) break;
      const response = await fetch("/api/auto/audio/tts/result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "TTS 状态查询失败");
      if (data.status === "failed") throw new Error(data.error || "TTS 生成失败");
      if (data.status === "ready" && typeof data.audioUrl === "string") return data.audioUrl;
    }
    throw new Error("AUDIO_POLL_TIMEOUT");
  }

  async function pollAutoLipSync(taskId: string): Promise<string> {
    const deadline = Date.now() + AUDIO_POLL_MAX_DURATION_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, AUDIO_POLL_INTERVAL_MS));
      if (Date.now() >= deadline) break;
      const response = await fetch("/api/auto/video/lipsync/result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "口型同步状态查询失败");
      if (data.status === "failed") throw new Error(data.error || "口型同步失败");
      if (data.status === "ready" && typeof data.videoUrl === "string") return data.videoUrl;
    }
    throw new Error("AUDIO_POLL_TIMEOUT");
  }

  async function finishShotAudio(projectId: string, shot: Shot, videoUrl: string, audioUrl: string): Promise<string> {
    if (!audioProcessingEnabledRef.current) return videoUrl;
    updateProjectShot(projectId, shot.id, { audioUrl, audioTaskId: undefined, audioStatus: "ready", audioError: "" });
    const lipSyncResponse = await fetch("/api/auto/video/lipsync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videoUrl, audioUrl }),
    });
    const lipSyncData = await lipSyncResponse.json().catch(() => ({}));
    let finalVideoUrl = "";
    let lipSyncReady = false;
    if (lipSyncResponse.ok && lipSyncData.ok && lipSyncData.status === "ready" && typeof lipSyncData.videoUrl === "string") {
      finalVideoUrl = String(lipSyncData.videoUrl);
      lipSyncReady = true;
    } else if (lipSyncResponse.ok && lipSyncData.ok && lipSyncData.status === "queued" && typeof lipSyncData.taskId === "string") {
      updateProjectShot(projectId, shot.id, { lipSyncStatus: "processing" });
      try {
        finalVideoUrl = await pollAutoLipSync(String(lipSyncData.taskId));
        lipSyncReady = true;
      } catch (error) {
        if (error instanceof Error && error.message === "AUDIO_POLL_TIMEOUT") {
          updateProjectShot(projectId, shot.id, { lipSyncStatus: "processing", audioError: "口型同步任务仍在后台处理，可稍后刷新页面继续" });
          return videoUrl;
        }
        updateProjectShot(projectId, shot.id, { lipSyncStatus: "failed", audioError: error instanceof Error ? error.message : "口型同步失败" });
      }
    }
    if (!finalVideoUrl) {
      // 口型同步不可用时仍合成对白音频，避免视频完全没有声音。
      updateProjectShot(projectId, shot.id, { lipSyncStatus: "skipped" });
      const mixResponse = await fetch("/api/auto/audio/mix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoUrl, audioUrl }),
      });
      const mixData = await mixResponse.json().catch(() => ({}));
      if (!mixResponse.ok || !mixData.ok || typeof mixData.videoUrl !== "string") throw new Error(mixData.error || "音频合成失败");
      finalVideoUrl = String(mixData.videoUrl);
    }
    updateProjectShot(projectId, shot.id, { finalVideoUrl, lipSyncStatus: lipSyncReady ? "ready" : "skipped" });
    if (isCurrentProject(projectId)) setNotice(lipSyncReady ? "视频已完成配音和口型同步" : "视频已合成对白音频，口型同步未完成");
    return finalVideoUrl;
  }

  async function finalizeShotAudio(projectId: string, shot: Shot, videoUrl: string) {
    if (!audioProcessingEnabledRef.current) return videoUrl;
    const dialogue = extractShotDialogue(shot.story);
    if (!dialogue) return videoUrl;
    const key = videoTaskKey(projectId, shot.id);
    if (audioFinalizing.current.has(key)) return shot.finalVideoUrl || videoUrl;
    audioFinalizing.current.add(key);
    updateProjectShot(projectId, shot.id, { audioStatus: "processing", audioError: "" });
    try {
      const ttsResponse = await fetch("/api/auto/audio/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: dialogue, language: "zh-CN" }),
      });
      const ttsData = await ttsResponse.json().catch(() => ({}));
      if (!ttsResponse.ok || !ttsData.ok) throw new Error(ttsData.error || "TTS 配音失败");
      let audioUrl = typeof ttsData.audioUrl === "string" ? String(ttsData.audioUrl) : "";
      if (!audioUrl && ttsData.status === "queued" && typeof ttsData.taskId === "string") {
        updateProjectShot(projectId, shot.id, { audioTaskId: String(ttsData.taskId), audioStatus: "processing" });
        audioUrl = await pollAutoAudio(String(ttsData.taskId));
      }
      if (!audioUrl) throw new Error("TTS 未返回音频任务或音频地址");
      return await finishShotAudio(projectId, shot, videoUrl, audioUrl);
    } catch (audioError) {
      const message = audioError instanceof Error ? audioError.message : "音频处理失败";
      if (message === "AUDIO_POLL_TIMEOUT") {
        updateProjectShot(projectId, shot.id, { audioStatus: "processing", audioError: "TTS 任务仍在后台处理，可稍后刷新页面继续" });
      } else {
        updateProjectShot(projectId, shot.id, { audioStatus: "failed", lipSyncStatus: "failed", audioError: message });
        if (isCurrentProject(projectId)) setNotice(`视频已生成，但配音处理失败：${message}`);
      }
      return videoUrl;
    } finally {
      audioFinalizing.current.delete(key);
    }
  }

  async function resumeShotAudio(projectId: string, shot: Shot) {
    if (!shot.audioTaskId || !shot.videoUrl) return;
    const key = videoTaskKey(projectId, shot.id);
    if (audioFinalizing.current.has(key)) return;
    audioFinalizing.current.add(key);
    try {
      const audioUrl = await pollAutoAudio(shot.audioTaskId);
      await finishShotAudio(projectId, shot, shot.videoUrl, audioUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : "TTS 任务查询失败";
      updateProjectShot(projectId, shot.id, { audioStatus: message === "AUDIO_POLL_TIMEOUT" ? "processing" : "failed", audioError: message });
    } finally {
      audioFinalizing.current.delete(key);
    }
  }

  async function legacyFinalizeShotAudioWithCharacters(projectId: string, shot: Shot, videoUrl: string) {
    if (!audioProcessingEnabledRef.current) return videoUrl;
    const segments = shot.dialogueSegments?.length
      ? shot.dialogueSegments
      : extractShotDialogue(shot.story).split(/\s+/).filter(Boolean).map((text) => ({ characterName: "", text, startSec: 0, endSec: 0 }));
    if (!segments.length) return videoUrl;
    const key = videoTaskKey(projectId, shot.id);
    if (audioFinalizing.current.has(key)) return shot.finalVideoUrl || videoUrl;
    audioFinalizing.current.add(key);
    updateProjectShot(projectId, shot.id, { audioStatus: "processing", audioError: "" });
    try {
      const audioUrls: string[] = [];
      const voiceAssets = new Map<string, Character["voiceAsset"]>();
      for (const segment of segments) {
        const character = charactersRef.current.find((item) =>
          item.name === segment.characterName
          || (segment.characterName && segment.characterName.includes(item.name))
          || (segment.characterName && item.name.includes(segment.characterName)),
        );
        const voiceAsset = character ? voiceAssets.get(character.id) || character.voiceAsset : undefined;
        const response = await fetch("/api/auto/audio/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: segment.text,
            language: "zh-CN",
            characterId: character?.id,
            voiceId: voiceAsset?.voiceId,
            referenceAudioUrl: voiceAsset?.referenceAudioUrl,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.error || "TTS 配音失败");
        let audioUrl = typeof data.audioUrl === "string" ? data.audioUrl : "";
        if (!audioUrl && data.status === "queued" && typeof data.taskId === "string") {
          updateProjectShot(projectId, shot.id, { audioTaskId: data.taskId, audioStatus: "processing" });
          audioUrl = await pollAutoAudio(data.taskId);
        }
        if (!audioUrl) throw new Error("TTS 未返回音频任务或音频地址");
        audioUrls.push(audioUrl);
        if (character && !voiceAsset?.referenceAudioUrl && !voiceAsset?.voiceId) {
          const nextVoiceAsset: AutoVoiceAsset = {
            provider: "auto-tts",
            referenceAudioUrl: audioUrl,
            status: "ready",
          };
          voiceAssets.set(character.id, nextVoiceAsset);
          // 先更新引用再更新 React 状态，保证同一批次的下一镜立即复用新音色。
          charactersRef.current = charactersRef.current.map((item) =>
            item.id === character.id ? { ...item, voiceAsset: nextVoiceAsset } : item,
          );
          updateCharacterVoice(projectId, character.id, nextVoiceAsset);
        }
      }
      let composedAudio = audioUrls[0];
      if (audioUrls.length > 1) {
        const composeResponse = await fetch("/api/auto/audio/compose", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audioUrls }),
        });
        const composeData = await composeResponse.json().catch(() => ({}));
        if (!composeResponse.ok || !composeData.ok || typeof composeData.audioUrl !== "string") throw new Error(composeData.error || "多角色音频拼接失败");
        composedAudio = composeData.audioUrl;
      }
      return await finishShotAudio(projectId, shot, videoUrl, composedAudio);
    } catch (audioError) {
      const message = audioError instanceof Error ? audioError.message : "音频处理失败";
      updateProjectShot(projectId, shot.id, { audioStatus: "failed", lipSyncStatus: "failed", audioError: message });
      if (isCurrentProject(projectId)) setNotice(`视频已生成，但配音处理失败：${message}`);
      return videoUrl;
    } finally {
      audioFinalizing.current.delete(key);
    }
  }

  function dialogueSegmentsForShot(shot: Shot): AutoDialogueSegment[] {
    if (shot.dialogueSegments?.length) return shot.dialogueSegments;
    const text = extractShotDialogue(shot.story);
    return text ? [{ characterName: "", text, startSec: 0, endSec: Math.max(1, shot.duration) }] : [];
  }

  async function translateAudioShots(language: string, targetShots: Shot[]): Promise<Map<string, AutoDialogueSegment[]>> {
    const source = targetShots.map((shot) => ({
      shotId: shot.id,
      segments: dialogueSegmentsForShot(shot).map((segment, index) => ({
        id: `${shot.id}-${index}`,
        characterName: segment.characterName,
        text: segment.text,
        startSec: segment.startSec,
        endSec: segment.endSec,
      })),
    })).filter((shot) => shot.segments.length > 0);
    const result = new Map<string, AutoDialogueSegment[]>();
    if (!source.length) return result;
    if (language.toLowerCase() === "zh-cn") {
      targetShots.forEach((shot) => result.set(shot.id, dialogueSegmentsForShot(shot)));
      return result;
    }
    const response = await fetch("/api/auto/audio/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, languageModel, shots: source }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok || !Array.isArray(data.shots)) {
      throw new Error(data.error || "对白翻译失败");
    }
    const sourceMap = new Map(source.map((shot) => [shot.shotId, shot]));
    for (const translatedShot of data.shots) {
      const originalShot = sourceMap.get(translatedShot.shotId);
      if (!originalShot || !Array.isArray(translatedShot.segments)) continue;
      const originalSegments = new Map(originalShot.segments.map((segment) => [segment.id, segment]));
      const translated = translatedShot.segments.map((segment: { id?: string; text?: string }) => {
        const original = segment.id ? originalSegments.get(segment.id) : undefined;
        return original && typeof segment.text === "string" && segment.text.trim()
          ? {
              characterName: original.characterName,
              text: segment.text.trim(),
              startSec: Number(original.startSec) || 0,
              endSec: Number(original.endSec) || 0,
            }
          : null;
      }).filter((segment: AutoDialogueSegment | null): segment is AutoDialogueSegment => Boolean(segment));
      if (translated.length === originalShot.segments.length) result.set(translatedShot.shotId, translated);
    }
    if (result.size !== source.length) throw new Error("翻译结果缺少部分镜头，请重试");
    return result;
  }

  async function finishShotAudioVariant(
    projectId: string,
    shot: Shot,
    videoUrl: string,
    audioUrl: string,
    language: string,
  ): Promise<string> {
    patchShotAudioVariant(projectId, shot.id, language, {
      audioUrl,
      audioTaskId: undefined,
      audioStatus: "ready",
      audioError: "",
      sourceVideoUrl: videoUrl,
    });
    const lipSyncResponse = await fetch("/api/auto/video/lipsync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videoUrl, audioUrl }),
    });
    const lipSyncData = await lipSyncResponse.json().catch(() => ({}));
    let finalVideoUrl = "";
    let lipSyncReady = false;
    if (lipSyncResponse.ok && lipSyncData.ok && lipSyncData.status === "ready" && typeof lipSyncData.videoUrl === "string") {
      finalVideoUrl = String(lipSyncData.videoUrl);
      lipSyncReady = true;
    } else if (lipSyncResponse.ok && lipSyncData.ok && lipSyncData.status === "queued" && typeof lipSyncData.taskId === "string") {
      patchShotAudioVariant(projectId, shot.id, language, { lipSyncStatus: "processing" });
      try {
        finalVideoUrl = await pollAutoLipSync(String(lipSyncData.taskId));
        lipSyncReady = true;
      } catch (error) {
        if (error instanceof Error && error.message === "AUDIO_POLL_TIMEOUT") {
          patchShotAudioVariant(projectId, shot.id, language, { lipSyncStatus: "processing", audioError: "口型同步任务仍在后台处理，可稍后刷新页面继续" });
          return videoUrl;
        }
        patchShotAudioVariant(projectId, shot.id, language, { lipSyncStatus: "failed", audioError: error instanceof Error ? error.message : "口型同步失败" });
      }
    }
    if (!finalVideoUrl) {
      patchShotAudioVariant(projectId, shot.id, language, { lipSyncStatus: "skipped" });
      const mixResponse = await fetch("/api/auto/audio/mix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoUrl, audioUrl }),
      });
      const mixData = await mixResponse.json().catch(() => ({}));
      if (!mixResponse.ok || !mixData.ok || typeof mixData.videoUrl !== "string") throw new Error(mixData.error || "音频合成失败");
      finalVideoUrl = String(mixData.videoUrl);
    }
    patchShotAudioVariant(projectId, shot.id, language, {
      finalVideoUrl,
      lipSyncStatus: lipSyncReady ? "ready" : "skipped",
      sourceVideoUrl: videoUrl,
    });
    if (isCurrentProject(projectId)) setNotice(lipSyncReady ? "视频已完成配音和口型同步" : "视频已合成对白音频，口型同步未完成");
    return finalVideoUrl;
  }

  async function finalizeShotAudioWithCharacters(
    projectId: string,
    shot: Shot,
    videoUrl: string,
    language = audioLanguageRef.current,
    providedSegments?: AutoDialogueSegment[],
  ) {
    const targetLanguage = normalizeAutoAudioLanguage(language);
    const sourceSegments = dialogueSegmentsForShot(shot);
    if (!sourceSegments.length) return videoUrl;
    const hash = sourceDialogueHash(sourceSegments);
    const existing = audioVariantFor(shot, targetLanguage);
    if (existing?.sourceDialogueHash === hash && existing.sourceVideoUrl === videoUrl && existing.finalVideoUrl) return existing.finalVideoUrl;
    const key = `${videoTaskKey(projectId, shot.id)}:${targetLanguage}`;
    if (audioFinalizing.current.has(key)) return existing?.finalVideoUrl || videoUrl;
    audioFinalizing.current.add(key);
    patchShotAudioVariant(projectId, shot.id, targetLanguage, {
      sourceDialogueHash: hash,
      translatedSegments: providedSegments || existing?.translatedSegments,
      audioStatus: "processing",
      audioTaskId: undefined,
      audioError: "",
      finalVideoUrl: undefined,
      lipSyncStatus: undefined,
    });
    try {
      const translatedSegments = providedSegments
        || (existing?.sourceDialogueHash === hash ? existing.translatedSegments : undefined)
        || (await translateAudioShots(targetLanguage, [shot])).get(shot.id)
        || sourceSegments;
      patchShotAudioVariant(projectId, shot.id, targetLanguage, { translatedSegments, sourceDialogueHash: hash });
      if (existing?.sourceDialogueHash === hash && existing.audioUrl) {
        return await finishShotAudioVariant(projectId, shot, videoUrl, existing.audioUrl, targetLanguage);
      }

      const audioUrls: string[] = [];
      const voiceAssets = new Map<string, AutoVoiceAsset | undefined>();
      for (const segment of translatedSegments) {
        const character = charactersRef.current.find((item) =>
          item.name === segment.characterName
          || (segment.characterName && segment.characterName.includes(item.name))
          || (segment.characterName && item.name.includes(segment.characterName)),
        );
        const voiceAsset = character
          ? voiceAssets.get(character.id) || character.voiceAssets?.[targetLanguage] || (targetLanguage === "zh-CN" ? character.voiceAsset : undefined)
          : undefined;
        if (targetLanguage !== "zh-CN" && segment.characterName.trim() && !voiceAsset?.voiceId?.trim() && !voiceAsset?.referenceAudioUrl?.trim()) {
          throw new Error(`角色“${segment.characterName}”尚未配置 ${targetLanguage} 音色，请先在角色设置中填写 Voice ID 或上传参考音频`);
        }
        const response = await fetch("/api/auto/audio/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: segment.text,
            language: targetLanguage,
            characterId: character?.id,
            voiceId: voiceAsset?.voiceId,
            referenceAudioUrl: voiceAsset?.referenceAudioUrl,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) throw new Error(data.error || "TTS 配音失败");
        let audioUrl = typeof data.audioUrl === "string" ? data.audioUrl : "";
        if (!audioUrl && data.status === "queued" && typeof data.taskId === "string") {
          patchShotAudioVariant(projectId, shot.id, targetLanguage, { audioTaskId: data.taskId, audioStatus: "processing" });
          audioUrl = await pollAutoAudio(data.taskId);
        }
        if (!audioUrl) throw new Error("TTS 未返回音频任务或音频地址");
        audioUrls.push(audioUrl);
        if (character && !voiceAsset?.referenceAudioUrl && !voiceAsset?.voiceId) {
          const nextVoiceAsset: AutoVoiceAsset = { provider: "auto-tts", referenceAudioUrl: audioUrl, status: "ready" };
          voiceAssets.set(character.id, nextVoiceAsset);
          charactersRef.current = charactersRef.current.map((item) => item.id === character.id
            ? { ...item, voiceAssets: { ...(item.voiceAssets || {}), [targetLanguage]: nextVoiceAsset }, ...(targetLanguage === "zh-CN" ? { voiceAsset: nextVoiceAsset } : {}) }
            : item);
          updateCharacterVoice(projectId, character.id, nextVoiceAsset, targetLanguage);
        }
      }
      let composedAudio = audioUrls[0];
      if (audioUrls.length > 1) {
        const composeResponse = await fetch("/api/auto/audio/compose", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audioUrls }),
        });
        const composeData = await composeResponse.json().catch(() => ({}));
        if (!composeResponse.ok || !composeData.ok || typeof composeData.audioUrl !== "string") throw new Error(composeData.error || "多角色音频拼接失败");
        composedAudio = composeData.audioUrl;
      }
      return await finishShotAudioVariant(projectId, shot, videoUrl, composedAudio, targetLanguage);
    } catch (audioError) {
      const message = audioError instanceof Error ? audioError.message : "音频处理失败";
      patchShotAudioVariant(projectId, shot.id, targetLanguage, { audioStatus: "failed", lipSyncStatus: "failed", audioError: message });
      if (isCurrentProject(projectId)) setNotice(`视频已生成，但配音处理失败：${message}`);
      return videoUrl;
    } finally {
      audioFinalizing.current.delete(key);
    }
  }

  async function resumeShotAudioForLanguage(projectId: string, shot: Shot, language: string) {
    const variant = audioVariantFor(shot, language);
    const taskId = variant?.audioTaskId || (language === "zh-CN" ? shot.audioTaskId : undefined);
    if (!taskId || !shot.videoUrl) return;
    const key = `${videoTaskKey(projectId, shot.id)}:${language}`;
    if (audioFinalizing.current.has(key)) return;
    audioFinalizing.current.add(key);
    try {
      const audioUrl = await pollAutoAudio(taskId);
      await finishShotAudioVariant(projectId, shot, shot.videoUrl, audioUrl, language);
    } catch (error) {
      const message = error instanceof Error ? error.message : "TTS 任务查询失败";
      patchShotAudioVariant(projectId, shot.id, language, { audioStatus: message === "AUDIO_POLL_TIMEOUT" ? "processing" : "failed", audioError: message });
    } finally {
      audioFinalizing.current.delete(key);
    }
  }

  async function generateAudioForLanguage(language = audioLanguageRef.current) {
    if (audioBatchRunning) return;
    const projectId = activeProjectIdRef.current;
    const targets = projectShotsFor(projectId).filter((shot) => shot.status === "ready" && shot.videoUrl && dialogueSegmentsForShot(shot).length);
    if (!targets.length) {
      setNotice("没有可生成配音的已完成分镜");
      return;
    }
    setAudioBatchRunning(true);
    setAudioProcessingEnabled(true);
    audioProcessingEnabledRef.current = true;
    try {
      const translations = await translateAudioShots(language, targets);
      for (const shot of targets) {
        await finalizeShotAudioWithCharacters(projectId, shot, shot.videoUrl, language, translations.get(shot.id));
      }
      setNotice(`已完成 ${language} 配音版本生成`);
    } catch (audioError) {
      setNotice(audioError instanceof Error ? audioError.message : "多语言配音失败");
    } finally {
      setAudioBatchRunning(false);
    }
  }

  finalizeShotAudioRef.current = finalizeShotAudioWithCharacters;

  useEffect(() => {
    if (!projectsHydrated || !remoteHydrated) return;
    // 关闭开关时不恢复或补提交任何 TTS、音频合成和口型同步任务。
    if (!audioProcessingEnabled) return;
    // 页面刷新后，已提交的 TTS 任务继续查询；没有任务记录的镜头才重新提交。
    shots.forEach((shot) => {
      if (shot.status !== "ready" || !shot.videoUrl) return;
      const pendingLanguages = Object.entries(shot.audioVariants || {})
        .filter(([, variant]) => variant.audioTaskId && variant.audioStatus === "processing")
        .map(([language]) => language);
      if (shot.audioTaskId && shot.audioStatus === "processing" && !pendingLanguages.includes("zh-CN")) {
        pendingLanguages.push("zh-CN");
      }
      pendingLanguages.forEach((language) => {
        void resumeShotAudioForLanguage(activeProjectIdRef.current, shot, language);
      });
      if (audioProcessingEnabled && audioLanguageRef.current === "zh-CN" && !pendingLanguages.length && !audioVariantFor(shot, "zh-CN")?.audioStatus && extractShotDialogue(shot.story)) {
        void finalizeShotAudioRef.current?.(activeProjectIdRef.current, shot, shot.videoUrl);
      }
    });
  }, [audioProcessingEnabled, projectsHydrated, remoteHydrated, shots]);

  function clearVideoQueue(queueKey: string) {
    setVideoQueues((current) => {
      if (!current[queueKey]) return current;
      const next = { ...current };
      delete next[queueKey];
      return next;
    });
  }

  async function releaseH3VideoMemory() {
    try {
      const response = await fetch("/api/public/h3/video/release-memory", {
        method: "POST",
        cache: "no-store",
      });
      if (!response.ok) throw new Error("H3 模型显存释放失败");
    } catch (error) {
      if (isCurrentProject(activeProjectIdRef.current)) {
        setNotice(
          `H3 视频任务已完成，但模型显存释放失败：${
            error instanceof Error ? error.message : "未知错误"
          }`,
        );
      }
    }
  }

  async function releaseH3VideoMemoryWhenIdle(taskKey: string) {
    activeH3Tasks.current.delete(taskKey);
    if (!activeH3Tasks.current.size) await releaseH3VideoMemory();
  }

  function updateVideoQueue(queueKey: string, value: unknown) {
    if (!value || typeof value !== "object") return;
    const queue = value as Record<string, unknown>;
    const toNumber = (item: unknown): number | null =>
      typeof item === "number" && Number.isFinite(item) ? item : null;
    const position = toNumber(queue.position);
    const ahead = toNumber(queue.ahead);
    const total = toNumber(queue.total) || 0;
    setVideoQueues((current) => ({
      ...current,
      [queueKey]: {
        position,
        ahead,
        total,
        isRunning: queue.isRunning === true,
      },
    }));
  }

  function videoQueueText(queue: VideoQueueInfo | undefined): string {
    if (!queue || queue.position === null) return "队列位置暂不可用";
    const ahead = queue.ahead ?? Math.max(0, queue.position - 1);
    return `当前第 ${queue.position} 位，前面还有 ${ahead} 个${queue.total ? `，共 ${queue.total} 个` : ""}`;
  }

  async function pollVideo(
    projectId: string,
    shotId: string,
    taskId: string,
    provider: ModelKey,
    queueKey: string,
    taskStartedAt: number,
    generationToken: string,
  ): Promise<string> {
    const endpoint =
      provider === "h3"
        ? "/api/public/h3/video/result"
        : provider === "autodl-h3"
          ? "/api/public/autodl/video/result"
          : "/api/seedance/video/result";
    const deadline = taskStartedAt + VIDEO_POLL_MAX_DURATION_MS;
    const taskKey = videoTaskKey(projectId, shotId);
    const controller = new AbortController();
    videoPollControllers.current.set(taskKey, controller);
    try {
      while (Date.now() < deadline) {
        if (videoGenerationTokens.current.get(taskKey) !== generationToken)
          throw new Error("STALE_VIDEO_TASK");
        if (stopped.current.has(taskKey)) throw new Error("TASK_STOPPED");
        await new Promise((resolve) =>
          window.setTimeout(resolve, VIDEO_POLL_INTERVAL_MS),
        );
        if (videoGenerationTokens.current.get(taskKey) !== generationToken)
          throw new Error("STALE_VIDEO_TASK");
        if (stopped.current.has(taskKey)) throw new Error("TASK_STOPPED");
        if (Date.now() >= deadline) break;
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId }),
          signal: controller.signal,
        });
        const data = await parseVideoApiResponse(response);
        if (!response.ok || !data.ok)
          throw new Error(data.error || "查询生成状态失败");
        // 视频结果轮询同时刷新队列信息，让前端显示任务当前排位。
        if (provider === "h3" && data.queue) updateVideoQueue(queueKey, data.queue);
        if (data.status === "failed")
          throw new Error(data.error || "视频生成失败");
        if (data.status === "ready" && data.videoUrl) {
          clearVideoQueue(queueKey);
          return String(data.videoUrl);
        }
        updateProjectShot(projectId, shotId, { status: "processing" });
      }
      throw new Error(VIDEO_POLL_TIMEOUT);
    } finally {
      if (videoPollControllers.current.get(taskKey) === controller)
        videoPollControllers.current.delete(taskKey);
    }
  }

  async function applyVideoTaskResult(
    projectId: string,
    shot: Shot,
    taskId: string,
    provider: ModelKey,
    queueKey: string,
    taskStartedAt: number,
    generationToken: string,
    throwOnFailure = false,
  ) {
    const taskKey = videoTaskKey(projectId, shot.id);
    try {
      const videoUrl = await pollVideo(
        projectId,
        shot.id,
        taskId,
        provider,
        queueKey,
        taskStartedAt,
        generationToken,
      );
      if (
        videoGenerationTokens.current.get(taskKey) !== generationToken ||
        stopped.current.has(taskKey)
      )
        return;
      clearVideoQueue(queueKey);
      updateProjectShot(projectId, shot.id, {
        status: "ready",
        videoUrl,
        error: "",
        taskId: undefined,
        provider: undefined,
        taskStartedAt: undefined,
      });
      try {
        await ensureShotLastFrame(projectId, { ...shot, videoUrl }, videoUrl);
      } catch (frameError) {
        // 尾帧提取失败不影响当前视频，但连续镜头会提示用户重新生成或手动补帧。
        if (isCurrentProject(projectId)) {
          setNotice(`视频已生成，但尾帧提取失败：${frameError instanceof Error ? frameError.message : "未知错误"}`);
        }
      }
      // 选择非中文语言后，生成视频默认同步生成当前语言配音；中文仍遵循原有 TTS 开关设置。
      const shouldGenerateSelectedAudio = audioProcessingEnabledRef.current || audioLanguageRef.current !== "zh-CN";
      const finalVideoUrl = shouldGenerateSelectedAudio
        ? await (
            finalizeShotAudioRef.current?.(projectId, { ...shot, videoUrl }, videoUrl)
            || finalizeShotAudio(projectId, { ...shot, videoUrl }, videoUrl)
          )
        : videoUrl;
      if (autoDownload) void downloadUrl(finalVideoUrl, getShotFilename(shot));
      videoRetryCounts.current.delete(taskKey);
    } catch (generationError) {
      if (videoGenerationTokens.current.get(taskKey) !== generationToken) return;
      clearVideoQueue(queueKey);
      if (
        stopped.current.has(taskKey) ||
        (generationError instanceof Error &&
          (generationError.message === "TASK_STOPPED" ||
            generationError.name === "AbortError"))
      ) {
        updateProjectShot(projectId, shot.id, {
          status: "stopped",
          error: "",
          taskId: undefined,
          provider: undefined,
          taskStartedAt: undefined,
        });
      } else if (
        generationError instanceof Error &&
        generationError.message === VIDEO_POLL_TIMEOUT
      ) {
        // 外部任务可能仍在排队，超时只停止前端等待，不把真实任务标记为失败。
        updateProjectShot(projectId, shot.id, {
          status: "processing",
          error: "任务仍在后台生成，可点击“继续查询”获取结果",
        });
        if (isCurrentProject(projectId))
          setNotice("视频任务仍在后台生成，已保留任务，可稍后继续查询");
      } else {
        updateProjectShot(projectId, shot.id, {
          status: "failed",
          error: videoErrorMessage(generationError),
          taskId: undefined,
          provider: undefined,
          taskStartedAt: undefined,
        });
        if (throwOnFailure) throw generationError;
      }
    }
  }

  async function cancelVideoTask(
    projectId: string,
    shotId: string,
    sourceShot?: Pick<Shot, "taskId" | "provider">,
  ) {
    const taskKey = videoTaskKey(projectId, shotId);
    const currentShot = sourceShot || shots.find((shot) => shot.id === shotId);
    const taskId = currentShot?.taskId;
    const provider = currentShot?.provider;
    stopped.current.add(taskKey);
    videoPollControllers.current.get(taskKey)?.abort();
    videoGenerationTokens.current.delete(taskKey);
    generating.current.delete(taskKey);
    videoRetryCounts.current.delete(taskKey);
    // 取消后立即从活动 H3 集合移除，避免批处理一直认为仍有任务占用模型。
    activeH3Tasks.current.delete(taskKey);
    if (taskId && provider === "h3") {
      try {
        const response = await fetch("/api/public/h3/video/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
          throw new Error(data.error || "H3 远端任务取消失败");
        }
      } catch (error) {
        // 远端取消失败时仍停止前端等待，并把原因留给用户排查。
        if (isCurrentProject(projectId)) {
          setNotice(`已停止前端等待，但远端任务取消失败：${error instanceof Error ? error.message : "未知错误"}`);
        }
      }
    }
  }

  async function generateShot(
    shot: Shot,
    projectId = activeProjectIdRef.current,
    options?: { keepH3ModelLoaded?: boolean },
  ) {
    const taskKey = videoTaskKey(projectId, shot.id);
    if (
      generating.current.has(taskKey) ||
      shot.status === "processing" ||
      shot.status === "queued"
    )
      return;
    const assetIssue = videoAssetReadiness(shot);
    if (assetIssue) {
      updateProjectShot(projectId, shot.id, { status: "idle", error: assetIssue });
      if (isCurrentProject(projectId)) setError(assetIssue);
      return;
    }
    const queueKey = taskKey;
    const isH3 = model === "h3";
    const isAutoDL = model === "autodl-h3";
    const keepH3ModelLoaded = options?.keepH3ModelLoaded === true;
    const generationToken = `${Date.now()}-${Math.random()}`;
    videoGenerationTokens.current.set(taskKey, generationToken);
    stopped.current.delete(taskKey);
    generating.current.add(taskKey);
    if (isH3) activeH3Tasks.current.add(taskKey);
    clearVideoQueue(queueKey);
    updateProjectShot(projectId, shot.id, {
      status: "queued",
      error: "",
      taskId: undefined,
      provider: undefined,
      taskStartedAt: undefined,
      // 重新生成视频时清除旧的配音结果，避免关闭音频开关后继续显示旧成片。
      finalVideoUrl: undefined,
      audioUrl: undefined,
      audioTaskId: undefined,
      audioStatus: undefined,
      lipSyncStatus: undefined,
      audioError: undefined,
    });
    try {
      const shotScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
      const scene = shotScenes[0];
      const previousShot = shot.continuity ? previousShotFor(projectId, shot) : undefined;
      let previousFrameUrl = "";
      if (previousShot) {
        // 连续镜头必须先提取上一镜尾帧；失败时停止本镜提交，避免悄悄退化成独立镜头。
        const cachedFrame = videoEndFrames.current.get(videoTaskKey(projectId, previousShot.id)) || previousShot.lastFrameUrl;
        previousFrameUrl = cachedFrame || (previousShot.videoUrl
          ? await ensureShotLastFrame(projectId, previousShot, previousShot.videoUrl)
          : "");
        if (!previousFrameUrl) throw new Error("上一镜尚未生成完成，无法提取连续镜头首帧");
      }
      const cast = shot.characterIds
        .map((id) => characterMap.get(id))
        .filter(Boolean) as Character[];
      const shotProps = shot.propIds
        .map((id) => propMap.get(id))
        .filter(Boolean) as Prop[];
      const referenceSources = [
        previousFrameUrl
          ? { image: previousFrameUrl, label: "上一镜尾帧（本镜首帧）" }
          : null,
        ...shotScenes.filter((item) => Boolean(item.image)).map((item) => ({
          image: item.image,
          label: `场景参考图：${item.name}`,
        })),
        ...cast.map((character) => ({
          image: character.image,
          label: `角色参考图：${character.name}`,
        })),
        ...shotProps.map((prop) => ({
          image: prop.image,
          label: `道具参考图：${prop.name}`,
        })),
      ].filter((item): item is { image: string; label: string } =>
        Boolean(item?.image),
      );
      const referenceImages = (
        await Promise.all(
          referenceSources.map(async (item) => ({
            url: await (isAutoDL
              ? resolveAutoDLReferenceImage(item.image)
              : resolveReferenceImage(item.image)),
            label: item.label,
          })),
        )
      ).filter((item) => Boolean(item.url));
      const videoReferenceImages = isH3 || isAutoDL
        ? referenceImages.slice(0, 9)
        : referenceImages;
      // 明确参考图用途，避免模型把角色设定图的纯色底误认为视频场景。
      const referenceInstructions = videoReferenceImages.length
        ? [
            "参考图使用规则：",
            ...videoReferenceImages.map((item, index) =>
              `${isH3 ? `<Picture ${index + 1}> ` : ""}${item.label}。只提取其中对应的${item.label.startsWith("场景") ? "环境与空间关系" : item.label.startsWith("道具") ? "道具外观、材质、尺寸、颜色和状态" : "人物身份、外貌、服装和动作特征"}。`,
            ),
            "角色参考图中的纯色或白色背景只是参考底色，不属于场景，禁止将其复制为视频背景；视频背景必须以场景描述和场景参考图为准。",
            previousFrameUrl
              ? "上一镜尾帧是本镜头的严格初始画面，必须从该画面自然开始，保持人物身份、服装、位置和光线连续。"
              : "如果没有上一镜尾帧，按当前场景参考图和角色参考图建立新的镜头初始画面。",
          ].join("\n")
        : "";
      const videoPrompt = [promptForShot(shot), referenceInstructions]
        .filter(Boolean)
        .join("\n");
      const h3FirstFrame = videoReferenceImages.find((item) => item.label === "上一镜尾帧（本镜首帧）");
      let optimizedH3Prompt = videoPrompt;
      if (isH3) {
        // H3 提交前统一经过六段式全参考提示词改写，避免原始分镜描述遗漏身份锁定和对白格式。
        const promptResponse = await fetch("/api/ai/optimize-h3-video-prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: videoPrompt,
            durationSec: Math.min(15, shot.duration),
            hasFirstFrame: Boolean(h3FirstFrame),
            references: videoReferenceImages.map((item) => ({
              label: item.label,
              kind: item.label.startsWith("场景") ? "scene" : item.label.startsWith("上一镜") ? "frame" : item.label.startsWith("道具") ? "prop" : "character",
              description: item.label.startsWith("场景")
                ? scene?.description || item.label
                : item.label.startsWith("道具")
                  ? shotProps.find((prop) => item.label.includes(prop.name))?.description || item.label
                : item.label.startsWith("角色")
                  ? cast.find((character) => item.label.includes(character.name))?.description || item.label
                  : "the exact previous-shot composition, identity, clothing, position, and lighting",
            })),
          }),
        });
        const promptData = await promptResponse.json().catch(() => ({}));
        if (!promptResponse.ok || !promptData.ok || typeof promptData.prompt !== "string") {
          throw new Error(promptData.error || "H3 提示词优化失败，未提交视频任务");
        }
        optimizedH3Prompt = String(promptData.prompt);
      }
      const h3ExtraReferences = h3FirstFrame
        ? videoReferenceImages.filter((item) => item !== h3FirstFrame)
        : videoReferenceImages;
      const referenceAudioUrls = cast
        .map((character) => character.voiceAsset?.referenceAudioUrl?.trim())
        .filter((url): url is string => Boolean(url))
        .slice(0, 3);
      const body = isH3
        ? {
            mode: h3FirstFrame && !h3ExtraReferences.length
              ? "image2video-first"
              : h3FirstFrame || h3ExtraReferences.length
                ? "reference2video"
                : "text2video",
            prompt: optimizedH3Prompt,
            duration: Math.min(15, shot.duration),
            videoAspectRatio: ratio,
            resolution: h3Quality,
            workflowProfile: h3WorkflowProfile,
            imageUrl: h3FirstFrame?.url,
            startImageUrl: h3FirstFrame?.url,
            referenceImageUrls: h3ExtraReferences
              .map((item) => item.url),
          }
        : isAutoDL
          ? {
              mode: "storyboard2video",
              prompt: videoPrompt,
              duration: Math.max(1, Math.min(15, Math.round(shot.duration))),
              resolution: autoDLResolutionFor(ratio, autoDLQuality),
              referenceImageUrls: videoReferenceImages.map((item) => item.url),
              referenceAudioUrls,
            }
        : {
            modelKey: model,
            mode: previousFrameUrl ? "image2video-first" : "text2video",
            prompt: videoPrompt,
            duration: Math.min(15, shot.duration),
            videoAspectRatio: ratio,
            imageUrl: previousFrameUrl || undefined,
            referenceImages: videoReferenceImages.map((item) => ({
              url: item.url,
              role: "reference_image",
              label: item.label,
            })),
            generateAudio: audioProcessingEnabledRef.current,
          };
      const response = await fetch(
        isH3
          ? "/api/public/h3/video"
          : isAutoDL
            ? "/api/public/autodl/video"
            : "/api/public/seedance/video",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = await parseVideoApiResponse(response);
      if (!response.ok || !data.ok || !data.taskId)
        throw new Error(data.error || "视频任务提交失败");
      const taskId = String(data.taskId);
      const taskStartedAt = Date.now();
      updateProjectShot(projectId, shot.id, {
        status: "processing",
        error: "",
        taskId,
        provider: model,
        taskStartedAt,
      });
      await applyVideoTaskResult(
        projectId,
        shot,
        taskId,
        model,
        queueKey,
        taskStartedAt,
        generationToken,
        true,
      );
    } catch (generationError) {
      if (videoGenerationTokens.current.get(taskKey) !== generationToken) return;
      clearVideoQueue(queueKey);
      const retryCount = videoRetryCounts.current.get(taskKey) || 0;
      if (retryCount < 1 && isRetryableVideoError(generationError)) {
        videoRetryCounts.current.set(taskKey, retryCount + 1);
        updateProjectShot(projectId, shot.id, {
          status: "idle",
          taskId: undefined,
          provider: undefined,
          taskStartedAt: undefined,
          error: `本次生成失败，正在自动重试（${retryCount + 1}/1）`,
        });
        // 等待 finally 清理令牌和并发集合后再重新提交，避免被当前尝试的 guard 拦截。
        window.setTimeout(() => {
          void generateShot(
            {
              ...shot,
              status: "idle",
              taskId: undefined,
              provider: undefined,
              taskStartedAt: undefined,
            },
            projectId,
            options,
          );
        }, 0);
      } else {
        updateProjectShot(projectId, shot.id, {
          status: "failed",
          error: videoErrorMessage(generationError),
        });
      }
    } finally {
      if (videoGenerationTokens.current.get(taskKey) === generationToken) {
        generating.current.delete(taskKey);
        videoGenerationTokens.current.delete(taskKey);
      }
      if (isH3 && keepH3ModelLoaded) {
        activeH3Tasks.current.delete(taskKey);
      } else if (isH3) {
        await releaseH3VideoMemoryWhenIdle(taskKey);
      }
    }
  }

  async function continueVideoTask(shot: Shot) {
    const projectId = activeProjectIdRef.current;
    const taskKey = videoTaskKey(projectId, shot.id);
    if (!shot.taskId || generating.current.has(taskKey)) return;
    const provider = shot.provider || model;
    const queueKey = taskKey;
    const taskStartedAt = shot.taskStartedAt || Date.now();
    const generationToken = `${Date.now()}-${Math.random()}`;
    videoGenerationTokens.current.set(taskKey, generationToken);
    stopped.current.delete(taskKey);
    generating.current.add(taskKey);
    if (provider === "h3") activeH3Tasks.current.add(taskKey);
    updateProjectShot(projectId, shot.id, { status: "processing", error: "" });
    try {
      await applyVideoTaskResult(
        projectId,
        shot,
        shot.taskId,
        provider,
        queueKey,
        taskStartedAt,
        generationToken,
      );
    } finally {
      if (videoGenerationTokens.current.get(taskKey) === generationToken) {
        generating.current.delete(taskKey);
        videoGenerationTokens.current.delete(taskKey);
      }
      if (provider === "h3") await releaseH3VideoMemoryWhenIdle(taskKey);
    }
  }

  function getSceneIndex(shot: Shot) {
    return shots.filter(
      (item) => item.sceneNo === shot.sceneNo && item.number <= shot.number,
    ).length;
  }

  function getShotFilename(shot: Shot) {
    const projectName = safeFilenamePart(title, "未命名剧本");
    const sceneName = safeFilenamePart(shot.sceneNo, "未分场");
    return `${projectName}-${sceneName}-第${getSceneIndex(shot)}镜.mp4`;
  }

  async function generateInStoryboardOrder(targets: Shot[], projectId: string) {
    // 同场镜头按顺序生成，保证下一镜可以拿到上一镜尾帧；H3 使用单任务串行，避免多个任务同时占满显存。
    const groups = new Map<string, Shot[]>();
    for (const shot of targets) {
      const group = groups.get(shot.sceneNo) || [];
      group.push(shot);
      groups.set(shot.sceneNo, group);
    }
    const orderedGroups = Array.from(groups.values()).map((group) =>
      group.sort((a, b) => a.number - b.number),
    );
    try {
      // 三个 worker 各自独占一个场次，完成当前场次后再领取下一个场次。
      let nextGroupIndex = 0;
      const runNextScene = async () => {
        while (!batchCancelRef.current) {
          const group = orderedGroups[nextGroupIndex++];
          if (!group) return;
          for (const shot of group) {
            if (batchCancelRef.current) return;
            await generateShot(shot, projectId, {
              keepH3ModelLoaded: model === "h3",
            });
          }
        }
      };
      await Promise.all([runNextScene(), runNextScene(), runNextScene()]);
    } finally {
      if (model === "h3") {
        // 整批 H3 任务结束后才释放模型，避免相邻镜头之间反复加载模型。
        if (!activeH3Tasks.current.size) await releaseH3VideoMemory();
      }
    }
  }

  async function generateAll() {
    if (batchActionRef.current) return;
    const projectId = activeProjectIdRef.current;
    const targets = shots.filter(
      (shot) =>
        shot.status === "idle" ||
        shot.status === "failed" ||
        shot.status === "stopped",
    );
    if (!targets.length) {
      setNotice("没有需要生成的新分镜");
      return;
    }
    batchActionRef.current = "generate";
    batchCancelRef.current = false;
    setBatchAction("generate");
    try {
      await generateInStoryboardOrder(targets, projectId);
    } finally {
      batchActionRef.current = null;
      batchCancelRef.current = false;
      setBatchAction(null);
    }
  }

  async function cancelAllVideoGeneration() {
    if (!batchActionRef.current) return;
    const projectId = activeProjectIdRef.current;
    batchCancelRef.current = true;
    const activeShots = shots.filter(
      (shot) => shot.status === "queued" || shot.status === "processing" || Boolean(shot.taskId),
    );
    await Promise.all(activeShots.map((shot) => cancelVideoTask(projectId, shot.id, shot)));
    activeShots.forEach((shot) => {
      updateProjectShot(projectId, shot.id, {
        status: "stopped",
        error: "",
        taskId: undefined,
        provider: undefined,
        taskStartedAt: undefined,
      });
    });
    setNotice(`已停止全部视频生成，已处理 ${activeShots.length} 个任务`);
  }

  // 重新生成时清除旧结果，确保每个镜头都重新提交任务。
  async function regenerateAll() {
    if (batchActionRef.current) return;
    const projectId = activeProjectIdRef.current;
    const sourceShots = shots;
    const targets = shots.map((shot) => ({
      ...shot,
      status: "idle" as ShotStatus,
      videoUrl: "",
      finalVideoUrl: undefined,
      audioUrl: undefined,
      audioTaskId: undefined,
      audioStatus: undefined,
      lipSyncStatus: undefined,
      audioError: undefined,
      audioVariants: Object.fromEntries(Object.entries(shot.audioVariants || {}).map(([language, variant]) => [language, {
        ...variant,
        finalVideoUrl: undefined,
        sourceVideoUrl: undefined,
        lipSyncStatus: undefined,
        audioError: undefined,
      }])),
      lastFrameUrl: undefined,
      error: "",
      taskId: undefined,
      provider: undefined,
      taskStartedAt: undefined,
    }));
    batchActionRef.current = "regenerate";
    batchCancelRef.current = false;
    setBatchAction("regenerate");
    try {
      // 先取消旧任务，再提交新的批次，避免旧任务继续占用远端队列。
      await Promise.all(sourceShots.map((shot) => cancelVideoTask(projectId, shot.id, shot)));
      targets.forEach((shot) => {
        videoEndFrames.current.delete(videoTaskKey(projectId, shot.id));
        updateProjectShot(projectId, shot.id, {
          status: "idle",
          videoUrl: "",
          finalVideoUrl: undefined,
          audioUrl: undefined,
          audioTaskId: undefined,
          audioStatus: undefined,
          lipSyncStatus: undefined,
          audioError: undefined,
          audioVariants: Object.fromEntries(Object.entries(shot.audioVariants || {}).map(([language, variant]) => [language, {
            ...variant,
            finalVideoUrl: undefined,
            sourceVideoUrl: undefined,
            lipSyncStatus: undefined,
            audioError: undefined,
          }])),
          lastFrameUrl: undefined,
          error: "",
          taskId: undefined,
          provider: undefined,
          taskStartedAt: undefined,
        });
      });
      await generateInStoryboardOrder(targets, projectId);
    } finally {
      batchActionRef.current = null;
      batchCancelRef.current = false;
      setBatchAction(null);
    }
  }

  async function downloadAll() {
    if (downloadAllRunningRef.current) return;
    const targets = shots.filter(
      (shot) => shot.status === "ready" && Boolean(audioVideoUrlFor(shot, audioLanguage)),
    );
    if (!targets.length) {
      setNotice("当前没有可下载的视频");
      return;
    }
    downloadAllRunningRef.current = true;
    setDownloadAllRunning(true);
    try {
      // 逐个下载，避免同时读取多个大视频导致浏览器阻止或内存暴涨。
      for (const shot of targets) {
        await downloadUrl(audioVideoUrlFor(shot, audioLanguage), getShotFilename(shot));
      }
      setNotice(`已开始下载 ${targets.length} 个视频`);
    } finally {
      downloadAllRunningRef.current = false;
      setDownloadAllRunning(false);
    }
  }

  async function uploadImage(
    kind: "character" | "scene" | "prop",
    id: string,
    file: File,
  ) {
    const projectId = activeProjectId;
    if (isCurrentProject(projectId)) setError("");
    try {
      const url = await compressImageToDataUrl(file);
      if (kind === "character") {
        updateCharacterImage(projectId, id, url, url);
      } else if (kind === "scene") {
        updateSceneImage(projectId, id, url);
      } else {
        updatePropImage(projectId, id, url);
      }
      if (isCurrentProject(projectId)) setNotice("图片已压缩并更新");
    } catch (imageError) {
      if (isCurrentProject(projectId))
        setError(
          imageError instanceof Error
            ? `图片上传失败：${imageError.message}`
            : "图片上传失败",
        );
    }
  }

  function updateCharacterImage(
    projectId: string,
    id: string,
    image: string,
    referenceImage = image,
  ) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              characters: project.characters.map((item) =>
                item.id === id
                  ? { ...item, image, referenceImage, imageTask: undefined }
                  : item,
              ),
              updatedAt: new Date().toISOString(),
            }
          : project,
      ),
    );
    if (!isCurrentProject(projectId)) return;
    setCharacters((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, image, referenceImage, imageTask: undefined }
          : item,
      ),
    );
    setCharacterDrafts((current) => {
      const base = current[id] || characters.find((item) => item.id === id);
      if (!base) return current;
      return {
        ...current,
        [id]: { ...base, image, referenceImage, imageTask: undefined },
      };
    });
    setSelectedCharacter((item) =>
      item && item.id === id
        ? { ...item, image, referenceImage, imageTask: undefined }
        : item,
    );
  }

  function updateCharacterVoice(projectId: string, id: string, voiceAsset: AutoVoiceAsset, language = "zh-CN") {
    setProjects((current) => current.map((project) => project.id === projectId
      ? {
          ...project,
          characters: project.characters.map((item) => item.id === id
            ? { ...item, voiceAssets: { ...(item.voiceAssets || {}), [language]: voiceAsset }, ...(language === "zh-CN" ? { voiceAsset } : {}) }
            : item),
          updatedAt: new Date().toISOString(),
        }
      : project));
    if (!isCurrentProject(projectId)) return;
    setCharacters((current) => current.map((item) => item.id === id
      ? { ...item, voiceAssets: { ...(item.voiceAssets || {}), [language]: voiceAsset }, ...(language === "zh-CN" ? { voiceAsset } : {}) }
      : item));
    setSelectedCharacter((item) => item && item.id === id
      ? { ...item, voiceAssets: { ...(item.voiceAssets || {}), [language]: voiceAsset }, ...(language === "zh-CN" ? { voiceAsset } : {}) }
      : item);
  }

  function updateSceneImage(projectId: string, id: string, image: string) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              scenes: project.scenes.map((item) =>
                item.id === id ? { ...item, image, imageTask: undefined } : item,
              ),
              updatedAt: new Date().toISOString(),
            }
          : project,
      ),
    );
    if (!isCurrentProject(projectId)) return;
    setScenes((current) =>
      current.map((item) =>
        item.id === id ? { ...item, image, imageTask: undefined } : item,
      ),
    );
    setSceneDrafts((current) => {
      const base = current[id] || scenes.find((item) => item.id === id);
      if (!base) return current;
      return {
        ...current,
        [id]: { ...base, image, imageTask: undefined },
      };
    });
    setSelectedScene((item) =>
      item && item.id === id
        ? { ...item, image, imageTask: undefined }
        : item,
    );
  }

  // 图片任务创建后立即写入对应剧本，刷新页面或切换剧本都不会丢失任务关联。
  function updateCharacterImageTask(
    projectId: string,
    id: string,
    imageTask: PendingImageTask | undefined,
  ) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              characters: project.characters.map((item) =>
                item.id === id ? { ...item, imageTask } : item,
              ),
              updatedAt: new Date().toISOString(),
            }
          : project,
      ),
    );
    if (!isCurrentProject(projectId)) return;
    setCharacters((current) =>
      current.map((item) => (item.id === id ? { ...item, imageTask } : item)),
    );
    setCharacterDrafts((current) => {
      const base = current[id] || characters.find((item) => item.id === id);
      if (!base) return current;
      return { ...current, [id]: { ...base, imageTask } };
    });
    setSelectedCharacter((item) =>
      item && item.id === id ? { ...item, imageTask } : item,
    );
  }

  function updateSceneImageTask(
    projectId: string,
    id: string,
    imageTask: PendingImageTask | undefined,
  ) {
    setProjects((current) =>
      current.map((project) =>
        project.id === projectId
          ? {
              ...project,
              scenes: project.scenes.map((item) =>
                item.id === id ? { ...item, imageTask } : item,
              ),
              updatedAt: new Date().toISOString(),
            }
          : project,
      ),
    );
    if (!isCurrentProject(projectId)) return;
    setScenes((current) =>
      current.map((item) => (item.id === id ? { ...item, imageTask } : item)),
    );
    setSceneDrafts((current) => {
      const base = current[id] || scenes.find((item) => item.id === id);
      if (!base) return current;
      return { ...current, [id]: { ...base, imageTask } };
    });
    setSelectedScene((item) =>
      item && item.id === id ? { ...item, imageTask } : item,
    );
  }

  function openCharacter(character: Character) {
    setSelectedCharacter(characterDrafts[character.id] || character);
  }

  function openScene(scene: Scene) {
    setSelectedScene(sceneDrafts[scene.id] || scene);
  }

  function saveCharacter(character: Character) {
    // 保存时统一补齐角色类型，保证旧角色和新建角色都能参与群像规则判断。
    const normalizedCharacter: Character = {
      ...character,
      characterType: isGroupCharacter(character) ? "group" : "individual",
    };
    setCharacters((items) =>
      items.some((item) => item.id === normalizedCharacter.id)
        ? items.map((item) => (item.id === normalizedCharacter.id ? normalizedCharacter : item))
        : [...items, normalizedCharacter],
    );
    setCharacterDrafts((current) => {
      const next = { ...current };
      delete next[character.id];
      return next;
    });
    setSelectedCharacter(null);
  }

  function saveScene(scene: Scene) {
    setScenes((items) =>
      items.some((item) => item.id === scene.id)
        ? items.map((item) => (item.id === scene.id ? scene : item))
        : [...items, scene],
    );
    setSceneDrafts((current) => {
      const next = { ...current };
      delete next[scene.id];
      return next;
    });
    setSelectedScene(null);
  }

  function deleteScene(sceneId: string, skipConfirm = false) {
    const removedScene = scenes.find((scene) => scene.id === sceneId);
    if (!removedScene) return;
    if (skipConfirm) {
      const stripScene = (shot: Shot): Shot => {
        const sceneIds = shot.sceneIds.filter((id) => id !== sceneId);
        return { ...shot, sceneIds, sceneId: sceneIds[0] || "" };
      };
      setProjects((current) => current.map((project) => project.id === activeProjectId ? { ...project, scenes: project.scenes.filter((scene) => scene.id !== sceneId), shots: project.shots.map(stripScene), updatedAt: new Date().toISOString() } : project));
      setScenes((current) => current.filter((scene) => scene.id !== sceneId));
      setShots((current) => current.map(stripScene));
      setSelectedScene(null);
      return;
    }
    if (!window.confirm(`删除场景“${removedScene.name}”？关联分镜将保留，但会移除该场景引用并暂时无法生成视频。`)) return;
    const stripScene = (shot: Shot): Shot => {
      const sceneIds = shot.sceneIds.filter((id) => id !== sceneId);
      return { ...shot, sceneIds, sceneId: sceneIds[0] || "" };
    };
    setProjects((current) => current.map((project) => project.id === activeProjectId
      ? {
          ...project,
          scenes: project.scenes.filter((scene) => scene.id !== sceneId),
          shots: project.shots.map(stripScene),
          updatedAt: new Date().toISOString(),
        }
      : project));
    setScenes((current) => current.filter((scene) => scene.id !== sceneId));
    setShots((current) => current.map(stripScene));
    setSceneDrafts((current) => {
      const next = { ...current };
      delete next[sceneId];
      return next;
    });
    setSelectedScene(null);
    setNotice(`已删除场景“${removedScene.name}”，并移除关联分镜中的场景引用`);
  }

  function deleteCharacter(characterId: string, skipConfirm = false) {
    const target = characters.find((item) => item.id === characterId);
    if (!target || (!skipConfirm && !window.confirm(`删除角色“${target.name}”？`))) return;
    setProjects((current) => current.map((project) => project.id === activeProjectId ? { ...project, characters: project.characters.filter((item) => item.id !== characterId), shots: project.shots.map((shot) => ({ ...shot, characterIds: shot.characterIds.filter((id) => id !== characterId) })), updatedAt: new Date().toISOString() } : project));
    setCharacters((current) => current.filter((item) => item.id !== characterId));
    setShots((current) => current.map((shot) => ({ ...shot, characterIds: shot.characterIds.filter((id) => id !== characterId) })));
  }

  async function uploadCharacterVoice(characterId: string, file: File, language = audioLanguage) {
    if (!file.type.startsWith("audio/") || file.size > 20 * 1024 * 1024) {
      setError("参考音频必须是音频文件且不超过 20 MiB");
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      const url = await persistAutoDataUrl(dataUrl, `voice-${characterId}-${language}-${file.name}`);
      const voiceAsset: AutoVoiceAsset = { provider: "zealman", referenceAudioUrl: url, status: "ready" };
      updateCharacterVoice(activeProjectIdRef.current, characterId, voiceAsset, language);
      setNotice(`已更新${language}角色参考音频`);
    } catch (voiceError) {
      setError(voiceError instanceof Error ? voiceError.message : "参考音频上传失败");
    }
  }

  function deleteProp(propId: string, skipConfirm = false) {
    const target = props.find((item) => item.id === propId);
    if (!target || (!skipConfirm && !window.confirm(`删除道具“${target.name}”？`))) return;
    setProjects((current) => current.map((project) => project.id === activeProjectId ? { ...project, props: project.props.filter((item) => item.id !== propId), shots: project.shots.map((shot) => ({ ...shot, propIds: shot.propIds.filter((id) => id !== propId) })), updatedAt: new Date().toISOString() } : project));
    setProps((current) => current.filter((item) => item.id !== propId));
    setShots((current) => current.map((shot) => ({ ...shot, propIds: shot.propIds.filter((id) => id !== propId) })));
  }

  function videoAssetReadiness(shot: Shot): string | null {
    const missingCharacters = shot.characterIds
      .map((id) => characterMap.get(id))
      .filter((character): character is Character => Boolean(character))
      .filter((character) => !character.description.trim() || !isUsableVisualAsset(character.image))
      .map((character) => character.name);
    const missingSceneReferences = shot.sceneIds.filter((id) => !sceneMap.has(id));
    const referencedScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
    const missingScenes = referencedScenes
      .filter((scene) => !scene.description.trim() || !isUsableVisualAsset(scene.image))
      .map((scene) => scene.name);
    if (!referencedScenes.length) return "请至少关联一个已生成图片和提示词的场景";
    if (missingSceneReferences.length) return "关联场景已删除，请重新关联场景资产";
    const reasons = [
      missingCharacters.length ? `角色资产未就绪：${missingCharacters.join("、")}` : "",
      missingScenes.length ? `场景资产未就绪：${missingScenes.join("、")}` : "",
    ].filter(Boolean);
    return reasons.length ? reasons.join("；") : null;
  }

  function updatePropImageTask(projectId: string, id: string, imageTask: PendingImageTask | undefined) {
    setProjects((current) => current.map((project) => project.id === projectId
      ? { ...project, props: project.props.map((item) => item.id === id ? { ...item, imageTask } : item), updatedAt: new Date().toISOString() }
      : project));
    if (!isCurrentProject(projectId)) return;
    setProps((current) => current.map((item) => item.id === id ? { ...item, imageTask } : item));
    setSelectedProp((item) => item && item.id === id ? { ...item, imageTask } : item);
  }

  function updatePropImage(projectId: string, id: string, image: string) {
    setProjects((current) => current.map((project) => project.id === projectId
      ? { ...project, props: project.props.map((item) => item.id === id ? { ...item, image, imageTask: undefined } : item), updatedAt: new Date().toISOString() }
      : project));
    if (!isCurrentProject(projectId)) return;
    setProps((current) => current.map((item) => item.id === id ? { ...item, image, imageTask: undefined } : item));
    setPropDrafts((current) => {
      const base = current[id] || props.find((item) => item.id === id);
      return base ? { ...current, [id]: { ...base, image, imageTask: undefined } } : current;
    });
    setSelectedProp((item) => item && item.id === id ? { ...item, image, imageTask: undefined } : item);
  }

  function saveProp(prop: Prop) {
    setProps((items) =>
      items.some((item) => item.id === prop.id)
        ? items.map((item) => (item.id === prop.id ? prop : item))
        : [...items, prop],
    );
    setPropDrafts((current) => {
      const next = { ...current };
      delete next[prop.id];
      return next;
    });
    setSelectedProp(null);
  }

  async function pollAutoImage(
    taskId: string,
    taskStartedAt: number,
  ): Promise<string> {
    const deadline = taskStartedAt + IMAGE_POLL_MAX_DURATION_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) =>
        window.setTimeout(resolve, IMAGE_POLL_INTERVAL_MS),
      );
      if (Date.now() >= deadline) break;
      const response = await fetch("/api/auto/images/result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok)
        throw new Error(data.error || "图片结果查询失败");
      if (data.status === "failed")
        throw new Error(data.error || "图片生成失败");
      if (data.status === "ready" && data.imageUrl)
        return String(data.imageUrl);
    }
    throw new Error(IMAGE_POLL_TIMEOUT);
  }

  async function requestAutoImage(body: {
    mode: "character-sheet" | "text2image";
    prompt: string;
    referenceImageUrl?: string;
  }, onTaskCreated?: (taskId: string, startedAt: number) => void) {
    const response = await fetch("/api/auto/images", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok || !data.taskId)
      throw new Error(data.error || "图片任务提交失败");
    const taskId = String(data.taskId);
    const taskStartedAt = Date.now();
    onTaskCreated?.(taskId, taskStartedAt);
    return pollAutoImage(taskId, taskStartedAt);
  }

  function startImageGeneration(key: string, action: ImageTaskAction): boolean {
    if (imageGeneratingKeys.current.has(key) || imageGenerating[key]) return false;
    imageGeneratingKeys.current.add(key);
    setImageGenerating((current) => ({ ...current, [key]: action }));
    return true;
  }

  function hasPendingImageTask(
    projectId: string,
    kind: "character" | "scene" | "prop",
    id: string,
  ): boolean {
    const project = projects.find((item) => item.id === projectId);
    const items = kind === "character"
      ? project?.characters
      : kind === "scene"
        ? project?.scenes
        : project?.props;
    return Boolean(items?.find((item) => item.id === id)?.imageTask);
  }

  function stopImageGeneration(key: string) {
    imageGeneratingKeys.current.delete(key);
    setImageGenerating((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function resumeImageTask(
    projectId: string,
    kind: "character" | "scene" | "prop",
    id: string,
    task: PendingImageTask,
  ) {
    const taskCharacter = kind === "character"
      ? projects.find((project) => project.id === projectId)?.characters.find((character) => character.id === id)
      : undefined;
    if (task.action === "character-sheet" && isGroupCharacter(taskCharacter)) {
      // 历史任务恢复时也拦截群像四视图，避免刷新页面后绕过界面限制。
      updateCharacterImageTask(projectId, id, undefined);
      return;
    }
    const generationKey = `${projectId}:${kind}:${id}`;
    if (!startImageGeneration(generationKey, task.action)) return;
    try {
      const image = await pollAutoImage(task.taskId, task.startedAt);
      if (kind === "character") {
        updateCharacterImage(projectId, id, image, image);
      } else if (kind === "scene") {
        updateSceneImage(projectId, id, image);
      } else {
        updatePropImage(projectId, id, image);
      }
      if (isCurrentProject(projectId))
        setNotice(
          kind === "character"
            ? "角色图片已生成，总览图已更新"
            : kind === "scene"
              ? "场景图片已生成，总览图已更新"
              : "道具图片已生成，总览图已更新",
        );
    } catch (generationError) {
      if (kind === "character") {
        updateCharacterImageTask(projectId, id, undefined);
      } else if (kind === "scene") {
        updateSceneImageTask(projectId, id, undefined);
      } else {
        updatePropImageTask(projectId, id, undefined);
      }
      if (isCurrentProject(projectId))
        setError(
          generationError instanceof Error &&
            generationError.message !== IMAGE_POLL_TIMEOUT
            ? generationError.message
            : "图片任务仍未完成，请重新发起生成",
        );
    } finally {
      stopImageGeneration(generationKey);
    }
  }

  resumeImageTaskRef.current = resumeImageTask;

  async function generateCharacterSheet(
    character: Character | null = selectedCharacter,
    options: ImageGenerationOptions = {},
  ): Promise<boolean> {
    if (!character) return false;
    if (isGroupCharacter(character)) {
      if (!options.silent && isCurrentProject(activeProjectId))
        setError("群像角色不支持四视图，请使用普通角色图作为群体参考图");
      return false;
    }
    const projectId = activeProjectId;
    if (hasPendingImageTask(projectId, "character", character.id)) return false;
    const generationKey = `${projectId}:character:${character.id}`;
    if (!startImageGeneration(generationKey, "character-sheet")) return false;
    const source = [character.referenceImage, character.image].find(
      isUsableCharacterReference,
    );
    if (!options.silent && isCurrentProject(projectId)) setError("");
    try {
      if (!source) throw new Error("请先上传角色图片或使用AI文生图生成角色图片");
      const referenceImageUrl = await resolveReferenceImage(source);
      if (!referenceImageUrl) throw new Error("请先上传角色参考图");
      const image = await requestAutoImage({
        mode: "character-sheet",
        referenceImageUrl,
        prompt: `${stylePromptFor(character.style)}。角色设定：${character.name}，${character.gender}，${character.age}，${character.role}。外貌与背景：${character.description}。人物经历：${character.backstory}。请严格保持参考图人物身份一致，生成脸部特写、正面全身、侧面全身、背面全身四视图角色设定图。四个视图使用同一人物、同一发型、同一服装和同一比例，白色干净背景，无文字。`,
      }, (taskId, startedAt) =>
        updateCharacterImageTask(projectId, character.id, {
          taskId,
          action: "character-sheet",
          startedAt,
        }),
      );
      updateCharacterImage(projectId, character.id, image, image);
      if (!options.silent && isCurrentProject(projectId))
        setNotice("角色四视图已生成，总览图已更新");
      return true;
    } catch (generationError) {
      updateCharacterImageTask(projectId, character.id, undefined);
      const message = generationError instanceof Error
        ? generationError.message
        : "角色四视图生成失败";
      options.onFailure?.(message);
      if (!options.silent && isCurrentProject(projectId))
        setError(message);
      return false;
    } finally {
      stopImageGeneration(generationKey);
    }
  }

  async function generateCharacterTextImage(
    character: Character | null = selectedCharacter,
    options: ImageGenerationOptions = {},
  ): Promise<boolean> {
    if (!character) return false;
    const projectId = activeProjectId;
    if (hasPendingImageTask(projectId, "character", character.id)) return false;
    const generationKey = `${projectId}:character:${character.id}`;
    if (!startImageGeneration(generationKey, "character-text")) return false;
    if (!options.silent && isCurrentProject(projectId)) setError("");
    try {
      const image = await requestAutoImage({
        mode: "text2image",
        prompt: `${stylePromptFor(character.style)}。${isGroupCharacter(character) ? "群像角色设定图：表现同类群体的整体特征、服装差异和人数层次，不突出单一固定个体。" : "单人角色设定图：单人全身正面站立。"}角色名称：${character.name}，${character.gender}，${character.age}，${character.role}。${character.description}。${character.backstory}。干净背景，无文字，无水印。`,
      }, (taskId, startedAt) =>
        updateCharacterImageTask(projectId, character.id, {
          taskId,
          action: "character-text",
          startedAt,
        }),
      );
      updateCharacterImage(projectId, character.id, image, image);
      if (!options.silent && isCurrentProject(projectId))
        setNotice("角色图片已生成，总览图已更新");
      return true;
    } catch (generationError) {
      updateCharacterImageTask(projectId, character.id, undefined);
      const message = generationError instanceof Error
        ? generationError.message
        : "角色图片生成失败";
      options.onFailure?.(message);
      if (!options.silent && isCurrentProject(projectId))
        setError(message);
      return false;
    } finally {
      stopImageGeneration(generationKey);
    }
  }

  async function generateSceneImage(
    scene: Scene | null = selectedScene,
    options: ImageGenerationOptions = {},
  ): Promise<boolean> {
    if (!scene) return false;
    const projectId = activeProjectId;
    if (hasPendingImageTask(projectId, "scene", scene.id)) return false;
    const generationKey = `${projectId}:scene:${scene.id}`;
    if (!startImageGeneration(generationKey, "scene")) return false;
    if (!options.silent && isCurrentProject(projectId)) setError("");
    try {
      const image = await requestAutoImage({
        mode: "text2image",
        prompt: `${stylePromptFor(scene.style)}。场景名称：${scene.name}。时间与内外：${scene.time}。场景设定：${scene.description}。只生成空场景环境，不出现人物、脸、人体或文字，保持可用于分镜的稳定空间关系。`,
      }, (taskId, startedAt) =>
        updateSceneImageTask(projectId, scene.id, {
          taskId,
          action: "scene",
          startedAt,
        }),
      );
      updateSceneImage(projectId, scene.id, image);
      if (!options.silent && isCurrentProject(projectId))
        setNotice("场景图片已生成，总览图已更新");
      return true;
    } catch (generationError) {
      updateSceneImageTask(projectId, scene.id, undefined);
      const message = generationError instanceof Error
        ? generationError.message
        : "场景图片生成失败";
      options.onFailure?.(message);
      if (!options.silent && isCurrentProject(projectId))
        setError(message);
      return false;
    } finally {
      stopImageGeneration(generationKey);
    }
  }

  async function generatePropImage(
    prop: Prop | null = selectedProp,
    options: ImageGenerationOptions = {},
  ): Promise<boolean> {
    if (!prop) return false;
    const projectId = activeProjectId;
    if (hasPendingImageTask(projectId, "prop", prop.id)) return false;
    const generationKey = `${projectId}:prop:${prop.id}`;
    if (!startImageGeneration(generationKey, "prop")) return false;
    if (!options.silent && isCurrentProject(projectId)) setError("");
    try {
      const image = await requestAutoImage({
        mode: "text2image",
        prompt: `${stylePromptFor(prop.style)}。道具名称：${prop.name}。道具设定：${prop.description}。只生成单个道具，完整展示外观、材质、颜色和尺寸，不出现人物、脸、人体、手、文字或水印，保持可用于分镜的稳定道具状态。`,
      }, (taskId, startedAt) => updatePropImageTask(projectId, prop.id, { taskId, action: "prop", startedAt }));
      updatePropImage(projectId, prop.id, image);
      if (!options.silent && isCurrentProject(projectId))
        setNotice("道具图片已生成，总览图已更新");
      return true;
    } catch (generationError) {
      updatePropImageTask(projectId, prop.id, undefined);
      const message = generationError instanceof Error
        ? generationError.message
        : "道具图片生成失败";
      options.onFailure?.(message);
      if (!options.silent && isCurrentProject(projectId))
        setError(message);
      return false;
    } finally {
      stopImageGeneration(generationKey);
    }
  }

  // 图片工作流会共享显存和文件输出目录，批量任务按顺序提交，避免互相释放或覆盖资源。
  async function generateAllCharacterImages() {
    if (characterBatchActionRef.current) return;
    const projectId = activeProjectIdRef.current;
    const targets = characters.filter((character) => !character.imageTask);
    if (!targets.length) {
      setNotice("当前没有可生成的角色");
      return;
    }
    characterBatchActionRef.current = "character-text";
    setCharacterBatchAction("character-text");
    setError("");
    try {
      const failures: string[] = [];
      const results: boolean[] = [];
      for (const character of targets) {
        results.push(await generateCharacterTextImage(character, {
          silent: true,
          onFailure: (message) => failures.push(`${character.name}：${message}`),
        }));
      }
      const successCount = results.filter(Boolean).length;
      if (isCurrentProject(projectId)) {
        setNotice(`角色图片批量生成完成：${successCount}/${targets.length}`);
        if (failures.length) setError(`失败角色：${failures.slice(0, 5).join("；")}${failures.length > 5 ? `；另有 ${failures.length - 5} 个失败` : ""}`);
      }
    } finally {
      characterBatchActionRef.current = null;
      setCharacterBatchAction(null);
    }
  }

  // 四视图只允许使用用户上传或已生成的真实参考图，系统示例图会被排除。
  async function generateAllCharacterSheets() {
    if (characterBatchActionRef.current) return;
    const projectId = activeProjectIdRef.current;
    const targets = characters.filter((character) =>
      !isGroupCharacter(character) &&
      !character.imageTask &&
      [character.referenceImage, character.image].some(isUsableCharacterReference),
    );
    const groupCount = characters.filter(isGroupCharacter).length;
    const missingReferenceCount = characters.filter(
      (character) => !isGroupCharacter(character) &&
        ![character.referenceImage, character.image].some(isUsableCharacterReference),
    ).length;
    if (!targets.length) {
      setNotice(
        characters.length
          ? "当前没有可生成四视图的单人角色，群像角色已跳过"
          : "当前没有可生成四视图的角色",
      );
      return;
    }
    characterBatchActionRef.current = "character-sheet";
    setCharacterBatchAction("character-sheet");
    setError("");
    try {
      const failures: string[] = [];
      const results: boolean[] = [];
      for (const character of targets) {
        results.push(await generateCharacterSheet(character, {
          silent: true,
          onFailure: (message) => failures.push(`${character.name}：${message}`),
        }));
      }
      const successCount = results.filter(Boolean).length;
      const skippedMessages = [
        groupCount ? `${groupCount} 个群像角色已跳过` : "",
        missingReferenceCount ? `${missingReferenceCount} 个角色没有有效参考图已跳过` : "",
      ].filter(Boolean);
      const skippedMessage = skippedMessages.length ? `，${skippedMessages.join("，")}` : "";
      if (isCurrentProject(projectId)) {
        setNotice(
          `角色四视图批量生成完成：${successCount}/${characters.length}${skippedMessage}`,
        );
        if (failures.length) setError(`失败角色：${failures.slice(0, 5).join("；")}${failures.length > 5 ? `；另有 ${failures.length - 5} 个失败` : ""}`);
      }
    } finally {
      characterBatchActionRef.current = null;
      setCharacterBatchAction(null);
    }
  }

  async function generateAllSceneImages() {
    if (sceneBatchRunningRef.current) return;
    const projectId = activeProjectIdRef.current;
    const targets = scenes.filter((scene) => !scene.imageTask);
    if (!targets.length) {
      setNotice("当前没有可生成的场景");
      return;
    }
    sceneBatchRunningRef.current = true;
    setSceneBatchRunning(true);
    setError("");
    try {
      const failures: string[] = [];
      const results: boolean[] = [];
      for (const scene of targets) {
        results.push(await generateSceneImage(scene, {
          silent: true,
          onFailure: (message) => failures.push(`${scene.name}：${message}`),
        }));
      }
      const successCount = results.filter(Boolean).length;
      if (isCurrentProject(projectId)) {
        setNotice(`场景图片批量生成完成：${successCount}/${targets.length}`);
        if (failures.length) setError(`失败场景：${failures.slice(0, 5).join("；")}${failures.length > 5 ? `；另有 ${failures.length - 5} 个失败` : ""}`);
      }
    } finally {
      sceneBatchRunningRef.current = false;
      setSceneBatchRunning(false);
    }
  }

  async function generateAllPropImages() {
    if (propBatchRunningRef.current) return;
    const projectId = activeProjectIdRef.current;
    const targets = props.filter((prop) => !prop.imageTask);
    if (!targets.length) {
      setNotice("当前没有可生成的道具");
      return;
    }
    propBatchRunningRef.current = true;
    setPropBatchRunning(true);
    setError("");
    try {
      const failures: string[] = [];
      const results: boolean[] = [];
      for (const prop of targets) {
        results.push(await generatePropImage(prop, {
          silent: true,
          onFailure: (message) => failures.push(`${prop.name}：${message}`),
        }));
      }
      const successCount = results.filter(Boolean).length;
      if (isCurrentProject(projectId)) {
        setNotice(`道具图片批量生成完成：${successCount}/${targets.length}`);
        if (failures.length) setError(`失败道具：${failures.slice(0, 5).join("；")}${failures.length > 5 ? `；另有 ${failures.length - 5} 个失败` : ""}`);
      }
    } finally {
      propBatchRunningRef.current = false;
      setPropBatchRunning(false);
    }
  }

  // 页面刷新后自动恢复所有剧本中尚未完成的图片任务，结果只回写任务所属剧本。
  useEffect(() => {
    if (!projectsHydrated || !remoteHydrated) return;
    projects.forEach((project) => {
      project.characters.forEach((character) => {
        if (character.imageTask)
          void resumeImageTaskRef.current?.(
            project.id,
            "character",
            character.id,
            character.imageTask,
          );
      });
      project.scenes.forEach((scene) => {
        if (scene.imageTask)
          void resumeImageTaskRef.current?.(
            project.id,
            "scene",
            scene.id,
            scene.imageTask,
          );
      });
      project.props.forEach((prop) => {
        if (prop.imageTask)
          void resumeImageTaskRef.current?.(
            project.id,
            "prop",
            prop.id,
            prop.imageTask,
          );
      });
    });
  }, [projectsHydrated, remoteHydrated, projects]);

  function applyProject(project: StudioProject) {
    activateProject(project.id);
    setTitle(project.title);
    setSourceScript(project.sourceScript);
    setScript(project.script);
    setCharacters(project.characters);
    setScenes(project.scenes);
    setProps(project.props);
    setShots(project.shots);
    setModel(project.model);
    setLanguageModel(project.languageModel);
    setRatio(project.ratio);
    setAutoDownload(project.autoDownload);
    setInheritPreviousShot(project.inheritPreviousShot ?? false);
    setAudioProcessingEnabled(project.audioProcessingEnabled ?? false);
    setAudioLanguage(normalizeAutoAudioLanguage(project.audioLanguage));
    setVisualMode(project.visualMode ?? "live-action");
    setH3Quality(project.h3Quality ?? DEFAULT_H3_QUALITY);
    setH3WorkflowProfile(project.h3WorkflowProfile ?? DEFAULT_H3_WORKFLOW_PROFILE);
    setAutoDLQuality(project.autoDLQuality ?? DEFAULT_AUTO_DL_QUALITY);
    setScriptFontSize(project.scriptFontSize ?? DEFAULT_SCRIPT_FONT_SIZE);
    setSelectedCharacter(null);
    setSelectedScene(null);
    setSelectedProp(null);
    setCharacterDrafts({});
    setSceneDrafts({});
    setPropDrafts({});
    setError("");
  }

  function switchProject(project: StudioProject) {
    setProjects((current) =>
      current.map((item) =>
        item.id === activeProjectId
          ? {
              ...item,
              title,
              sourceScript,
              script,
              characters,
              scenes,
              props,
              shots,
              model,
              languageModel,
              ratio,
              autoDownload,
              inheritPreviousShot,
              audioProcessingEnabled,
              audioLanguage,
              visualMode,
              h3Quality,
              h3WorkflowProfile,
              autoDLQuality,
              scriptFontSize,
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    );
    applyProject(project);
    setTab("script");
  }

  function createNewProject() {
    // 新项目创建前先检查现有名称，保证列表中的每个草稿都能明确区分。
    const nextProject = makeEmptyProject(undefined, nextProjectTitle(projects));
    setProjects((current) => [
      ...current.map((item) =>
        item.id === activeProjectId
          ? {
              ...item,
              title,
              script,
              characters,
              scenes,
              props,
              shots,
              model,
              languageModel,
              ratio,
              autoDownload,
              inheritPreviousShot,
              audioProcessingEnabled,
              visualMode,
              h3Quality,
              h3WorkflowProfile,
              autoDLQuality,
              scriptFontSize,
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
      nextProject,
    ]);
    applyProject(nextProject);
    setTab("script");
    setNotice("新剧本已建立");
  }

  function deleteProject(projectId: string) {
    if (projects.length <= 1) return;
    const targetProject = projects.find((project) => project.id === projectId);
    // 删除会同步移除本地和远程项目，执行前必须让用户确认，避免误删整部剧本。
    const confirmed = window.confirm(
      `确定删除剧本“${targetProject?.title || "未命名剧本"}”吗？\n删除后项目内容将无法恢复。`,
    );
    if (!confirmed) return;
    const remaining = projects.filter((project) => project.id !== projectId);
    const nextProject = remaining[0];
    if (workspaceKey) {
      void fetchAutoProjects(
        `/api/auto/projects?workspaceKey=${encodeURIComponent(workspaceKey)}&projectId=${encodeURIComponent(projectId)}`,
        { method: "DELETE" },
      ).catch(() => undefined);
      void fetch(`/api/auto/assistant?workspaceKey=${encodeURIComponent(workspaceKey)}&projectId=${encodeURIComponent(projectId)}`, { method: "DELETE" }).catch(() => undefined);
    }
    setProjects(remaining);
    applyProject(nextProject);
    setNotice("剧本已删除");
  }

  function navItem(id: Tab, icon: string, label: string, count?: number) {
    return (
      <button
        type="button"
        className={`auto-nav-item ${tab === id ? "is-active" : ""}`}
        onClick={() => setTab(id)}
      >
        <span className="auto-nav-icon">{icon}</span>
        <span>{label}</span>
        {typeof count === "number" && <b>{count}</b>}
      </button>
    );
  }

  return (
    <div className="auto-app">
      <aside className="auto-sidebar">
        <div className="auto-logo">
          {/* 使用统一品牌标记，侧栏、浏览器标签和项目入口保持一致。 */}
          <img src="/icon.svg" alt="叮咛短剧图标" />
          <div>
            <strong>AUTO</strong>
            <small>剧本视频工作台</small>
          </div>
        </div>
        <button
          type="button"
          className="auto-new-script"
          onClick={createNewProject}
        >
          <span>＋</span> 新建剧本
        </button>
        <div className="auto-nav-label">工作台</div>
        <div className="auto-script-nav">
          <button
            type="button"
            className={`auto-nav-item ${tab === "script" ? "is-active" : ""}`}
            aria-haspopup="listbox"
            onClick={() => setTab("script")}
          >
            <span className="auto-nav-icon">▤</span>
            <span>剧本</span>
            <span className="auto-script-nav-arrow" aria-hidden="true">›</span>
            <b>{projects.length}</b>
          </button>
          <div className="auto-script-selector" role="listbox" aria-label="选择剧本">
            <div className="auto-script-selector-head">
              <strong>全部剧本</strong>
              <span>{projects.length} 个</span>
            </div>
            <div className="auto-script-selector-list">
              {projects.map((project) => (
                <button
                  type="button"
                  key={project.id}
                  role="option"
                  aria-selected={project.id === activeProjectId}
                  className={project.id === activeProjectId ? "is-active" : ""}
                  onClick={() => switchProject(project)}
                >
                  <span>{project.title || "未命名剧本"}</span>
                  <small>
                    {project.shots.length ? `${project.shots.length} 个分镜` : "空白剧本"}
                  </small>
                </button>
              ))}
            </div>
          </div>
        </div>
        {navItem("characters", "◎", "角色", characters.length)}
        {navItem("scenes", "⌂", "场景", scenes.length)}
        {navItem("props", "▣", "道具", props.length)}
        {navItem("storyboard", "▦", "分镜", shots.length)}
        <div className="auto-sidebar-divider" />
        <div className="auto-nav-label">生成</div>
        {navItem("settings", "⚙", "生成配置")}
        <div className="auto-sidebar-footer">
          <span className="status-dot" /> <span>算力服务已连接</span>
          <small>v0.1</small>
        </div>
      </aside>

      <main className="auto-main">
        <header className="auto-topbar">
          <div>
            <div className="auto-breadcrumb">
              项目 / {tab === "script" ? "剧本编辑" : title || "未命名剧本"}
            </div>
            <h1 className={tab === "script" ? "auto-script-title" : undefined}>
              {tab === "script"
                ? title || "未命名剧本"
                : tab === "characters"
                  ? "角色"
                : tab === "scenes"
                  ? "场景"
                  : tab === "props"
                    ? "道具"
                  : tab === "storyboard"
                      ? "分镜"
                      : "配置"}
            </h1>
          </div>
          {(tab === "script" && projects.length > 1) || tab !== "script" ? (
            <div className="auto-top-actions">
              {tab === "script" && (
                <button
                  type="button"
                  className="auto-project-delete"
                  onClick={() => deleteProject(activeProjectId)}
                >
                  删除当前剧本
                </button>
              )}
              {tab === "characters" && (
                <>
                  <button
                    type="button"
                    className="auto-primary-button"
                    onClick={() =>
                      setSelectedCharacter({
                        id: `character-${Date.now()}`,
                        name: "新角色",
                        gender: "未知",
                        age: "未知",
                        characterType: "individual",
                        role: "剧本角色",
                        description: "",
                        backstory: "",
                        image: "/styles/illustration/01.jpg",
                        style: DEFAULT_IMAGE_STYLE,
                      })
                    }
                  >
                    ＋ 新建角色
                  </button>
                  <button
                    type="button"
                    className="auto-outline-button"
                    disabled={
                      Boolean(characterBatchAction) ||
                      hasPendingCharacterImageTask
                    }
                    onClick={() => void generateAllCharacterImages()}
                  >
                    {characterBatchAction === "character-text" ? (
                      <>
                        <span className="auto-button-spinner" aria-hidden="true" />
                        AI生成全部角色中...
                      </>
                    ) : (
                      "AI生成全部角色"
                    )}
                  </button>
                  <button
                    type="button"
                    className="auto-outline-button"
                    disabled={
                      Boolean(characterBatchAction) ||
                      hasPendingCharacterImageTask
                    }
                    onClick={() => void generateAllCharacterSheets()}
                  >
                    {characterBatchAction === "character-sheet" ? (
                      <>
                        <span className="auto-button-spinner" aria-hidden="true" />
                        AI生成全部四视图中...
                      </>
                    ) : (
                      "AI生成全部四视图"
                    )}
                  </button>
                </>
              )}
              {tab === "scenes" && (
                <>
                  <button
                    type="button"
                    className="auto-primary-button"
                    onClick={() =>
                      setSelectedScene({
                        id: `scene-${Date.now()}`,
                        name: "新场景",
                        time: "日 / 内",
                        description: "",
                        image: "/styles/illustration/02.jpg",
                        style: DEFAULT_IMAGE_STYLE,
                      })
                    }
                  >
                    ＋ 新建场景
                  </button>
                  <button
                    type="button"
                    className="auto-outline-button"
                    disabled={sceneBatchRunning || hasPendingSceneImageTask}
                    onClick={() => void generateAllSceneImages()}
                  >
                    {sceneBatchRunning ? (
                      <>
                        <span className="auto-button-spinner" aria-hidden="true" />
                        AI生成全部场景中...
                      </>
                    ) : (
                      "AI生成全部场景"
                    )}
                  </button>
                </>
              )}
              {tab === "props" && (
                <>
                  <button
                    type="button"
                    className="auto-primary-button"
                    onClick={() => setSelectedProp({
                      id: `prop-${Date.now()}`,
                      name: "新道具",
                      description: "保持道具材质、颜色、尺寸和状态前后一致。",
                      image: "/styles/illustration/02.jpg",
                      style: DEFAULT_IMAGE_STYLE,
                    })}
                  >
                    + 新建道具
                  </button>
                  <button
                    type="button"
                    className="auto-outline-button"
                    disabled={propBatchRunning || hasPendingPropImageTask}
                    onClick={() => void generateAllPropImages()}
                  >
                    {propBatchRunning ? (
                      <>
                        <span className="auto-button-spinner" aria-hidden="true" />
                        AI生成全部道具中...
                      </>
                    ) : (
                      "AI生成全部道具"
                    )}
                  </button>
                </>
              )}
              {tab === "storyboard" && (
                <>
                  <button
                    type="button"
                    className="auto-outline-button"
                    onClick={addShot}
                  >
                    ＋ 新增镜头
                  </button>
                  <button
                    type="button"
                    className="auto-outline-button"
                    disabled={downloadAllRunning || Boolean(batchAction)}
                    onClick={() => void downloadAll()}
                  >
                    {downloadAllRunning ? "下载中..." : "全部下载"} <span>{readyCount}</span>
                  </button>
                  {batchAction && (
                    <button
                      type="button"
                      className="auto-outline-button"
                      disabled={downloadAllRunning}
                      onClick={() => void cancelAllVideoGeneration()}
                    >
                      停止全部
                    </button>
                  )}
                  <button
                    type="button"
                    className="auto-primary-button"
                    disabled={Boolean(batchAction || downloadAllRunning || hasPendingVideoTask)}
                    onClick={() => void generateAll()}
                  >
                    {batchAction === "generate" ? "生成中..." : "▶ 全部生成"}
                  </button>
                  <button
                    type="button"
                    className="auto-outline-button"
                    disabled={Boolean(batchAction || downloadAllRunning || hasPendingVideoTask)}
                    onClick={() => void regenerateAll()}
                  >
                    {batchAction === "regenerate"
                      ? "重新生成中..."
                      : "↻ 全部重新生成"}
                  </button>
                </>
              )}
              {tab === "settings" && (
                <span className="auto-settings-status">
                  <span className="status-dot" /> 配置自动保存
                </span>
              )}
            </div>
          ) : null}
        </header>

        {tab === "script" && (
          <section className="auto-content auto-script-view">
            <div className="auto-section-heading">
              <div>
                <span className="auto-eyebrow">{scriptView === "source" ? "SOURCE CONTENT" : "NORMALIZED SCRIPT"}</span>
                <h2>{scriptView === "source" ? "把故事交给 Auto" : "确认规整剧本"}</h2>
                <p>
                  {scriptView === "source"
                    ? "上传小说、故事或原始剧本，生成后保留原文并进入规整剧本。"
                    : "确认场次、出场人物和节拍后，再识别角色、场景与镜头关系。"}
                </p>
              </div>
              <div className="auto-count-strip">
                <strong>{(scriptView === "source" ? sourceScript : script).length.toLocaleString()}</strong>
                <span>{scriptView === "source" ? "原文字数" : "规整字数"}</span>
                <strong>{shots.length}</strong>
                <span>预估镜头</span>
              </div>
            </div>
            <div className="auto-script-grid">
              <div className="auto-panel auto-input-panel">
                <div className="auto-panel-title">
                  <div className="auto-script-tabs" role="tablist" aria-label="剧本版本">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={scriptView === "source"}
                      className={scriptView === "source" ? "is-active" : ""}
                      onClick={() => setScriptView("source")}
                    >
                      原始内容
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={scriptView === "normalized"}
                      className={scriptView === "normalized" ? "is-active" : ""}
                      onClick={() => setScriptView("normalized")}
                    >
                      规整剧本
                    </button>
                  </div>
                  {scriptView === "source" && <span className="auto-file-hint">支持 Word / Markdown / PDF / TXT</span>}
                </div>
                <div className="auto-title-field">
                  <label>剧名</label>
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="输入剧名"
                  />
                </div>
                {scriptView === "source" && <input
                  ref={inputRef}
                  type="file"
                  accept=".doc,.docx,.md,.pdf,.txt"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void readScriptFile(file);
                  }}
                />}
                {scriptView === "source" && <div
                  className="auto-dropzone"
                  onClick={() => inputRef.current?.click()}
                >
                  <div className="auto-upload-icon">↥</div>
                  <strong>
                    {uploadingProjects[activeProjectId] ? (
                      <>
                        <span className="auto-button-spinner" aria-hidden="true" />
                        正在解析剧本...
                      </>
                    ) : (
                      "点击上传剧本文件"
                    )}
                  </strong>
                  <span>也可以直接把剧本拖进这里</span>
                </div>}
                <textarea
                  className="auto-script-textarea"
                  style={{ fontSize: `${scriptFontSize}px` }}
                  value={scriptView === "source" ? sourceScript : script}
                  onChange={(event) => scriptView === "source"
                    ? updateSourceScriptInput(event.target.value)
                    : updateScriptInput(event.target.value)}
                  placeholder={scriptView === "source" ? "在这里粘贴小说、故事或原始剧本..." : "规整剧本将在此显示，也可直接编辑..."}
                />
                <div className="auto-panel-footer">
                  <span>{(scriptView === "source" ? sourceScript : script) ? "内容已准备好" : "等待输入"}</span>
                  {scriptView === "source" ? (
                    <button
                      type="button"
                      className="auto-primary-button"
                      disabled={normalizingScript || !sourceScript.trim()}
                      onClick={() => void generateNormalizedScript()}
                    >
                      {normalizingScript ? "规整剧本生成中..." : "生成规整剧本"}
                    </button>
                  ) : analysisPending || storyboardGenerating ? (
                    <>
                      <button
                        type="button"
                        className="auto-primary-button"
                        disabled
                      >
                        <span className="auto-button-spinner" aria-hidden="true" />
                        {analysisPending ? "角色与场景识别中..." : "分镜后台生成中..."}
                      </button>
                      <button
                        type="button"
                        className="auto-outline-button auto-cancel-button"
                        disabled={Boolean(cancellingProjects[activeProjectId])}
                        onClick={() => void cancelAnalysisTask(activeProjectId, analysisTask!)}
                      >
                        {cancellingProjects[activeProjectId] ? "取消中..." : "取消后台任务"}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="auto-primary-button"
                      disabled={Boolean(analyzingProjects[activeProjectId]) || !script.trim()}
                      onClick={() => void analyzeScript()}
                    >
                      {analyzingProjects[activeProjectId] ? (
                        <>
                          <span className="auto-button-spinner" aria-hidden="true" />
                          AI 识别中...
                        </>
                      ) : (
                        "✦ 识别角色与场景"
                      )}
                    </button>
                  )}
                </div>
              </div>
              <div className="auto-panel auto-flow-panel">
                <div className="auto-panel-title">
                  <span>自动化流程</span>
                  <span className="auto-live-pill">
                    <span className="status-dot" /> LIVE
                  </span>
                </div>
                <div className="auto-flow-list">
                  <div className="auto-flow-item is-done">
                    <b>01</b>
                    <div>
                      <strong>导入剧本</strong>
                      <span>上传或粘贴原始内容</span>
                    </div>
                    <i>✓</i>
                  </div>
                  <div
                    className={`auto-flow-item ${characters.length ? "is-done" : ""}`}
                  >
                    <b>02</b>
                    <div>
                      <strong>识别角色与场景</strong>
                      <span>提取视觉设定与出场关系</span>
                    </div>
                    <i>{characters.length ? "✓" : "·"}</i>
                  </div>
                  <div
                    className={`auto-flow-item ${shots.length ? "is-done" : ""}`}
                  >
                    <b>03</b>
                    <div>
                      <strong>生成分镜表</strong>
                      <span>按模型时长自动拆分镜头</span>
                    </div>
                    <i>{shots.length ? "✓" : "·"}</i>
                  </div>
                  <div className="auto-flow-item">
                    <b>04</b>
                    <div>
                      <strong>批量生成视频</strong>
                      <span>逐条排队，完成后自动下载</span>
                    </div>
                    <i>·</i>
                  </div>
                </div>
                <div className="auto-note-box">
                  <span>⌁</span>
                  <p>
                    同一场次的连续镜头会自动继承上一个镜头的尾帧，确保人物和空间关系稳定。
                  </p>
                </div>
              </div>
            </div>
            {error && <div className="auto-error">{error}</div>}
          </section>
        )}

        {tab === "characters" && (
          <section className="auto-content">
            <div className="auto-page-context">
              <span className="auto-eyebrow">
                CHARACTER DESIGN / {characters.length}
              </span>
              <p>角色图片和设定会同步进入每个分镜的提示词。</p>
            </div>
            <div className="auto-character-grid">
              {characters.map((character) => (
                <article
                  className="auto-character-card"
                  key={character.id}
                  onClick={() => openCharacter(character)}
                >
                  <div className="auto-character-image">
                    <LoadingImage
                      src={character.image}
                      alt={character.name}
                      onPersistentUrl={(url) => {
                        if (url !== character.image)
                          updateCharacterImage(activeProjectId, character.id, url, url);
                      }}
                    />
                    <span>{character.role}</span>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        openCharacter(character);
                      }}
                    >
                      编辑
                    </button>
                  </div>
                  <div className="auto-card-copy">
                    <h3>{character.name}</h3>
                    <p>
                      {character.gender} · {character.age}
                    </p>
                    <div className="auto-tag-row">
                      <span>{isGroupCharacter(character) ? "群像" : "单人"}</span>
                      <span>
                        出场{" "}
                        {
                          shots.filter((shot) =>
                            shot.characterIds.includes(character.id),
                          ).length
                        }{" "}
                        镜
                      </span>
                      <span>形象已绑定</span>
                    </div>
                    <div className="auto-card-description">
                      {character.description}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === "scenes" && (
          <section className="auto-content">
            <div className="auto-page-context">
              <span className="auto-eyebrow">
                SCENE DESIGN / {scenes.length}
              </span>
              <p>同一场景的画面基准会在多个镜头中保持一致。</p>
            </div>
            <div className="auto-scene-grid">
              {scenes.map((scene) => (
                <article
                  className="auto-scene-card"
                  key={scene.id}
                  onClick={() => openScene(scene)}
                >
                  <div className="auto-scene-image">
                    <LoadingImage src={scene.image} alt={scene.name} />
                    <span>{scene.time}</span>
                  </div>
                  <div className="auto-card-copy">
                    <div className="auto-card-heading">
                      <h3>{scene.name}</h3>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          openScene(scene);
                        }}
                      >
                        ↗
                      </button>
                    </div>
                    <div className="auto-tag-row">
                      <span>
                        {
                          shots.filter((shot) => shot.sceneIds.includes(scene.id))
                            .length
                        }{" "}
                        个镜头
                      </span>
                      <span>
                        {
                          new Set(
                            shots
                              .filter((shot) => shot.sceneIds.includes(scene.id))
                              .flatMap((shot) => shot.characterIds),
                          ).size
                        }{" "}
                        个角色
                      </span>
                    </div>
                    <div className="auto-card-description">
                      {scene.description}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === "props" && (
          <section className="auto-content">
            <div className="auto-page-context">
              <span className="auto-eyebrow">PROP DESIGN / {props.length}</span>
              <p>固定道具会绑定到分镜，并作为参考图和设定自动加入视频提示词。</p>
            </div>
            <div className="auto-prop-grid">
              {props.map((prop) => (
                <article className="auto-prop-card" key={prop.id} onClick={() => setSelectedProp(propDrafts[prop.id] || prop)}>
                  <div className="auto-prop-image">
                    <LoadingImage src={prop.image} alt={prop.name} />
                    <span>{prop.imageTask ? "生成中" : "固定道具"}</span>
                  </div>
                  <div className="auto-card-copy">
                    <div className="auto-card-heading">
                      <h3>{prop.name}</h3>
                      <button type="button" onClick={(event) => { event.stopPropagation(); setSelectedProp(prop); }}>→</button>
                    </div>
                    <div className="auto-tag-row">
                      <span>{shots.filter((shot) => shot.propIds.includes(prop.id)).length} 个分镜</span>
                    </div>
                    <div className="auto-card-description">{prop.description}</div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === "storyboard" && (
          <section className="auto-content auto-storyboard-view">
            <div className="auto-quick-config">
              <label>
                视觉模式
                <select
                  value={visualMode}
                  onChange={(event) => setVisualMode(event.target.value as "live-action" | "anime")}
                >
                  <option value="live-action">通用电影</option>
                  <option value="anime">动漫</option>
                </select>
              </label>
              <label>
                生成模型
                <select
                  value={model}
                  onChange={(event) => setModel(event.target.value as ModelKey)}
                >
                  <option value="h3">MiniMax H3 · ≤15 秒</option>
                  <option value="seedance-mini">
                    Seedance 2.0 mini · ≤15 秒
                  </option>
                  <option value="seedance-pro">
                    Seedance 2.0 pro · ≤15 秒
                  </option>
                </select>
              </label>
              <label>
                画面比例
                <select
                  value={ratio}
                  onChange={(event) => setRatio(event.target.value)}
                >
                  <option>16:9</option>
                  <option>9:16</option>
                  <option>1:1</option>
                  <option>4:3</option>
                </select>
              </label>
              <label className="auto-toggle-label">
                <span>完成后自动下载</span>
                <button
                  type="button"
                  className={`auto-toggle ${autoDownload ? "is-on" : ""}`}
                  onClick={() => setAutoDownload((value) => !value)}
                >
                  <i />
                </button>
              </label>
              <label className="auto-toggle-label">
                <span>承接上一镜</span>
                <button
                  type="button"
                  className={`auto-toggle ${inheritPreviousShot ? "is-on" : ""}`}
                  aria-pressed={inheritPreviousShot}
                  onClick={toggleInheritPreviousShot}
                >
                  <i />
                </button>
              </label>
              <label className="auto-toggle-label">
                <span>TTS / 口型同步</span>
                <button
                  type="button"
                  className={`auto-toggle ${audioProcessingEnabled ? "is-on" : ""}`}
                  aria-pressed={audioProcessingEnabled}
                  onClick={() => setAudioProcessingEnabled((value) => !value)}
                >
                  <i />
                </button>
              </label>
              <label className="auto-inline-select">
                <span>配音语言</span>
                <select
                  aria-label="配音语言"
                  value={audioLanguage}
                  onChange={(event) => changeAudioLanguage(event.target.value)}
                >
                  {audioLanguages.map((language) => (
                    <option key={language.code} value={language.code}>{language.label}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="auto-outline-button"
                disabled={audioBatchRunning || Boolean(batchAction) || hasPendingVideoTask}
                onClick={() => void generateAudioForLanguage(audioLanguage)}
              >
                {audioBatchRunning ? "配音生成中..." : "生成当前语言配音"}
              </button>
              <div className="auto-queue-summary">
                <span className="status-dot" />{" "}
                {activeCount ? `${activeCount} 个任务正在排队` : "队列空闲"}
              </div>
            </div>
            <div className="auto-table-shell">
              <table className="auto-storyboard-table">
                <thead>
                  <tr>
                    <th className="col-number">序号</th>
                    <th className="col-scene-no">场次</th>
                    <th className="col-time">时间 / 内外</th>
                    <th className="col-scene">场景</th>
                    <th className="col-cast">出场人物</th>
                    <th className="col-props">道具</th>
                    <th className="col-story">分镜提示词</th>
                    <th className="col-duration">时长</th>
                    <th className="col-continuity">画面连续</th>
                    <th className="col-result">生成结果</th>
                  </tr>
                </thead>
                <tbody>
                  {renderShots.length ? renderShots.map((shot) => {
                    const shotScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
                    const queueInfo = videoQueues[`${activeProjectId}:${shot.id}`];
                    const assetIssue = videoAssetReadiness(shot);
                    const cast = shot.characterIds
                      .map((id) => characterMap.get(id))
                      .filter(Boolean) as Character[];
                    const audioVariant = audioVariantFor(shot, audioLanguage);
                    const resultVideoUrl = audioVideoUrlFor(shot, audioLanguage);
                    const audioStatus = audioVariant?.audioStatus || (audioLanguage === "zh-CN" ? shot.audioStatus : undefined);
                    const lipSyncStatus = audioVariant?.lipSyncStatus || (audioLanguage === "zh-CN" ? shot.lipSyncStatus : undefined);
                    const audioError = audioVariant?.audioError || (audioLanguage === "zh-CN" ? shot.audioError : undefined);
                    return (
                      <tr key={shot.id}>
                        <td className="col-number">
                          <span className="shot-number">
                            {String(shot.number).padStart(2, "0")}
                          </span>
                        </td>
                        <td className="col-scene-no">
                          <strong>{shot.sceneNo}</strong>
                          <small>第 {getSceneIndex(shot)} 镜</small>
                        </td>
                        <td className="col-time">
                          <span className="time-badge">{shot.time}</span>
                        </td>
                        <td className="col-scene">
                          <div className="table-scene-list">
                            {shotScenes.map((scene) => (
                              <div className="table-scene-item" key={scene.id}>
                                <button
                                  type="button"
                                  className="table-scene"
                                  onClick={() => openScene(scene)}
                                >
                                  <LoadingImage src={scene.image} alt="" />
                                  <span>{scene.name}</span>
                                </button>
                                <button
                                  type="button"
                                  className="cast-chip-remove"
                                  aria-label={`从当前分镜移除${scene.name}`}
                                  title="从当前分镜移除"
                                  onClick={() => {
                                    const sceneIds = shot.sceneIds.filter((id) => id !== scene.id);
                                    updateShot(shot.id, { sceneIds, sceneId: sceneIds[0] || "" });
                                  }}
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                            <select
                              aria-label="添加场景"
                              value=""
                              onChange={(event) => {
                                const sceneId = event.target.value;
                                if (!sceneId || shot.sceneIds.includes(sceneId)) return;
                                const sceneIds = [...shot.sceneIds, sceneId];
                                updateShot(shot.id, { sceneIds, sceneId: sceneIds[0] || "" });
                              }}
                            >
                              <option value="">＋ 场景</option>
                              {scenes.filter((scene) => !shot.sceneIds.includes(scene.id)).map((scene) => (
                                <option key={scene.id} value={scene.id}>{scene.name}</option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="col-cast">
                          <div className="cast-list">
                            {cast.map((character) => (
                              <div
                                className="cast-chip"
                                key={character.id}
                              >
                                <button
                                  type="button"
                                  className="cast-chip-main"
                                  onClick={() => openCharacter(character)}
                                  title={character.name}
                                >
                                  <LoadingImage src={character.image} alt="" />
                                  <span>{character.name}</span>
                                </button>
                                {/* 删除只影响当前分镜，不会删除角色总览中的角色。 */}
                                <button
                                  type="button"
                                  className="cast-chip-remove"
                                  aria-label={`从当前分镜移除${character.name}`}
                                  title="从当前分镜移除"
                                  onClick={() => updateShot(shot.id, {
                                    characterIds: shot.characterIds.filter((id) => id !== character.id),
                                  })}
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                            <select
                              aria-label="添加角色"
                              value=""
                              onChange={(event) => {
                                const characterId = event.target.value;
                                if (!characterId || shot.characterIds.includes(characterId)) return;
                                updateShot(shot.id, { characterIds: [...shot.characterIds, characterId] });
                              }}
                            >
                              <option value="">+ 添加角色</option>
                              {characters
                                .filter((character) => !shot.characterIds.includes(character.id))
                                .map((character) => (
                                  <option key={character.id} value={character.id}>{character.name}</option>
                                ))}
                            </select>
                          </div>
                        </td>
                        <td className="col-props">
                          <div className="prop-list">
                            {shot.propIds.map((id) => propMap.get(id)).filter(Boolean).map((prop) => (
                              <div className="prop-chip" key={prop!.id}>
                                <button type="button" onClick={() => setSelectedProp(prop!)} title={prop!.name}>
                                  <LoadingImage src={prop!.image} alt="" />
                                  <span>{prop!.name}</span>
                                </button>
                                <button type="button" className="prop-chip-remove" onClick={() => updateShot(shot.id, { propIds: shot.propIds.filter((id) => id !== prop!.id) })} aria-label={`从当前分镜移除${prop!.name}`}>×</button>
                              </div>
                            ))}
                            <select value="" aria-label="添加道具" onChange={(event) => {
                              const propId = event.target.value;
                              if (!propId || shot.propIds.includes(propId)) return;
                              updateShot(shot.id, { propIds: [...shot.propIds, propId] });
                            }}>
                              <option value="">+ 添加道具</option>
                              {props.filter((prop) => !shot.propIds.includes(prop.id)).map((prop) => <option key={prop.id} value={prop.id}>{prop.name}</option>)}
                            </select>
                          </div>
                        </td>
                        <td className="col-story">
                          <textarea
                            rows={12}
                            value={shot.prompt || shot.story}
                            onChange={(event) =>
                              updateShot(shot.id, { prompt: event.target.value, story: event.target.value })
                            }
                          />
                        </td>
                        <td className="col-duration">
                          <select
                            value={shot.duration}
                            onChange={(event) =>
                              updateShot(shot.id, {
                                duration: Number(event.target.value),
                              })
                            }
                          >
                            {Array.from(
                              { length: model === "h3" ? 12 : 12 },
                              (_, index) => index + 4,
                            ).map((value) => (
                              <option key={value} value={value}>
                                {value}s
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="col-continuity">
                          <select
                            value={shot.continuity ? "yes" : "no"}
                            disabled={!hasPreviousShot(shot)}
                            onChange={(event) =>
                              updateShot(shot.id, {
                                continuity: event.target.value === "yes",
                              })
                            }
                          >
                            <option value="no">否</option>
                            <option value="yes">是</option>
                          </select>
                          {shot.continuity && <small>承接上一镜</small>}
                        </td>
                        <td className="col-result">
                          <div className={`result-box is-${shot.status}`}>
                            {shot.status === "ready" && resultVideoUrl ? (
                              <>
                                <div className="result-media">
                                  <LoadingVideo src={resultVideoUrl} />
                                  {audioStatus === "processing" && <small>对白配音处理中...</small>}
                                  {audioStatus === "ready" && lipSyncStatus === "ready" && <small>已配音并完成口型同步</small>}
                                  {audioStatus === "ready" && lipSyncStatus === "skipped" && <small>已合成对白音频，未配置口型同步</small>}
                                  {audioStatus === "failed" && <small title={audioError}>配音失败：{audioError}</small>}
                                  <div className="result-actions">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        downloadUrl(
                                          resultVideoUrl,
                                          `${title}-${shot.sceneNo}-${getSceneIndex(shot)}.mp4`,
                                        )
                                      }
                                    >
                                      下载
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(assetIssue)}
                                      title={assetIssue || "重新生成视频"}
                                      onClick={() => void generateShot(shot)}
                                    >
                                      重新生成
                                    </button>
                                  </div>
                                </div>
                              </>
                            ) : shot.status === "processing" ||
                              shot.status === "queued" ? (
                              <>
                                <div className="result-status">
                                  <span className="result-spinner" />
                                  <div>
                                    <strong>
                                      {shot.status === "queued"
                                        ? "排队中"
                                        : "生成中"}
                                    </strong>
                                    <small>
                                      {shot.error || videoQueueText(queueInfo)}
                                    </small>
                                  </div>
                                </div>
                                <div className="result-actions">
                                  {shot.taskId && (
                                    <button
                                      type="button"
                                      onClick={() => void continueVideoTask(shot)}
                                    >
                                      继续查询
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const projectId = activeProjectIdRef.current;
                                      cancelVideoTask(projectId, shot.id);
                                      updateProjectShot(projectId, shot.id, {
                                        status: "stopped",
                                        error: "",
                                        taskId: undefined,
                                        provider: undefined,
                                        taskStartedAt: undefined,
                                      });
                                    }}
                                  >
                                    停止
                                  </button>
                                </div>
                              </>
                            ) : shot.status === "failed" ? (
                              <>
                                <div className="result-status">
                                  <strong>生成失败</strong>
                                  <small title={shot.error}>{shot.error}</small>
                                </div>
                                <div className="result-actions">
                                  <button
                                    type="button"
                                    disabled={Boolean(assetIssue)}
                                    title={assetIssue || "重新生成视频"}
                                    onClick={() => void generateShot(shot)}
                                  >
                                    重新生成
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="result-status">
                                  <span className="result-placeholder">▶</span>
                                  <strong>
                                    {shot.status === "stopped"
                                      ? "已停止"
                                      : "尚未生成"}
                                  </strong>
                                </div>
                                <div className="result-actions">
                                  <button
                                    type="button"
                                    disabled={Boolean(assetIssue)}
                                    title={assetIssue || "生成视频"}
                                    onClick={() => void generateShot(shot)}
                                  >
                                    {shot.status === "stopped"
                                      ? "重新生成"
                                      : "生成本镜"}
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  }) : (
                    <tr>
                      <td colSpan={10} className="auto-table-empty">
                        当前项目还没有可显示的分镜，请返回剧本页重新识别。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "settings" && (
          <section className="auto-content">
            <div className="auto-settings-grid">
              <div className="auto-panel">
                <div className="auto-panel-title">
                  <span>语言大模型</span>
                  <span className="auto-file-hint">用于角色、场景与分镜识别</span>
                </div>
                <div className="model-option-list">
                  {(
                    [
                      [
                        "deepseek-v4-flash",
                        "DeepSeek V4 Flash",
                        "当前默认语言模型，响应速度快",
                        "DeepSeek",
                      ],
                      [
                        "gpt-5.6-luna-high",
                        "GPT-5.6 Luna · high",
                        "高推理强度，适合复杂剧本识别",
                        "OpenAI-compatible",
                      ],
                    ] as [LanguageModelKey, string, string, string][]
                  ).map(([key, name, desc, tag]) => (
                    <button
                      type="button"
                      key={key}
                      className={`model-option ${languageModel === key ? "is-selected" : ""}`}
                      onClick={() => setLanguageModel(key)}
                      aria-pressed={languageModel === key}
                    >
                      <span className="model-radio" />
                      <div>
                        <strong>{name}</strong>
                        <small>{desc}</small>
                      </div>
                      <em>{tag}</em>
                    </button>
                  ))}
                </div>
              </div>
              <div className="auto-panel">
                <div className="auto-panel-title">
                  <span>视频模型</span>
                  <span className="auto-file-hint">可按项目切换</span>
                </div>
                <div className="model-option-list">
                  {(
                    [
                      [
                        "h3",
                        "MiniMax H3",
                        "适合快速预览，单镜头最长 15 秒",
                        "队列状态可见",
                      ],
                      [
                        "autodl-h3",
                        "AutoDL ComfyUI H3",
                        "直接调用 AutoDL.Art ComfyUI API 生成视频",
                        "支持参考图和参考音频",
                      ],
                      [
                        "seedance-mini",
                        "Seedance 2.0 mini",
                        "平衡画面质量与速度",
                        "支持中文动作描述",
                      ],
                      [
                        "seedance-pro",
                        "Seedance 2.0 pro",
                        "更高质量的电影感输出",
                        "需要配置模型 ID",
                      ],
                    ] as [ModelKey, string, string, string][]
                  ).map(([key, name, desc, tag]) => (
                    <button
                      type="button"
                      key={key}
                      className={`model-option ${model === key ? "is-selected" : ""}`}
                      onClick={() => setModel(key)}
                    >
                      <span className="model-radio" />
                      <div>
                        <strong>{name}</strong>
                        <small>{desc}</small>
                      </div>
                      <em>{tag}</em>
                    </button>
                  ))}
                </div>
              </div>
              <div className="auto-panel">
                <div className="auto-panel-title">
                  <span>通用输出</span>
                </div>
                <div className="settings-fields">
                  <label>
                    默认画面比例
                    <select
                      value={ratio}
                      onChange={(event) => setRatio(event.target.value)}
                    >
                      <option>16:9</option>
                      <option>9:16</option>
                      <option>1:1</option>
                      <option>4:3</option>
                    </select>
                  </label>
                  {model === "h3" && (
                    <>
                      <label>
                        H3 工作流
                        <select
                          value={h3WorkflowProfile}
                          onChange={(event) =>
                            setH3WorkflowProfile(event.target.value as H3WorkflowProfile)
                          }
                        >
                          <option value="standard">标准 H3</option>
                          <option value="director">导演台</option>
                        </select>
                      </label>
                      <label>
                        H3 清晰度
                        <select
                          value={h3Quality}
                          onChange={(event) =>
                            setH3Quality(event.target.value as H3Quality)
                          }
                        >
                          <option value="standard">标准</option>
                          <option value="high">高清</option>
                        </select>
                      </label>
                      {h3WorkflowProfile === "director" && (
                        <p>
                          导演台需要在服务端配置 <strong>MINIMAX_H3_ZEALMAN_WORKFLOW_DIRECTOR</strong>；未配置时不会影响标准 H3。
                        </p>
                      )}
                    </>
                  )}
                  {model === "autodl-h3" && (
                    <label>
                      AutoDL 清晰度
                      <select
                        value={autoDLQuality}
                        onChange={(event) =>
                          setAutoDLQuality(event.target.value as AutoDLQuality)
                        }
                      >
                        <option value="480p">480p</option>
                        <option value="768p">768p</option>
                        <option value="1080p">1080p</option>
                      </select>
                    </label>
                  )}
                  <label>
                    默认时长上限
                    <select>
                      <option>15 秒</option>
                      <option>10 秒</option>
                      <option>5 秒</option>
                    </select>
                  </label>
                  <label>
                    剧本正文字号
                    <select
                      value={scriptFontSize}
                      onChange={(event) =>
                        setScriptFontSize(Number(event.target.value) as ScriptFontSize)
                      }
                    >
                      <option value={12}>12 px</option>
                      <option value={14}>14 px</option>
                      <option value={16}>16 px</option>
                      <option value={18}>18 px</option>
                      <option value={20}>20 px</option>
                    </select>
                  </label>
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={autoDownload}
                      onChange={(event) =>
                        setAutoDownload(event.target.checked)
                      }
                    />
                    <span>视频完成后自动下载到本地</span>
                  </label>
                  <p>
                    下载命名格式：
                    <strong>{title || "剧名"}-场次-场次内序号.mp4</strong>
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {selectedCharacter && (
        <div
          className="auto-modal-backdrop"
          onClick={() => setSelectedCharacter(null)}
        >
          <aside
            className="auto-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="auto-drawer-head">
              <div>
                <span className="auto-eyebrow">CHARACTER PROFILE</span>
                <h2>编辑角色</h2>
                <p>修改角色信息，设定会同步到所有分镜</p>
              </div>
              <button type="button" onClick={() => setSelectedCharacter(null)}>
                ×
              </button>
            </div>
            <div className="auto-drawer-body">
              <label className="drawer-image-field">
                <span>角色形象</span>
                <LoadingImage src={selectedCharacter.image} alt="" />
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file)
                      void uploadImage("character", selectedCharacter.id, file);
                  }}
                />
                <small>点击上传替换图片</small>
              </label>
              <button
                type="button"
                className="auto-outline-button drawer-image-download"
                disabled={!selectedCharacter.image.trim()}
                onClick={() => void downloadImageUrl(selectedCharacter.image, `${selectedCharacter.name}-角色图片`)}
              >
                下载当前图片
              </button>
              <label>
                角色名称
                <input
                  value={selectedCharacter.name}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      name: event.target.value,
                    })
                  }
                />
              </label>
              <div className="drawer-two-col">
                <label>
                  性别
                  <select
                    value={selectedCharacter.gender}
                    onChange={(event) =>
                      setSelectedCharacter({
                        ...selectedCharacter,
                        gender: event.target.value,
                      })
                    }
                  >
                    <option>男</option>
                    <option>女</option>
                    <option>未知</option>
                  </select>
                </label>
                <label>
                  年龄
                  <input
                    value={selectedCharacter.age}
                    onChange={(event) =>
                      setSelectedCharacter({
                        ...selectedCharacter,
                        age: event.target.value,
                      })
                    }
                  />
                </label>
              </div>
              <label>
                职业 / 身份
                <input
                  value={selectedCharacter.role}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      role: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                角色类型
                <select
                  value={selectedCharacter.characterType || "individual"}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      characterType: event.target.value as CharacterType,
                    })
                  }
                >
                  <option value="individual">单人</option>
                  <option value="group">群像</option>
                </select>
              </label>
              <label>
                形象设定
                <textarea
                  value={selectedCharacter.description}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      description: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                人物小传
                <textarea
                  value={selectedCharacter.backstory}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      backstory: event.target.value,
                    })
                  }
                />
              </label>
            </div>
            <div className="auto-drawer-foot">
              <button
                type="button"
                className="auto-outline-button"
                onClick={() => setSelectedCharacter(null)}
              >
                暂存退出
              </button>
              <button
                type="button"
                className="auto-primary-button"
                onClick={() => saveCharacter(selectedCharacter)}
              >
                保存角色
              </button>
            </div>
          </aside>
        </div>
      )}
      {selectedProp && (
        <div className="auto-modal-backdrop" onClick={() => setSelectedProp(null)}>
          <aside className="auto-drawer" onClick={(event) => event.stopPropagation()}>
            <div className="auto-drawer-head">
              <div>
                <span className="auto-eyebrow">PROP PROFILE</span>
                <h2>编辑道具</h2>
                <p>固定道具设定会自动加入绑定分镜的视频提示词和参考图。</p>
              </div>
              <button type="button" onClick={() => setSelectedProp(null)}>×</button>
            </div>
            <div className="auto-drawer-body">
              <label className="drawer-image-field">
                <span>道具参考图</span>
                <LoadingImage src={selectedProp.image} alt="" />
                <input type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadImage("prop", selectedProp.id, file); }} />
                <small>点击上传或替换道具图</small>
              </label>
              <button
                type="button"
                className="auto-outline-button drawer-image-download"
                disabled={!selectedProp.image.trim()}
                onClick={() => void downloadImageUrl(selectedProp.image, `${selectedProp.name}-道具图片`)}
              >
                下载当前图片
              </button>
              <label>
                图片风格
                <select
                  value={selectedProp.style || DEFAULT_IMAGE_STYLE}
                  onChange={(event) =>
                    setSelectedProp({
                      ...selectedProp,
                      style: event.target.value,
                    })
                  }
                >
                  {IMAGE_STYLE_PRESETS.map((style) => (
                    <option key={style.value} value={style.value}>
                      {style.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="drawer-ai-actions">
                <button
                  type="button"
                  className="auto-primary-button"
                  disabled={Boolean(
                    imageGenerating[`${activeProjectId}:prop:${selectedProp.id}`],
                  ) || Boolean(selectedProp.imageTask)}
                  onClick={() => void generatePropImage()}
                >
                  {imageGenerating[
                    `${activeProjectId}:prop:${selectedProp.id}`
                  ] === "prop" ? (
                    <>
                      <span className="auto-button-spinner" aria-hidden="true" />
                      道具生成中...
                    </>
                  ) : (
                    "AI生成道具"
                  )}
                </button>
              </div>
              <label>道具名称<input value={selectedProp.name} onChange={(event) => setSelectedProp({ ...selectedProp, name: event.target.value })} /></label>
              <label>道具固定设定<textarea className="drawer-large-textarea" value={selectedProp.description} onChange={(event) => setSelectedProp({ ...selectedProp, description: event.target.value })} /></label>
              <div className="auto-note-box"><span>i</span><p>生成的道具图会作为关联分镜的参考图发送给视频工作流。</p></div>
            </div>
            <div className="auto-drawer-foot">
              <button type="button" className="auto-outline-button" onClick={() => setSelectedProp(null)}>暂存退出</button>
              <button type="button" className="auto-primary-button" onClick={() => saveProp(selectedProp)}>保存道具</button>
            </div>
          </aside>
        </div>
      )}
      {selectedScene && (
        <div
          className="auto-modal-backdrop"
          onClick={() => setSelectedScene(null)}
        >
          <aside
            className="auto-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="auto-drawer-head">
              <div>
                <span className="auto-eyebrow">SCENE PROFILE</span>
                <h2>编辑场景</h2>
                <p>保持多个镜头中的空间和光线一致</p>
              </div>
              <button type="button" onClick={() => setSelectedScene(null)}>
                ×
              </button>
            </div>
            <div className="auto-drawer-body">
              <label className="drawer-image-field">
                <span>场景基准图</span>
                <LoadingImage src={selectedScene.image} alt="" />
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadImage("scene", selectedScene.id, file);
                  }}
                />
                <small>点击上传替换图片</small>
              </label>
              <button
                type="button"
                className="auto-outline-button drawer-image-download"
                disabled={!selectedScene.image.trim()}
                onClick={() => void downloadImageUrl(selectedScene.image, `${selectedScene.name}-场景图片`)}
              >
                下载当前图片
              </button>
              <label>
                场景名称
                <input
                  value={selectedScene.name}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      name: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                时间 / 内外
                <select
                  value={selectedScene.time}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      time: event.target.value,
                    })
                  }
                >
                  <option>日 / 内</option>
                  <option>日 / 外</option>
                  <option>夜 / 内</option>
                  <option>夜 / 外</option>
                  <option>黄昏 / 外</option>
                </select>
              </label>
              <label>
                场景设定
                <textarea
                  className="drawer-large-textarea"
                  value={selectedScene.description}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      description: event.target.value,
                    })
                  }
                />
              </label>
              <div className="auto-note-box">
                <span>⌁</span>
                <p>
                  该设定会作为场景提示词，随每个关联分镜一起发送给视频模型。
                </p>
              </div>
            </div>
            <div className="auto-drawer-foot">
              <button
                type="button"
                className="auto-project-delete"
                onClick={() => deleteScene(selectedScene.id)}
              >
                删除场景
              </button>
              <button
                type="button"
                className="auto-outline-button"
                onClick={() => setSelectedScene(null)}
              >
                暂存退出
              </button>
              <button
                type="button"
                className="auto-primary-button"
                onClick={() => saveScene(selectedScene)}
              >
                保存场景
              </button>
            </div>
          </aside>
        </div>
      )}
      {selectedCharacter && (
        <div
          className="auto-modal-backdrop auto-ai-drawer-layer"
          onClick={() => setSelectedCharacter(null)}
        >
          <aside
            className="auto-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="auto-drawer-head">
              <div>
                <span className="auto-eyebrow">CHARACTER PROFILE</span>
                <h2>编辑角色</h2>
                <p>
                  {isGroupCharacter(selectedCharacter)
                    ? "群像角色可生成群体参考图，但不支持四视图。"
                    : "上传参考图后可生成角色四视图，也可以直接使用文生图工作流。"}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedCharacter(null)}>
                ×
              </button>
            </div>
            <div className="auto-drawer-body">
              <label className="drawer-image-field">
                <span>角色形象</span>
                <LoadingImage src={selectedCharacter.image} alt="" />
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file)
                      void uploadImage("character", selectedCharacter.id, file);
                  }}
                />
                <small>点击上传或替换参考图</small>
              </label>
              <button
                type="button"
                className="auto-outline-button drawer-image-download"
                disabled={!selectedCharacter.image.trim()}
                onClick={() => void downloadImageUrl(selectedCharacter.image, `${selectedCharacter.name}-角色图片`)}
              >
                下载当前图片
              </button>
              <label>
                图片风格
                <select
                  value={selectedCharacter.style || DEFAULT_IMAGE_STYLE}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      style: event.target.value,
                    })
                  }
                >
                  {IMAGE_STYLE_PRESETS.map((style) => (
                    <option key={style.value} value={style.value}>
                      {style.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                角色类型
                <select
                  value={selectedCharacter.characterType || "individual"}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      characterType: event.target.value as CharacterType,
                    })
                  }
                >
                  <option value="individual">单人</option>
                  <option value="group">群像</option>
                </select>
              </label>
              <div className="voice-settings">
                <label>
                  配音语言
                  <select value={audioLanguage} onChange={(event) => changeAudioLanguage(event.target.value)}>
                    {audioLanguages.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
                  </select>
                </label>
                <label>
                  Voice ID（可选）
                  <input
                    value={selectedCharacter.voiceAssets?.[audioLanguage]?.voiceId || (audioLanguage === "zh-CN" ? selectedCharacter.voiceAsset?.voiceId : "") || ""}
                    placeholder="输入服务中的声音 ID"
                    onChange={(event) => {
                      const current = selectedCharacter.voiceAssets?.[audioLanguage] || {};
                      setSelectedCharacter({
                        ...selectedCharacter,
                        voiceAssets: { ...(selectedCharacter.voiceAssets || {}), [audioLanguage]: { ...current, provider: current.provider || "zealman", voiceId: event.target.value } },
                      });
                    }}
                  />
                </label>
                <label className="drawer-image-field">
                  <span>参考音频（可选）</span>
                  <input type="file" accept="audio/*" onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadCharacterVoice(selectedCharacter.id, file, audioLanguage);
                  }} />
                  <small>{selectedCharacter.voiceAssets?.[audioLanguage]?.referenceAudioUrl ? "已配置该语言参考音频" : "上传该语言的角色参考音频"}</small>
                </label>
                {selectedCharacter.voiceAssets?.[audioLanguage]?.referenceAudioUrl && (
                  <audio controls src={selectedCharacter.voiceAssets[audioLanguage].referenceAudioUrl} />
                )}
              </div>
              <div className="drawer-ai-actions">
                <button
                  type="button"
                  className="auto-primary-button"
                  disabled={
                    isGroupCharacter(selectedCharacter) ||
                    Boolean(
                      imageGenerating[
                        `${activeProjectId}:character:${selectedCharacter.id}`
                      ],
                    ) ||
                    Boolean(selectedCharacter.imageTask) ||
                    ![
                      selectedCharacter.referenceImage,
                      selectedCharacter.image,
                    ].some(isUsableCharacterReference)
                  }
                  title={isGroupCharacter(selectedCharacter) ? "群像角色不支持四视图" : "生成角色四视图"}
                  onClick={() => void generateCharacterSheet()}
                >
                  {imageGenerating[
                    `${activeProjectId}:character:${selectedCharacter.id}`
                  ] === "character-sheet" ? (
                    <>
                      <span className="auto-button-spinner" aria-hidden="true" />
                      四视图生成中...
                    </>
                  ) : isGroupCharacter(selectedCharacter) ? (
                    "群像不支持四视图"
                  ) : (
                    "AI生成四视图"
                  )}
                </button>
                <button
                  type="button"
                  className="auto-outline-button"
                  disabled={Boolean(
                    imageGenerating[
                      `${activeProjectId}:character:${selectedCharacter.id}`
                    ],
                  ) || Boolean(selectedCharacter.imageTask)}
                  onClick={() => void generateCharacterTextImage()}
                >
                  {imageGenerating[
                    `${activeProjectId}:character:${selectedCharacter.id}`
                  ] === "character-text" ? (
                    <>
                      <span className="auto-button-spinner" aria-hidden="true" />
                      文生图中...
                    </>
                  ) : (
                    "AI文生图"
                  )}
                </button>
              </div>
              <label>
                角色名称
                <input
                  value={selectedCharacter.name}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      name: event.target.value,
                    })
                  }
                />
              </label>
              <div className="drawer-two-col">
                <label>
                  性别
                  <select
                    value={selectedCharacter.gender}
                    onChange={(event) =>
                      setSelectedCharacter({
                        ...selectedCharacter,
                        gender: event.target.value,
                      })
                    }
                  >
                    <option>男</option>
                    <option>女</option>
                    <option>未知</option>
                  </select>
                </label>
                <label>
                  年龄
                  <input
                    value={selectedCharacter.age}
                    onChange={(event) =>
                      setSelectedCharacter({
                        ...selectedCharacter,
                        age: event.target.value,
                      })
                    }
                  />
                </label>
              </div>
              <label>
                职业 / 身份
                <input
                  value={selectedCharacter.role}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      role: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                形象设定
                <textarea
                  value={selectedCharacter.description}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      description: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                人物小传
                <textarea
                  value={selectedCharacter.backstory}
                  onChange={(event) =>
                    setSelectedCharacter({
                      ...selectedCharacter,
                      backstory: event.target.value,
                    })
                  }
                />
              </label>
            </div>
            <div className="auto-drawer-foot">
              <button
                type="button"
                className="auto-outline-button"
                onClick={() => setSelectedCharacter(null)}
              >
                暂存退出
              </button>
              <button
                type="button"
                className="auto-primary-button"
                onClick={() => saveCharacter(selectedCharacter)}
              >
                保存角色
              </button>
            </div>
          </aside>
        </div>
      )}
      {selectedScene && (
        <div
          className="auto-modal-backdrop auto-ai-drawer-layer"
          onClick={() => setSelectedScene(null)}
        >
          <aside
            className="auto-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="auto-drawer-head">
              <div>
                <span className="auto-eyebrow">SCENE PROFILE</span>
                <h2>编辑场景</h2>
                <p>生成场景图后会同步到所有关联分镜，保持空间和光线一致。</p>
              </div>
              <button type="button" onClick={() => setSelectedScene(null)}>
                ×
              </button>
            </div>
            <div className="auto-drawer-body">
              <label className="drawer-image-field">
                <span>场景基准图</span>
                <LoadingImage src={selectedScene.image} alt="" />
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadImage("scene", selectedScene.id, file);
                  }}
                />
                <small>点击上传或替换场景图</small>
              </label>
              <button
                type="button"
                className="auto-outline-button drawer-image-download"
                disabled={!selectedScene.image.trim()}
                onClick={() => void downloadImageUrl(selectedScene.image, `${selectedScene.name}-场景图片`)}
              >
                下载当前图片
              </button>
              <label>
                图片风格
                <select
                  value={selectedScene.style || DEFAULT_IMAGE_STYLE}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      style: event.target.value,
                    })
                  }
                >
                  {IMAGE_STYLE_PRESETS.map((style) => (
                    <option key={style.value} value={style.value}>
                      {style.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="drawer-ai-actions">
                <button
                  type="button"
                  className="auto-primary-button"
                  disabled={Boolean(
                    imageGenerating[`${activeProjectId}:scene:${selectedScene.id}`],
                  ) || Boolean(selectedScene.imageTask)}
                  onClick={() => void generateSceneImage()}
                >
                  {imageGenerating[
                    `${activeProjectId}:scene:${selectedScene.id}`
                  ] === "scene" ? (
                    <>
                      <span className="auto-button-spinner" aria-hidden="true" />
                      场景生成中...
                    </>
                  ) : (
                    "AI生成场景"
                  )}
                </button>
              </div>
              <label>
                场景名称
                <input
                  value={selectedScene.name}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      name: event.target.value,
                    })
                  }
                />
              </label>
              <label>
                时间 / 内外
                <select
                  value={selectedScene.time}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      time: event.target.value,
                    })
                  }
                >
                  <option>日 / 内</option>
                  <option>日 / 外</option>
                  <option>夜 / 内</option>
                  <option>夜 / 外</option>
                  <option>黄昏 / 外</option>
                </select>
              </label>
              <label>
                场景设定
                <textarea
                  className="drawer-large-textarea"
                  value={selectedScene.description}
                  onChange={(event) =>
                    setSelectedScene({
                      ...selectedScene,
                      description: event.target.value,
                    })
                  }
                />
              </label>
              <div className="auto-note-box">
                <span>ⓘ</span>
                <p>生成的场景图会作为关联分镜的参考图发送给视频工作流。</p>
              </div>
            </div>
            <div className="auto-drawer-foot">
              <button
                type="button"
                className="auto-outline-button"
                onClick={() => setSelectedScene(null)}
              >
                暂存退出
              </button>
              <button
                type="button"
                className="auto-primary-button"
                onClick={() => saveScene(selectedScene)}
              >
                保存场景
              </button>
            </div>
          </aside>
        </div>
      )}
      <button
        type="button"
        className={`auto-assistant-fab ${assistantOpen ? "is-open" : ""}`}
        onClick={() => setAssistantOpen((value) => !value)}
        aria-label="打开 AI 助手"
        title="AI 助手"
      >
        <span aria-hidden="true">✦</span>
      </button>
      {assistantOpen && (
        <section
          className="auto-assistant-panel"
          style={{ transform: `translate(${assistantPosition.x}px, ${assistantPosition.y}px)` }}
          aria-label="AI 助手对话框"
        >
          <div
            className="auto-assistant-head"
            onPointerDown={assistantDragStart}
            onPointerMove={assistantDragMove}
            onPointerUp={assistantDragEnd}
            onPointerCancel={assistantDragEnd}
          >
            <div><strong>AI 助手</strong><small>{title || "当前剧本"}</small></div>
            <button type="button" onClick={() => setAssistantOpen(false)} aria-label="关闭 AI 助手">×</button>
          </div>
          <div ref={assistantMessagesRef} className="auto-assistant-messages">
            {!assistantMessages.length && <div className="auto-assistant-empty">可以问我场次问题、人物特点，或直接修改剧本与分镜。</div>}
            {assistantMessages.map((item) => (
              <div className={`auto-assistant-message is-${item.role}`} key={item.id}>
                {item.role === "assistant" && item.thinkingSummary && (() => {
                  const expanded = assistantExpandedThinking.includes(item.id);
                  return <div className="auto-assistant-thought">
                    <button type="button" aria-expanded={expanded} onClick={() => setAssistantExpandedThinking((current) => expanded ? current.filter((id) => id !== item.id) : [...current, item.id])}>
                      <span>思考摘要</span><span aria-hidden="true">{expanded ? "⌃" : "⌄"}</span>
                    </button>
                    {expanded && <div>{item.thinkingSummary}</div>}
                  </div>;
                })()}
                <div className="auto-assistant-bubble">{item.content}</div>
                {item.attachments?.map((attachment) => <img key={attachment.url} src={attachment.url} alt={attachment.name || "附件"} />)}
              </div>
            ))}
            {assistantBusy && assistantThinking && <div className="auto-assistant-thinking-live" aria-live="polite"><strong>思考摘要</strong><div>{assistantThinking}</div></div>}
            {assistantBusy && assistantStreamingAnswer && <div className="auto-assistant-message is-assistant is-streaming" aria-live="polite"><div className="auto-assistant-bubble">{assistantStreamingAnswer}<span className="auto-assistant-caret" aria-hidden="true" /></div></div>}
            {assistantPending.length > 0 && (
              <div className="auto-assistant-confirm">
                <strong>需要确认的操作</strong><p>{assistantPending[0].summary}</p>
                <div><button type="button" className="auto-outline-button" onClick={cancelAssistantCommands}>取消全部</button><button type="button" className="auto-primary-button" onClick={() => void confirmAssistantCommand()}>确认执行 ({assistantPending.length})</button></div>
              </div>
            )}
          </div>
          {assistantUndoAvailable && <button type="button" className="auto-assistant-undo" onClick={undoAssistantChange}>撤销最近一次助手修改</button>}
          {assistantAttachments.length > 0 && <div className="auto-assistant-attachments">{assistantAttachments.map((item) => <span key={item.url}>{item.name || "图片"}<button type="button" onClick={() => setAssistantAttachments((current) => current.filter((x) => x.url !== item.url))}>×</button></span>)}</div>}
          <div className="auto-assistant-compose">
            <input ref={assistantFileRef} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadAssistantFile(file); event.currentTarget.value = ""; }} />
            <button type="button" className="auto-assistant-attach" onClick={() => assistantFileRef.current?.click()} aria-label="添加图片">＋</button>
            <textarea value={assistantInput} onChange={(event) => setAssistantInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendAssistantMessage(); } }} placeholder="描述你想修改或生成的内容…" rows={2} />
            <button type="button" className="auto-primary-button" disabled={assistantBusy || !assistantInput.trim()} onClick={() => void sendAssistantMessage()}>{assistantBusy ? "…" : "发送"}</button>
          </div>
        </section>
      )}
    </div>
  );
}
