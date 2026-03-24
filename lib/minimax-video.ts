/**
 * MiniMax 开放平台视频生成（与即梦火山链路独立）
 * 文档：文生视频 / 图生视频 / 首尾帧 / 运镜(Director) 等见 https://platform.minimaxi.com/docs/
 */

export type MiniMaxVideoMode = "text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera";

/** 与制作页一致：MiniMax（海螺）仅 768p / 1080p */
export type MiniMaxUiResolution = "768p" | "1080p";

/** 接口入参容错：720p/480p 等按 768p 提交 MiniMax */
export function coerceMiniMaxUiResolution(r: unknown): MiniMaxUiResolution {
  return r === "1080p" ? "1080p" : "768p";
}

export interface MiniMaxVideoRequest {
  mode: MiniMaxVideoMode;
  prompt: string;
  duration?: number;
  resolution?: MiniMaxUiResolution;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
}

export interface MiniMaxSubmitResult {
  raw: unknown;
  taskId: string | null;
  error?: string;
}

export interface MiniMaxPollResult {
  raw: unknown;
  videoUrl: string | null;
  failed?: boolean;
  failMessage?: string;
}

function getEnv(name: string, required = true): string {
  const value = process.env[name]?.trim();
  if (!value && required) throw new Error(`Missing environment variable: ${name}`);
  return value || "";
}

function getOptionalEnv(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v || undefined;
}

function apiBase(): string {
  return getOptionalEnv("MINIMAX_API_BASE") || "https://api.minimaxi.com";
}

/** UI 清晰度 -> MiniMax API 的 resolution 枚举（768P / 1080P） */
export function mapUiResolutionToMiniMax(res: MiniMaxUiResolution | undefined, _mode: MiniMaxVideoMode): string {
  const r = res || "768p";
  return r === "1080p" ? "1080P" : "768P";
}

function clampDuration(sec: number | undefined): number {
  const n = typeof sec === "number" && sec > 0 ? Math.round(sec) : 6;
  if (n <= 6) return 6;
  return 10;
}

function promptOptimizer(): boolean {
  const v = process.env.MINIMAX_PROMPT_OPTIMIZER?.trim().toLowerCase();
  if (v === "false" || v === "0") return false;
  return true;
}

function modelForMode(mode: MiniMaxVideoMode, hasFirstFrame: boolean): string {
  if (mode === "image2video-first-last") {
    return getOptionalEnv("MINIMAX_MODEL_FIRST_LAST") || "MiniMax-Hailuo-02";
  }
  if (mode === "image2video-camera") {
    if (hasFirstFrame) {
      return getOptionalEnv("MINIMAX_MODEL_CAMERA_I2V") || "I2V-01-Director";
    }
    return getOptionalEnv("MINIMAX_MODEL_CAMERA_T2V") || "T2V-01-Director";
  }
  if (mode === "image2video-first") {
    return getOptionalEnv("MINIMAX_MODEL_IMAGE2VIDEO") || "MiniMax-Hailuo-2.3";
  }
  return getOptionalEnv("MINIMAX_MODEL_TEXT2VIDEO") || "MiniMax-Hailuo-2.3";
}

function buildSubmitBody(input: MiniMaxVideoRequest): Record<string, unknown> {
  const duration = clampDuration(input.duration);
  const resolution = mapUiResolutionToMiniMax(input.resolution, input.mode);
  let prompt = (input.prompt || "").trim();
  if (input.cameraScript?.trim()) {
    prompt = [prompt, `运镜与镜头说明：${input.cameraScript.trim()}`].filter(Boolean).join("\n");
  }

  if (input.mode === "image2video-first-last") {
    const model = modelForMode(input.mode, true);
    const body: Record<string, unknown> = {
      model,
      prompt,
      duration,
      resolution,
      first_frame_image: input.startImageUrl?.trim(),
      last_frame_image: input.endImageUrl?.trim(),
      prompt_optimizer: promptOptimizer(),
    };
    return body;
  }

  if (input.mode === "image2video-first" || input.mode === "image2video-camera") {
    const img = (input.imageUrl || input.startImageUrl || "").trim();
    const model = modelForMode(input.mode, !!img);
    const body: Record<string, unknown> = {
      model,
      prompt,
      duration,
      resolution,
      prompt_optimizer: promptOptimizer(),
    };
    if (img) body.first_frame_image = img;
    return body;
  }

  // text2video
  const body: Record<string, unknown> = {
    model: modelForMode("text2video", false),
    prompt,
    duration,
    resolution,
    prompt_optimizer: promptOptimizer(),
  };
  return body;
}

function readBaseResp(data: Record<string, unknown>): { ok: boolean; msg: string; code: number } {
  const br = data.base_resp as Record<string, unknown> | undefined;
  const raw = br?.status_code;
  const code =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number.parseInt(raw, 10)
        : Number.NaN;
  const codeNum = Number.isFinite(code) ? code : -1;
  const msg = String(br?.status_msg ?? "");
  return { ok: codeNum === 0, msg, code: codeNum };
}

export async function submitMiniMaxVideo(input: MiniMaxVideoRequest): Promise<MiniMaxSubmitResult> {
  const key = getEnv("MINIMAX_API_KEY");
  const base = apiBase().replace(/\/$/, "");
  const body = buildSubmitBody(input);

  if (input.mode === "image2video-first-last") {
    if (!body.first_frame_image || !body.last_frame_image) {
      return { raw: null, taskId: null, error: "首尾帧模式需要首帧、尾帧图片 URL" };
    }
  }
  if (
    (input.mode === "image2video-first" || input.mode === "image2video-camera") &&
    body.first_frame_image == null
  ) {
    if (input.mode === "image2video-first") {
      return { raw: null, taskId: null, error: "图生视频需要参考图（首帧）URL" };
    }
    // 运镜无图时走文生 Director，不强制 first_frame
  }

  const res = await fetch(`${base}/v1/video_generation`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    /* keep text */
  }

  if (!res.ok) {
    const err =
      json && typeof json === "object"
        ? JSON.stringify(json)
        : text || `HTTP ${res.status}`;
    return { raw: json, taskId: null, error: err };
  }

  if (!json || typeof json !== "object") {
    return { raw: json, taskId: null, error: "MiniMax 返回非 JSON" };
  }

  const data = json as Record<string, unknown>;
  const { ok, msg } = readBaseResp(data);
  if (!ok) {
    return { raw: json, taskId: null, error: msg || `MiniMax 错误码 ${readBaseResp(data).code}` };
  }

  const taskId = data.task_id;
  if (typeof taskId !== "string" || !taskId.trim()) {
    return { raw: json, taskId: null, error: "MiniMax 未返回 task_id" };
  }

  return { raw: json, taskId: taskId.trim() };
}

function normalizeTaskStatus(status: unknown): string {
  return String(status ?? "")
    .trim()
    .toLowerCase();
}

function isMiniMaxProcessing(st: string): boolean {
  return ["preparing", "queueing", "processing", "waiting", "running", "pending"].includes(st);
}

function isMiniMaxSuccess(st: string): boolean {
  return st === "success" || st === "succeeded" || st === "done";
}

function isMiniMaxFailed(st: string): boolean {
  return st === "fail" || st === "failed" || st === "error" || st === "cancelled" || st === "canceled";
}

async function retrieveMiniMaxFileDownloadUrl(fileId: string): Promise<string | null> {
  const key = getEnv("MINIMAX_API_KEY");
  const base = apiBase().replace(/\/$/, "");
  const fid = fileId.trim();

  const parseRetrieve = (json: unknown): string | null => {
    if (!json || typeof json !== "object") return null;
    const data = json as Record<string, unknown>;
    const br = readBaseResp(data);
    if (!br.ok) return null;
    const file = data.file as Record<string, unknown> | undefined;
    const u =
      (typeof file?.download_url === "string" && file.download_url) ||
      (typeof file?.file_url === "string" && file.file_url) ||
      (typeof data.download_url === "string" && data.download_url) ||
      null;
    return u?.trim() || null;
  };

  const q = new URLSearchParams({ file_id: fid });
  let res = await fetch(`${base}/v1/files/retrieve?${q.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  let text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  let url = parseRetrieve(json);
  if (url) return url;

  if (res.status === 405 || res.status === 404) {
    res = await fetch(`${base}/v1/files/retrieve`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file_id: fid }),
      cache: "no-store",
    });
    text = await res.text();
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    url = parseRetrieve(json);
  }
  return url;
}

export async function queryMiniMaxVideoResult(taskId: string): Promise<MiniMaxPollResult> {
  const key = getEnv("MINIMAX_API_KEY");
  const base = apiBase().replace(/\/$/, "");
  const q = new URLSearchParams({ task_id: taskId.trim() });
  const res = await fetch(`${base}/v1/query/video_generation?${q.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
  });

  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    return { raw: text, videoUrl: null, failed: true, failMessage: text || "查询结果非 JSON" };
  }

  if (!res.ok) {
    return {
      raw: json,
      videoUrl: null,
      failed: true,
      failMessage: typeof json === "object" ? JSON.stringify(json) : text || `HTTP ${res.status}`,
    };
  }

  if (!json || typeof json !== "object") {
    return { raw: json, videoUrl: null, failed: true, failMessage: "查询返回异常" };
  }

  const data = json as Record<string, unknown>;
  const br = readBaseResp(data);
  if (br.code > 0) {
    return { raw: json, videoUrl: null, failed: true, failMessage: br.msg || `status_code ${br.code}` };
  }

  const st = normalizeTaskStatus(data.status);
  if (isMiniMaxFailed(st)) {
    return {
      raw: json,
      videoUrl: null,
      failed: true,
      failMessage: String(data.error_msg ?? data.message ?? br.msg ?? "视频任务失败"),
    };
  }

  if (isMiniMaxSuccess(st)) {
    const direct =
      typeof data.video_url === "string"
        ? data.video_url.trim()
        : typeof (data as { download_url?: string }).download_url === "string"
          ? String((data as { download_url?: string }).download_url).trim()
          : "";
    if (direct && /^https?:\/\//i.test(direct)) {
      return { raw: json, videoUrl: direct };
    }
    const fileId = data.file_id;
    if (typeof fileId !== "string" || !fileId.trim()) {
      return { raw: json, videoUrl: null, failed: true, failMessage: "成功但未返回 file_id 或可播放 URL" };
    }
    const url = await retrieveMiniMaxFileDownloadUrl(fileId);
    if (!url) {
      return { raw: json, videoUrl: null, failed: true, failMessage: "已生成但无法解析下载地址，请检查 files/retrieve 返回" };
    }
    return { raw: json, videoUrl: url };
  }

  if (isMiniMaxProcessing(st) || !st) {
    return { raw: json, videoUrl: null };
  }

  // 未知状态：继续当处理中，避免误判失败
  return { raw: json, videoUrl: null };
}
