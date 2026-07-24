export type SeedanceVideoMode = "text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera";
export type SeedanceVideoModelKey = "seedance-mini" | "seedance-pro";
export type SeedanceUiResolution = "720p" | "1080p";

export type SeedanceImageRole = "reference_image" | "first_frame" | "last_frame";

export interface SeedanceReferenceImage {
  url: string;
  role?: SeedanceImageRole;
  /** 仅用于拼装提示词说明，不会原样透传给 API */
  label?: string;
}

export interface SeedanceVideoRequest {
  modelKey: SeedanceVideoModelKey;
  mode: SeedanceVideoMode;
  prompt: string;
  duration?: number;
  resolution?: SeedanceUiResolution;
  videoAspectRatio?: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  /** 额外角色/场景等参考图；与 first/last 可并存 */
  referenceImages?: SeedanceReferenceImage[];
  referenceVideoUrl?: string;
  referenceAudioUrl?: string;
  generateAudio?: boolean;
  cameraScript?: string;
}

export interface SeedanceSubmitResult {
  raw: unknown;
  taskId: string | null;
  error?: string;
}

export interface SeedancePollResult {
  raw: unknown;
  videoUrl: string | null;
  audioUrl?: string | null;
  failed?: boolean;
  failMessage?: string;
}

export function toSeedanceUserError(error: string): string {
  if (!error.includes("InputImageSensitiveContentDetected.PrivacyInformation")) return error;
  return "Seedance 拦截了参考图：系统判定其中可能包含真实人物或可识别的个人隐私信息。即使图片由 AI 生成，过于写实或接近真人照片的人脸也可能触发该审核。请替换为虚构角色设定图，避免使用真人照片、名人肖像或高度写实的证件照式正脸图后重试。";
}

function getOptionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function getSeedanceApiKey(): string {
  const key = getOptionalEnv("SEEDANCE_API_KEY") || getOptionalEnv("ARK_API_KEY");
  if (!key) throw new Error("Missing environment variable: SEEDANCE_API_KEY");
  return key;
}

function apiBase(): string {
  return (getOptionalEnv("SEEDANCE_API_BASE") || "https://ark.cn-beijing.volces.com").replace(/\/$/, "");
}

function modelIdFor(modelKey: SeedanceVideoModelKey): string {
  if (modelKey === "seedance-pro") {
    const configured = getOptionalEnv("SEEDANCE_MODEL_2_0") || getOptionalEnv("SEEDANCE_MODEL_PRO");
    if (!configured) {
      throw new Error("Seedance 2.0 is not configured yet. Set SEEDANCE_MODEL_2_0 after purchase.");
    }
    return configured;
  }
  const configured = getOptionalEnv("SEEDANCE_MODEL_MINI") || "doubao-seedance-2-0-mini-260615";
  // 兼容服务器旧环境变量写法，统一使用 Ark generations/tasks 的模型 ID。
  if (configured === "Doubao-Seedance-2.0-mini-260615") return "doubao-seedance-2-0-mini-260615";
  return configured;
}

export function coerceSeedanceUiResolution(
  modelKey: SeedanceVideoModelKey,
  resolution: unknown
): SeedanceUiResolution {
  if (modelKey === "seedance-mini") return "720p";
  return resolution === "1080p" ? "1080p" : "720p";
}

function clampDuration(duration: number | undefined): number {
  const value = Math.round(Number(duration) || 5);
  return Math.max(4, Math.min(15, value));
}

export type SeedanceMediaKind = "image" | "video" | "audio";

export interface SeedanceMediaItem {
  kind: SeedanceMediaKind;
  /** 提示词中的编号名：图片1 / 视频1 / 音频1 */
  token: string;
  url: string;
  role?: SeedanceImageRole | "reference_video" | "reference_audio";
  label: string;
}

/**
 * 与 content 数组中同类型资源的出现顺序严格一致：
 * - 图片1/2/... 按 image_url 顺序
 * - 视频1/... 按 video_url 顺序
 * - 音频1/... 按 audio_url 顺序
 */
export function buildSeedanceMediaPlan(input: {
  mode: SeedanceVideoMode;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  referenceImages?: SeedanceReferenceImage[];
  referenceVideoUrl?: string;
  referenceAudioUrl?: string;
}): SeedanceMediaItem[] {
  const items: SeedanceMediaItem[] = [];
  const seenImageKeys = new Set<string>();

  const pushImage = (url: string | undefined, role: SeedanceImageRole, label: string) => {
    const u = (url || "").trim();
    if (!u) return;
    const key = `${role}::${u}`;
    if (seenImageKeys.has(key) || seenImageKeys.has(`any::${u}`)) return;
    seenImageKeys.add(key);
    seenImageKeys.add(`any::${u}`);
    const imageCount = items.filter((x) => x.kind === "image").length + 1;
    items.push({
      kind: "image",
      token: `图片${imageCount}`,
      url: u,
      role,
      label: (label || "").trim() || (role === "first_frame" ? "首帧" : role === "last_frame" ? "尾帧" : "参考图"),
    });
  };

  const start = (input.startImageUrl || "").trim();
  const end = (input.endImageUrl || "").trim();
  const main = (input.imageUrl || "").trim();

  // 1) 首尾帧 / 主参考图优先编号，方便在提示词里写「首帧为图片1，尾帧为图片2」
  if (input.mode === "image2video-first-last") {
    pushImage(start, "first_frame", "首帧");
    pushImage(end, "last_frame", "尾帧");
  } else if (input.mode === "image2video-first" || input.mode === "image2video-camera") {
    pushImage(main || start, "first_frame", "首帧/主参考");
    // 若同时带了尾帧（例如邻接镜头勾选），继续编号
    if (end && end !== (main || start)) pushImage(end, "last_frame", "尾帧");
  } else {
    // text2video：可选首尾帧 / 主图 + 多参考图
    if (start) pushImage(start, "first_frame", "首帧");
    if (end) pushImage(end, "last_frame", "尾帧");
    if (main) pushImage(main, "reference_image", "主参考图");
  }

  // 2) 角色/场景等额外参考图
  for (const item of input.referenceImages || []) {
    const role = item.role || "reference_image";
    pushImage(item.url, role, item.label || "参考图");
  }

  // 3) 视频 / 音频
  const videoUrl = (input.referenceVideoUrl || "").trim();
  if (videoUrl) {
    const videoCount = items.filter((x) => x.kind === "video").length + 1;
    items.push({
      kind: "video",
      token: `视频${videoCount}`,
      url: videoUrl,
      role: "reference_video",
      label: "参考视频",
    });
  }
  const audioUrl = (input.referenceAudioUrl || "").trim();
  if (audioUrl) {
    const audioCount = items.filter((x) => x.kind === "audio").length + 1;
    items.push({
      kind: "audio",
      token: `音频${audioCount}`,
      url: audioUrl,
      role: "reference_audio",
      label: "参考音频",
    });
  }

  return items;
}

function buildMediaLegend(media: SeedanceMediaItem[]): string {
  if (!media.length) return "";
  const lines = media.map((item) => `${item.token}=${item.label}`);
  return `素材编号（请在提示词中使用这些编号指代对应资源）：${lines.join("；")}。`;
}

function buildAutoMediaHints(media: SeedanceMediaItem[]): string {
  const images = media.filter((x) => x.kind === "image");
  const first = images.find((x) => x.role === "first_frame");
  const last = images.find((x) => x.role === "last_frame");
  const videos = media.filter((x) => x.kind === "video");
  const audios = media.filter((x) => x.kind === "audio");
  const hints: string[] = [];
  if (first && last) {
    hints.push(`首帧为${first.token}，尾帧定格为${last.token}。`);
  } else if (first) {
    hints.push(`以${first.token}为首帧/主参考构图。`);
  } else if (last) {
    hints.push(`尾帧定格为${last.token}。`);
  }
  if (videos[0]) {
    hints.push(`可参考${videos[0].token}的构图、运镜或节奏。`);
  }
  if (audios[0]) {
    hints.push(`全程使用${audios[0].token}作为背景音乐/节奏参考。`);
  }
  return hints.join("");
}

function buildFictionalCharacterGuard(media: SeedanceMediaItem[]): string {
  if (!media.some((item) => item.kind === "image")) return "";
  return "人物与角色均为虚构的 AI 生成形象，不是现实中的个人、公众人物或真实照片主体。图片仅用于保持虚构角色的外观、服装、场景和构图一致性；请按虚构角色进行演绎，不识别、不还原任何真实身份信息。";
}

/** 把用户提示词里的中文标签（如 角色：林野）尽量替换成 图片N */
export function rewritePromptWithMediaTokens(
  prompt: string,
  media: SeedanceMediaItem[],
  nameBindings?: Array<{ name: string; token: string }>
): string {
  let next = prompt || "";
  const bindings = [...(nameBindings || [])]
    .filter((x) => (x.name || "").trim() && (x.token || "").trim())
    .sort((a, b) => b.name.trim().length - a.name.trim().length);

  for (const item of bindings) {
    const name = item.name.trim();
    const token = item.token.trim();
    const tagged = `${token}（${name}）`;
    if (next.includes(tagged)) continue;
    if (!next.includes(name)) continue;
    next = next.split(name).join(tagged);
  }

  // 已有「图片1」字样时不重复注入自动说明
  return next;
}

function buildPrompt(input: SeedanceVideoRequest): string {
  const media = buildSeedanceMediaPlan(input);
  const promptParts: string[] = [];
  const legend = buildMediaLegend(media);
  if (legend) promptParts.push(legend);
  const autoHints = buildAutoMediaHints(media);
  if (autoHints) promptParts.push(autoHints);
  const fictionalCharacterGuard = buildFictionalCharacterGuard(media);
  if (fictionalCharacterGuard) promptParts.push(fictionalCharacterGuard);
  const prompt = (input.prompt || "").trim();
  if (prompt) promptParts.push(prompt);
  const camera = (input.cameraScript || "").trim();
  if (camera) promptParts.push(`运镜备注：${camera}`);
  return promptParts.filter(Boolean).join("\n");
}

function buildContent(input: SeedanceVideoRequest): Array<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = [];
  const media = buildSeedanceMediaPlan(input);
  const prompt = buildPrompt(input);

  if (input.mode === "image2video-first-last") {
    const first = (input.startImageUrl || "").trim();
    const last = (input.endImageUrl || "").trim();
    if (!first || !last) {
      throw new Error("First-last mode requires both startImageUrl and endImageUrl");
    }
  } else if (input.mode === "image2video-first" || input.mode === "image2video-camera") {
    const first = (input.imageUrl || input.startImageUrl || "").trim();
    if (!first && !media.some((x) => x.kind === "image" && x.role === "first_frame")) {
      throw new Error("Image-to-video mode requires imageUrl");
    }
  }

  if (prompt) {
    content.push({
      type: "text",
      text: prompt,
    });
  }

  // content 中图片顺序必须与「图片N」编号一致；角色统一 reference_image（与官方示例一致）
  for (const item of media) {
    if (item.kind === "image") {
      content.push({
        type: "image_url",
        role: "reference_image",
        image_url: { url: item.url },
      });
    } else if (item.kind === "video") {
      content.push({
        type: "video_url",
        role: "reference_video",
        video_url: { url: item.url },
      });
    } else if (item.kind === "audio") {
      content.push({
        type: "audio_url",
        role: "reference_audio",
        audio_url: { url: item.url },
      });
    }
  }

  return content;
}

function buildSubmitBody(input: SeedanceVideoRequest): Record<string, unknown> {
  return {
    model: modelIdFor(input.modelKey),
    content: buildContent(input),
    resolution: coerceSeedanceUiResolution(input.modelKey, input.resolution),
    ratio: input.videoAspectRatio?.trim() || "16:9",
    duration: clampDuration(input.duration),
    generate_audio: input.generateAudio === true,
    watermark: false,
  };
}

function normalizeErrorMessage(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === "string") return raw.trim() || null;
  if (typeof raw !== "object") return null;

  const rec = raw as Record<string, unknown>;
  const direct =
    (typeof rec.message === "string" && rec.message) ||
    (typeof rec.error === "string" && rec.error) ||
    null;
  if (direct) return direct.trim() || null;

  const errorObj = rec.error;
  if (errorObj && typeof errorObj === "object") {
    const err = errorObj as Record<string, unknown>;
    const code = typeof err.code === "string" ? err.code.trim() : "";
    const message = typeof err.message === "string" ? err.message.trim() : "";
    return [code, message].filter(Boolean).join(": ") || null;
  }

  return null;
}

async function fetchSeedanceJson(
  url: string,
  init: RequestInit
): Promise<{ res: Response; json: unknown; text: string }> {
  const res = await fetch(url, { ...init, cache: "no-store" });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return { res, json, text };
}

export async function submitSeedanceVideo(input: SeedanceVideoRequest): Promise<SeedanceSubmitResult> {
  const body = buildSubmitBody(input);
  const { res, json, text } = await fetchSeedanceJson(`${apiBase()}/api/v3/contents/generations/tasks`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getSeedanceApiKey()}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    return {
      raw: json,
      taskId: null,
      error: normalizeErrorMessage(json) || text || `HTTP ${res.status}`,
    };
  }

  if (!json || typeof json !== "object") {
    return { raw: json, taskId: null, error: "Seedance returned a non-JSON response" };
  }

  const rec = json as Record<string, unknown>;
  const taskId = typeof rec.id === "string" ? rec.id.trim() : "";
  if (!taskId) {
    return {
      raw: json,
      taskId: null,
      error: normalizeErrorMessage(json) || "Seedance did not return a task id",
    };
  }

  return { raw: json, taskId };
}

function pickTaskRecord(raw: unknown, taskId: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id === "string" && rec.id.trim() === taskId) return rec;

  const items = rec.items;
  if (!Array.isArray(items)) return null;

  const exact = items.find(
    (item) =>
      item &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).id === "string" &&
      String((item as Record<string, unknown>).id).trim() === taskId
  );
  if (exact && typeof exact === "object") return exact as Record<string, unknown>;

  const first = items[0];
  return first && typeof first === "object" ? (first as Record<string, unknown>) : null;
}

function isSucceeded(status: string): boolean {
  return status === "succeeded";
}

function isFailed(status: string): boolean {
  return status === "failed" || status === "expired" || status === "cancelled" || status === "canceled";
}

function isProcessing(status: string): boolean {
  return status === "queued" || status === "running" || status === "";
}

function readUrlLike(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (!value || typeof value !== "object") return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec.url === "string") return rec.url.trim() || null;
  return null;
}

function extractTaskOutputUrl(task: Record<string, unknown>, kind: "video" | "audio"): string | null {
  const directKeys = kind === "video" ? ["video_url", "videoUrl"] : ["audio_url", "audioUrl"];
  for (const key of directKeys) {
    const value = readUrlLike(task[key]);
    if (value) return value;
  }

  const containerKeys = ["content", "result", "output", "outputs", "data"];
  for (const containerKey of containerKeys) {
    const container = task[containerKey];
    if (!container) continue;

    if (Array.isArray(container)) {
      for (const item of container) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        for (const key of directKeys) {
          const value = readUrlLike(rec[key]);
          if (value) return value;
        }
        const type = String(rec.type ?? "").trim().toLowerCase();
        if (kind === "video" && type === "video_url") {
          const value = readUrlLike(rec.video_url) || readUrlLike(rec.url);
          if (value) return value;
        }
        if (kind === "audio" && type === "audio_url") {
          const value = readUrlLike(rec.audio_url) || readUrlLike(rec.url);
          if (value) return value;
        }
      }
      continue;
    }

    if (typeof container === "object") {
      const rec = container as Record<string, unknown>;
      for (const key of directKeys) {
        const value = readUrlLike(rec[key]);
        if (value) return value;
      }
    }
  }

  return null;
}

async function querySeedanceTask(taskId: string): Promise<{ raw: unknown; task: Record<string, unknown> | null }> {
  const headers = { Authorization: `Bearer ${getSeedanceApiKey()}` };
  const listUrl = `${apiBase()}/api/v3/contents/generations/tasks?filter.task_ids=${encodeURIComponent(taskId)}`;
  const listResp = await fetchSeedanceJson(listUrl, { method: "GET", headers });
  const listTask = pickTaskRecord(listResp.json, taskId);
  if (listResp.res.ok && listTask) return { raw: listResp.json, task: listTask };

  const singleUrl = `${apiBase()}/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`;
  const singleResp = await fetchSeedanceJson(singleUrl, { method: "GET", headers });
  return { raw: singleResp.json, task: pickTaskRecord(singleResp.json, taskId) };
}

export async function querySeedanceVideoResult(taskId: string): Promise<SeedancePollResult> {
  const { raw, task } = await querySeedanceTask(taskId.trim());
  if (!task) {
    return {
      raw,
      videoUrl: null,
      failed: true,
      failMessage: normalizeErrorMessage(raw) || "Seedance task was not found",
    };
  }

  const status = String(task.status ?? "").trim().toLowerCase();
  if (isFailed(status)) {
    return {
      raw,
      videoUrl: null,
      failed: true,
      failMessage: normalizeErrorMessage(task.error) || normalizeErrorMessage(raw) || `Task status: ${status}`,
    };
  }

  const videoUrl = extractTaskOutputUrl(task, "video");
  const audioUrl = extractTaskOutputUrl(task, "audio");

  if (isSucceeded(status) && videoUrl) {
    return { raw, videoUrl, audioUrl };
  }

  if (isSucceeded(status) && !videoUrl) {
    return {
      raw,
      videoUrl: null,
      failed: true,
      failMessage: "Task succeeded but no video_url was returned",
    };
  }

  if (isProcessing(status)) {
    return { raw, videoUrl: null, audioUrl: null };
  }

  return { raw, videoUrl: null, audioUrl: null };
}
