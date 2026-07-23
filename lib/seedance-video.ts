export type SeedanceVideoMode = "text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera";
export type SeedanceVideoModelKey = "seedance-mini" | "seedance-pro";
export type SeedanceUiResolution = "720p" | "1080p";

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

function buildPrompt(input: SeedanceVideoRequest): string {
  const promptParts: string[] = [];
  if (input.mode === "image2video-first-last") {
    promptParts.push("参考素材说明：图片1为首帧参考，图片2为尾帧参考。");
  } else if (input.mode === "image2video-first" || input.mode === "image2video-camera") {
    promptParts.push("参考素材说明：图片1为主要参考图。");
  }
  if ((input.referenceVideoUrl || "").trim()) {
    promptParts.push("参考素材说明：视频1为构图、运镜或节奏参考。");
  }
  if ((input.referenceAudioUrl || "").trim()) {
    promptParts.push("参考素材说明：音频1为背景音乐或节奏参考。");
  }
  const prompt = (input.prompt || "").trim();
  if (prompt) promptParts.push(prompt);
  const camera = (input.cameraScript || "").trim();
  if (camera) promptParts.push(`Camera notes: ${camera}`);
  return promptParts.filter(Boolean).join("\n");
}

function buildContent(input: SeedanceVideoRequest): Array<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = [];
  const prompt = buildPrompt(input);

  if (prompt) {
    content.push({
      type: "text",
      text: prompt,
    });
  }

  if (input.mode === "image2video-first-last") {
    const first = (input.startImageUrl || "").trim();
    const last = (input.endImageUrl || "").trim();
    if (!first || !last) {
      throw new Error("First-last mode requires both startImageUrl and endImageUrl");
    }
    content.push({
      type: "image_url",
      role: "reference_image",
      image_url: { url: first },
    });
    content.push({
      type: "image_url",
      role: "reference_image",
      image_url: { url: last },
    });
  } else if (input.mode === "image2video-first" || input.mode === "image2video-camera") {
    const first = (input.imageUrl || input.startImageUrl || "").trim();
    if (!first) throw new Error("Image-to-video mode requires imageUrl");
    content.push({
      type: "image_url",
      role: "reference_image",
      image_url: { url: first },
    });
  }

  const referenceVideoUrl = (input.referenceVideoUrl || "").trim();
  if (referenceVideoUrl) {
    content.push({
      type: "video_url",
      role: "reference_video",
      video_url: { url: referenceVideoUrl },
    });
  }

  const referenceAudioUrl = (input.referenceAudioUrl || "").trim();
  if (referenceAudioUrl) {
    content.push({
      type: "audio_url",
      role: "reference_audio",
      audio_url: { url: referenceAudioUrl },
    });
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
