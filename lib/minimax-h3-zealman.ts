import type {
  MiniMaxH3PollResult,
  MiniMaxH3QueueResult,
  MiniMaxH3Request,
  MiniMaxH3SubmitResult,
  MiniMaxH3VideoMode,
  MiniMaxH3WorkflowProfile,
} from "./minimax-h3";

type ZealmanResponse = Record<string, unknown>;
type WorkflowNode = { inputs?: Record<string, unknown>; [key: string]: unknown };
type WorkflowTemplate = Record<string, WorkflowNode>;

const ZEALMAN_REQUEST_TIMEOUT_MS = 100_000;

const DEFAULT_WORKFLOWS: Record<MiniMaxH3VideoMode, string> = {
  text2video: "U03-minimax_h3_light2v-文生视频加速版API-V2",
  "image2video-first": "U02-minimax_h3_图生视频基础版-V2",
  "image2video-first-last": "U02-minimax_h3_图生视频基础版-V2",
  "image2video-camera": "U02-minimax_h3_图生视频基础版-V2",
  reference2video: "U06-9图版API-V5",
};

const DIRECTOR_WORKFLOW_ENV_NAME = "MINIMAX_H3_ZEALMAN_WORKFLOW_DIRECTOR";

const WORKFLOW_ENV_NAMES: Record<MiniMaxH3VideoMode, string> = {
  text2video: "MINIMAX_H3_ZEALMAN_WORKFLOW_TEXT2VIDEO",
  "image2video-first": "MINIMAX_H3_ZEALMAN_WORKFLOW_IMAGE2VIDEO",
  "image2video-first-last": "MINIMAX_H3_ZEALMAN_WORKFLOW_IMAGE2VIDEO_FIRST_LAST",
  "image2video-camera": "MINIMAX_H3_ZEALMAN_WORKFLOW_IMAGE2VIDEO_CAMERA",
  reference2video: "MINIMAX_H3_ZEALMAN_WORKFLOW_REFERENCE2VIDEO",
};

function getBaseUrl(): string {
  const value = process.env.MINIMAX_H3_ZEALMAN_URL?.trim();
  if (!value) throw new Error("未配置 MINIMAX_H3_ZEALMAN_URL");
  return value.replace(/\/$/, "");
}

async function fetchWithTimeout(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ZEALMAN_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Zealman 请求超过 ${ZEALMAN_REQUEST_TIMEOUT_MS / 1000} 秒未响应`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function isZealmanConfigured(): boolean {
  return Boolean(process.env.MINIMAX_H3_ZEALMAN_URL?.trim());
}

function workflowId(mode: MiniMaxH3VideoMode, profile: MiniMaxH3WorkflowProfile = "standard"): string {
  if (profile === "director") {
    const directorWorkflow = process.env[DIRECTOR_WORKFLOW_ENV_NAME]?.trim();
    if (!directorWorkflow) {
      throw new Error(`未配置 ${DIRECTOR_WORKFLOW_ENV_NAME}，请先填写 Zealman 导演台工作流 ID`);
    }
    return directorWorkflow;
  }
  return process.env[WORKFLOW_ENV_NAMES[mode]]?.trim() || DEFAULT_WORKFLOWS[mode];
}

async function parseResponse(response: Response): Promise<ZealmanResponse> {
  const text = await response.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    /* 保留原始响应，便于上游错误信息定位。 */
  }
  if (!json || typeof json !== "object") return { raw: json };
  return json as ZealmanResponse;
}

function readableError(data: ZealmanResponse, fallback: string): string {
  const detail = data.error || data.message || data.node_errors;
  if (!detail) {
    const raw = typeof data.raw === "string" ? data.raw.replace(/\s+/g, " ").trim() : "";
    return raw ? `${fallback}：${raw.slice(0, 500)}` : fallback;
  }
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  return text.length > 5000 ? `${text.slice(0, 5000)}…` : text;
}

function responseTaskId(data: ZealmanResponse): string | null {
  const nested = data.data && typeof data.data === "object" ? data.data as ZealmanResponse : null;
  const candidates = [data.prompt_id, data.task_id, data.id, nested?.prompt_id, nested?.task_id, nested?.id];
  return candidates.find((value): value is string => typeof value === "string" && value.trim().length > 0)?.trim() || null;
}

function dimensions(input: MiniMaxH3Request): [number, number] {
  const aspect = String(input.videoAspectRatio || process.env.MINIMAX_H3_ASPECT_RATIO || "16:9");
  if (aspect === "9:16") return [480, 864];
  if (aspect === "4:3") return [640, 480];
  if (aspect === "3:4") return [480, 640];
  if (aspect === "1:1") return [576, 576];
  return [864, 480];
}

function imageDataFromUrl(value: string): { body: Uint8Array; contentType: string; filename: string } | null {
  const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  if (!match) return null;
  return {
    body: Buffer.from(match[2], "base64"),
    contentType: match[1],
    filename: `h3-input-${Date.now()}.png`,
  };
}

async function uploadImage(baseUrl: string, imageUrl: string): Promise<string> {
  const dataImage = imageDataFromUrl(imageUrl);
  let body: ArrayBuffer | Uint8Array;
  let contentType = "application/octet-stream";
  let filename = "h3-input.png";

  if (dataImage) {
    body = dataImage.body;
    contentType = dataImage.contentType;
    filename = dataImage.filename;
  } else {
    const parsed = new URL(imageUrl);
    const host = parsed.hostname.toLowerCase();
    if (!/^https?:$/.test(parsed.protocol) || host === "localhost" || host.endsWith(".localhost") || /^127\.|^10\.|^192\.168\.|^169\.254\./.test(host)) {
      throw new Error("H3 参考图必须是公开的 http(s) URL 或 data:image URL");
    }
    const response = await fetchWithTimeout(parsed, { cache: "no-store" });
    if (!response.ok) throw new Error(`下载 H3 参考图失败：HTTP ${response.status}`);
    body = await response.arrayBuffer();
    contentType = response.headers.get("content-type") || contentType;
    filename = parsed.pathname.split("/").pop() || filename;
  }

  const form = new FormData();
  form.append("file", new Blob([body as BlobPart], { type: contentType }), filename);
  form.append("overwrite", "true");
  const response = await fetchWithTimeout(`${baseUrl}/api/comfy/upload/file`, { method: "POST", body: form, cache: "no-store" });
  const data = await parseResponse(response);
  if (!response.ok || typeof data.name !== "string") {
    throw new Error(`上传 H3 参考图失败：${readableError(data, `HTTP ${response.status}`)}`);
  }
  return data.name;
}

async function uploadMedia(baseUrl: string, mediaUrl: string, filename: string): Promise<string> {
  const parsed = new URL(mediaUrl);
  const host = parsed.hostname.toLowerCase();
  if (!/^https?:$/.test(parsed.protocol) || host === "localhost" || host.endsWith(".localhost") || /^127\.|^10\.|^192\.168\.|^169\.254\./.test(host)) {
    throw new Error("媒体地址必须是公开的 http(s) URL");
  }
  const response = await fetchWithTimeout(parsed, { cache: "no-store" });
  if (!response.ok) throw new Error(`下载媒体失败：HTTP ${response.status}`);
  const contentType = response.headers.get("content-type") || "application/octet-stream";
  const form = new FormData();
  form.append("file", new Blob([await response.arrayBuffer()], { type: contentType }), filename);
  form.append("overwrite", "true");
  const uploadResponse = await fetchWithTimeout(`${baseUrl}/api/comfy/upload/file`, { method: "POST", body: form, cache: "no-store" });
  const data = await parseResponse(uploadResponse);
  if (!uploadResponse.ok || typeof data.name !== "string") {
    throw new Error(`上传媒体失败：${readableError(data, `HTTP ${uploadResponse.status}`)}`);
  }
  return data.name;
}

type ApiConfig = {
  enabledParams?: Record<string, unknown>;
  formValues?: Record<string, unknown>;
};

type ZealmanWorkflowConfig = {
  apiConfig: ApiConfig;
  workflowTemplate: WorkflowTemplate;
};

async function readWorkflowConfig(baseUrl: string, id: string): Promise<ZealmanWorkflowConfig> {
  const response = await fetchWithTimeout(`${baseUrl}/api/workflow/config/${encodeURIComponent(id)}`, { cache: "no-store" });
  const data = await parseResponse(response);
  if (
    !response.ok
    || !data.api_config
    || typeof data.api_config !== "object"
    || !data.workflow_template
    || typeof data.workflow_template !== "object"
  ) {
    if (response.status === 404) {
      throw new Error(`Zealman 工作流接口返回 HTTP 404，当前地址可能不是 Zealman 服务或端口映射已失效：${baseUrl}`);
    }
    throw new Error(`读取 Zealman 工作流配置失败：${readableError(data, `HTTP ${response.status}`)}`);
  }
  return {
    apiConfig: data.api_config as ApiConfig,
    workflowTemplate: data.workflow_template as WorkflowTemplate,
  };
}

function enabledKeys(config: ApiConfig): string[] {
  return Object.entries(config.enabledParams || {})
    .filter(([, enabled]) => enabled === true)
    .map(([key]) => key);
}

function firstKey(keys: string[], predicate: (key: string) => boolean): string | null {
  return keys.find(predicate) || null;
}

function promptKey(keys: string[], values: Record<string, unknown>): string | null {
  return firstKey(keys, (key) => key.endsWith(":prompt") || key.endsWith(":text")) || firstKey(keys, (key) => {
    const value = values[key];
    return key.endsWith(":value") && typeof value === "string";
  });
}

function durationKey(keys: string[], values: Record<string, unknown>): string | null {
  return firstKey(keys, (key) => key.endsWith(":value") && typeof values[key] === "number");
}

function setRequired(inputValues: Record<string, unknown>, key: string | null, value: unknown, label: string): void {
  if (!key) throw new Error(`Zealman 工作流缺少可配置的${label}参数`);
  inputValues[key] = value;
}

async function buildInputValues(
  baseUrl: string,
  input: MiniMaxH3Request,
  imageNames: string[],
): Promise<{ inputValues: Record<string, unknown>; workflowTemplate: WorkflowTemplate }> {
  const profile = input.workflowProfile || "standard";
  const id = workflowId(input.mode, profile);
  const config = await readWorkflowConfig(baseUrl, id);
  const keys = enabledKeys(config.apiConfig);
  const values = config.apiConfig.formValues || {};
  const [width, height] = dimensions(input);
  const duration = Math.max(4, Math.min(15, Math.round(input.duration || 4)));
  // 先带上 Zealman 保存的默认参数，避免未开放到网页的必填节点参数丢失。
  const inputValues: Record<string, unknown> = { ...values };
  const prompt = [input.prompt.trim(), input.cameraScript?.trim()].filter(Boolean).join("\n");

  setRequired(inputValues, promptKey(keys, values), prompt, "提示词");
  const durationInputKey = durationKey(keys, values);
  if (profile === "standard") {
    setRequired(inputValues, durationInputKey, duration, "时长");
  } else if (durationInputKey) {
    inputValues[durationInputKey] = duration;
  }

  const widthKey = firstKey(keys, (key) => key.includes(":自定义宽") || key.endsWith(":width"));
  const heightKey = firstKey(keys, (key) => key.includes(":自定义高") || key.endsWith(":height"));
  if (profile === "standard") {
    setRequired(inputValues, widthKey, width, "宽度");
    setRequired(inputValues, heightKey, height, "高度");
  } else {
    if (widthKey) inputValues[widthKey] = width;
    if (heightKey) inputValues[heightKey] = height;
  }

  // 图片节点即使未在面板中开放，也需要纳入参数清理，避免 Zealman 保存的
  // 示例图片继续作为默认值传入 H3 多参考工作流。
  const imageKeys = Array.from(new Set([...keys, ...Object.keys(values)].filter((key) => key.endsWith(":image"))));
  if (imageKeys.length < imageNames.length) {
    throw new Error(`Zealman 工作流只开放 ${imageKeys.length} 个参考图参数，当前需要 ${imageNames.length} 个`);
  }
  // Zealman 会把工作流保存的 formValues 一并带入任务。先清空全部图片槽位，
  // 再按网页上传顺序写入实际图片，避免模板中的默认女性或示例图片混入任务。
  imageKeys.forEach((key) => { inputValues[key] = ""; });
  imageNames.forEach((name, index) => { inputValues[imageKeys[index]] = name; });
  if (imageNames.length) {
    if (input.mode === "image2video-first" || input.mode === "image2video-camera") {
      if (imageKeys.length > 1) inputValues[imageKeys[1]] = imageNames[0];
    }
  }
  return { inputValues, workflowTemplate: config.workflowTemplate };
}

function applyInputValues(workflowTemplate: WorkflowTemplate, inputValues: Record<string, unknown>): WorkflowTemplate {
  const workflow = JSON.parse(JSON.stringify(workflowTemplate)) as WorkflowTemplate;
  for (const [key, value] of Object.entries(inputValues)) {
    const separator = key.indexOf(":");
    if (separator <= 0) continue;
    const node = workflow[key.slice(0, separator)];
    if (!node) continue;
    node.inputs = node.inputs || {};
    node.inputs[key.slice(separator + 1)] = value;
  }
  repairH3AttentionConnection(workflow);
  return workflow;
}

function repairH3AttentionConnection(workflow: WorkflowTemplate): void {
  const attentionEntry = Object.entries(workflow).find(([, node]) => node.class_type === "MiniMaxLowVRAMAttention");
  const chunkEntry = Object.entries(workflow).find(([, node]) => node.class_type === "MiniMaxChunkFeedForward");
  if (!attentionEntry || !chunkEntry) return;

  const attentionInputs = attentionEntry[1].inputs || {};
  if (!Array.isArray(attentionInputs.model)) {
    // 部分 U02 单图模板漏保存这条连接，补回 H3 的标准模型链路。
    attentionEntry[1].inputs = { ...attentionInputs, model: [chunkEntry[0], 0] };
  }
}

async function submitDirectComfyPrompt(
  baseUrl: string,
  workflowTemplate: WorkflowTemplate,
  inputValues: Record<string, unknown>,
): Promise<MiniMaxH3SubmitResult> {
  const response = await fetchWithTimeout(`${baseUrl}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: applyInputValues(workflowTemplate, inputValues),
      client_id: crypto.randomUUID(),
    }),
    cache: "no-store",
  });
  const data = await parseResponse(response);
  const taskId = responseTaskId(data);
  if (!response.ok || !taskId) {
    return {
      raw: data,
      taskId: null,
      error: `Zealman H3 直连 ComfyUI 提交失败：${readableError(data, `HTTP ${response.status}，响应字段：${Object.keys(data).join(",") || "无"}`)}`,
    };
  }
  return { raw: { ...data, direct_prompt: true }, taskId };
}

async function submitZealmanWorkflowById(
  baseUrl: string,
  workflowIdValue: string,
  inputValues: Record<string, unknown>,
  workflowTemplate: WorkflowTemplate,
): Promise<MiniMaxH3SubmitResult> {
  const response = await fetchWithTimeout(`${baseUrl}/api/workflow/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      workflow_id: workflowIdValue,
      input_values: inputValues,
      client_id: crypto.randomUUID(),
    }),
    cache: "no-store",
  });
  const data = await parseResponse(response);
  const taskId = responseTaskId(data);
  if (!response.ok || data.success === false || !taskId) {
    return {
      raw: data,
      taskId: null,
      error: `Zealman 工作流提交失败：${readableError(data, `HTTP ${response.status}`)}`,
    };
  }
  return { raw: data, taskId };
}

async function freeMemory(baseUrl: string): Promise<void> {
  await fetchWithTimeout(`${baseUrl}/api/comfy/proxy/free`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ unload_models: true, free_memory: true }),
    cache: "no-store",
  }).catch(() => undefined);
}

// 图片复制到永久存储后再释放工作流资源，避免释放动作删除尚未复制的输出文件。
export async function releaseZealmanMemory(): Promise<void> {
  await freeMemory(getBaseUrl());
}

export async function submitZealmanH3Video(input: MiniMaxH3Request): Promise<MiniMaxH3SubmitResult> {
  const baseUrl = getBaseUrl();
  if ((input.referenceVideoUrls?.length || 0) > 0 || (input.referenceAudioUrls?.length || 0) > 0) {
    throw new Error("当前 Zealman H3 API 工作流只开放参考图片参数，参考视频/音频请先改用支持对应输入的工作流");
  }

  const imageUrls = input.mode === "image2video-first-last"
    ? [input.startImageUrl, input.endImageUrl]
    : input.mode === "reference2video"
      ? [input.startImageUrl, ...(input.referenceImageUrls || [])]
      : [input.imageUrl || input.startImageUrl];
  const imageNames: string[] = [];
  for (const imageUrl of imageUrls) {
    if (imageUrl?.trim()) imageNames.push(await uploadImage(baseUrl, imageUrl.trim()));
  }
  if (input.mode === "image2video-first-last" && imageNames.length !== 2) {
    return { raw: null, taskId: null, error: "H3 首尾帧模式需要首帧和尾帧图片" };
  }
  if ((input.mode === "image2video-first" || input.mode === "image2video-camera") && imageNames.length !== 1) {
    return { raw: null, taskId: null, error: "H3 图生视频模式需要一张参考图片" };
  }
  if (input.mode === "reference2video" && !imageNames.length) {
    return { raw: null, taskId: null, error: "H3 多参考模式至少需要一张参考图片" };
  }

  const { inputValues, workflowTemplate } = await buildInputValues(baseUrl, input, imageNames);
  return submitZealmanWorkflowById(baseUrl, workflowId(input.mode, input.workflowProfile || "standard"), inputValues, workflowTemplate);
}

function outputFromResults(data: ZealmanResponse): { filename: string; subfolder: string; type: string } | null {
  const results = Array.isArray(data.results) ? data.results : [];
  const video = results.find((item) => {
    if (!item || typeof item !== "object" || typeof (item as { url?: unknown }).url !== "string") return false;
    const candidate = item as { type?: unknown; url: string };
    return candidate.type === "video" || /\.(mp4|webm|mov|mkv)$/i.test(candidate.url);
  }) as { url: string } | undefined;
  if (!video) return null;
  const url = new URL(video.url, getBaseUrl());
  const parts = url.pathname.split("/").filter(Boolean);
  const outputIndex = parts.indexOf("output");
  const filename = parts.pop() || "";
  const subfolder = outputIndex >= 0 ? parts.slice(outputIndex + 1).join("/") : "";
  return filename ? { filename, subfolder, type: "output" } : null;
}

// 通过 Zealman 的 ComfyUI 代理同时处理中断中的任务和排队中的任务。
export async function cancelZealmanH3VideoTask(taskId: string): Promise<{ cancelled: boolean; error?: string }> {
  const baseUrl = getBaseUrl();
  const requests = [
    { path: "/api/comfy/proxy/interrupt", body: { prompt_id: taskId } },
    { path: "/api/comfy/proxy/queue", body: { delete: [taskId] } },
  ];
  const errors: string[] = [];
  let cancelled = false;
  for (const request of requests) {
    try {
      const response = await fetchWithTimeout(baseUrl + request.path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
        cache: "no-store",
      });
      const data = await parseResponse(response);
      if (response.ok && data.success !== false && data.error === undefined) {
        cancelled = true;
      } else {
        errors.push(readableError(data, "HTTP " + response.status));
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "请求失败");
    }
  }
  return cancelled ? { cancelled: true } : { cancelled: false, error: errors.join("；") || "Zealman 未提供任务取消接口" };
}

export async function queryZealmanH3VideoResult(taskId: string): Promise<MiniMaxH3PollResult> {
  const baseUrl = getBaseUrl();
  const response = await fetchWithTimeout(`${baseUrl}/api/workflow/result?prompt_id=${encodeURIComponent(taskId)}`, { cache: "no-store" });
  const data = await parseResponse(response);
  if (!response.ok) return { raw: data, filename: null, subfolder: "", type: "output", failed: true, failMessage: `Zealman H3 查询失败：HTTP ${response.status}` };
  if (data.pending !== false) return { raw: data, filename: null, subfolder: "", type: "output" };
  if (data.error) return { raw: data, filename: null, subfolder: "", type: "output", failed: true, failMessage: readableError(data, "Zealman H3 工作流执行失败") };
  const output = outputFromResults(data);
  if (!output) return { raw: data, filename: null, subfolder: "", type: "output", failed: true, failMessage: "Zealman H3 已结束但没有返回视频文件" };
  return { raw: data, ...output };
}

export type ZealmanAudioPollResult = {
  raw: unknown;
  sourceUrl: string | null;
  failed?: boolean;
  failMessage?: string;
};

function outputUrlFromResults(data: ZealmanResponse, kind: "audio" | "video"): string | null {
  const results = Array.isArray(data.results) ? data.results : [];
  const suffix = kind === "audio" ? /\.(mp3|wav|m4a|aac|flac|ogg)(?:\?|$)/i : /\.(mp4|webm|mov|mkv)(?:\?|$)/i;
  const item = results.find((value) => {
    if (!value || typeof value !== "object" || typeof (value as { url?: unknown }).url !== "string") return false;
    const candidate = value as { type?: unknown; url: string };
    return candidate.type === kind || suffix.test(candidate.url);
  }) as { url: string } | undefined;
  return item?.url || null;
}

export async function fetchZealmanOutputUrl(sourceUrl: string): Promise<Response> {
  return fetchWithTimeout(new URL(sourceUrl, getBaseUrl()), { cache: "no-store" });
}

const DEFAULT_TTS_WORKFLOW = "N2-单人声音克隆FishAudio S2pro";
const DEFAULT_LIPSYNC_WORKFLOW = "U11-Minimax-图片音频对口型API";

function workflowValueKeys(config: ApiConfig): string[] {
  return Array.from(new Set([...enabledKeys(config), ...Object.keys(config.formValues || {})]));
}

function firstWorkflowKey(keys: string[], suffixes: string[]): string | null {
  return keys.find((key) => suffixes.some((suffix) => key.endsWith(suffix))) || null;
}

export async function submitZealmanTtsWorkflow(input: string | {
  text: string;
  language?: string;
  referenceAudioUrl?: string;
  voiceId?: string;
}): Promise<ZealmanAudioPollResult & { taskId: string | null; error?: string; referenceSupported?: boolean }> {
  const request = typeof input === "string" ? { text: input } : input;
  const baseUrl = getBaseUrl();
  const workflow = process.env.AUTO_ZEALMAN_TTS_WORKFLOW?.trim() || DEFAULT_TTS_WORKFLOW;
  const config = await readWorkflowConfig(baseUrl, workflow);
  const keys = workflowValueKeys(config.apiConfig);
  const inputValues: Record<string, unknown> = { ...(config.apiConfig.formValues || {}) };
  const textKey = firstWorkflowKey(enabledKeys(config.apiConfig), [":text", ":prompt"])
    || firstWorkflowKey(keys, [":text", ":prompt"]);
  if (!textKey) throw new Error("5090 TTS 工作流缺少文本输入参数");
  inputValues[textKey] = request.text.trim().slice(0, 5000);
  let referenceSupported = true;
  if (request.referenceAudioUrl?.trim()) {
    const audioKey = firstWorkflowKey(keys, [":audio", ":reference_audio", ":ref_audio", ":audio_prompt"]);
    if (audioKey) {
      inputValues[audioKey] = await uploadMedia(baseUrl, request.referenceAudioUrl.trim(), `aimj-voice-reference-${Date.now()}.mp3`);
    } else {
      referenceSupported = false;
    }
  }
  if (request.voiceId?.trim()) {
    const voiceKey = firstWorkflowKey(keys, [":voice_id", ":voice", ":speaker"]);
    if (voiceKey) inputValues[voiceKey] = request.voiceId.trim();
  }
  // FishAudio 工作流中的语言字段属于 Whisper 参考音频识别节点，不接受 en-US 这类网页语言代码；
  // 保留工作流的 auto 默认值，让 Whisper 识别参考音频，让 FishAudio 根据翻译后的文本自动判断发音语言。
  keys.filter((key) => key.endsWith(":filename_prefix")).forEach((key) => { inputValues[key] = "aimj_tts"; });
  const result = await submitZealmanWorkflowById(baseUrl, workflow, inputValues, config.workflowTemplate);
  return { raw: result.raw, sourceUrl: null, taskId: result.taskId, referenceSupported, ...(result.error ? { error: result.error } : {}) };
}

export async function submitZealmanLipSyncWorkflow(input: {
  imageUrl: string;
  audioUrl: string;
  width?: number;
  height?: number;
}): Promise<{ raw: unknown; taskId: string | null; error?: string }> {
  const baseUrl = getBaseUrl();
  const workflow = process.env.AUTO_ZEALMAN_LIPSYNC_WORKFLOW?.trim() || DEFAULT_LIPSYNC_WORKFLOW;
  const config = await readWorkflowConfig(baseUrl, workflow);
  const keys = workflowValueKeys(config.apiConfig);
  const inputValues: Record<string, unknown> = { ...(config.apiConfig.formValues || {}) };
  const imageKeys = keys.filter((key) => key.endsWith(":image"));
  const audioKey = firstWorkflowKey(enabledKeys(config.apiConfig), [":audio"]) || firstWorkflowKey(keys, [":audio"]);
  if (!imageKeys.length || !audioKey) throw new Error("5090 口型同步工作流缺少图片或音频输入参数");
  const imageName = await uploadImage(baseUrl, input.imageUrl);
  const audioName = await uploadMedia(baseUrl, input.audioUrl, `aimj-lipsync-${Date.now()}.mp3`);
  imageKeys.forEach((key) => { inputValues[key] = imageName; });
  inputValues[audioKey] = audioName;
  const durationKey = firstWorkflowKey(keys, [":duration"]);
  if (durationKey) inputValues[durationKey] = 0;
  const widthKey = firstWorkflowKey(keys, [":自定义宽", ":width"]);
  const heightKey = firstWorkflowKey(keys, [":自定义高", ":height"]);
  if (widthKey && input.width) inputValues[widthKey] = Math.max(64, Math.round(input.width));
  if (heightKey && input.height) inputValues[heightKey] = Math.max(64, Math.round(input.height));
  keys.filter((key) => key.endsWith(":filename_prefix")).forEach((key) => { inputValues[key] = "aimj_lipsync"; });
  return submitZealmanWorkflowById(baseUrl, workflow, inputValues, config.workflowTemplate);
}

export async function queryZealmanAudioResult(taskId: string): Promise<ZealmanAudioPollResult> {
  const response = await fetchWithTimeout(`${getBaseUrl()}/api/workflow/result?prompt_id=${encodeURIComponent(taskId)}`, { cache: "no-store" });
  const data = await parseResponse(response);
  if (!response.ok) return { raw: data, sourceUrl: null, failed: true, failMessage: `音频工作流查询失败：HTTP ${response.status}` };
  if (data.error) return { raw: data, sourceUrl: null, failed: true, failMessage: readableError(data, "音频工作流执行失败") };
  const sourceUrl = outputUrlFromResults(data, "audio");
  if (sourceUrl) return { raw: data, sourceUrl };
  if (data.pending !== false) return { raw: data, sourceUrl: null };
  return { raw: data, sourceUrl: null, failed: true, failMessage: "TTS 工作流已结束但没有返回音频文件" };
}

export async function queryZealmanLipSyncResult(taskId: string): Promise<{ raw: unknown; sourceUrl: string | null; failed?: boolean; failMessage?: string }> {
  const response = await fetchWithTimeout(`${getBaseUrl()}/api/workflow/result?prompt_id=${encodeURIComponent(taskId)}`, { cache: "no-store" });
  const data = await parseResponse(response);
  if (!response.ok) return { raw: data, sourceUrl: null, failed: true, failMessage: `口型同步查询失败：HTTP ${response.status}` };
  if (data.error) return { raw: data, sourceUrl: null, failed: true, failMessage: readableError(data, "口型同步工作流执行失败") };
  const sourceUrl = outputUrlFromResults(data, "video");
  if (sourceUrl) return { raw: data, sourceUrl };
  if (data.pending !== false) return { raw: data, sourceUrl: null };
  return { raw: data, sourceUrl: null, failed: true, failMessage: "口型同步工作流已结束但没有返回视频文件" };
}

export async function queryZealmanH3Queue(taskId: string): Promise<MiniMaxH3QueueResult> {
  const response = await fetchWithTimeout(`${getBaseUrl()}/api/comfy/queue-status`, { cache: "no-store" });
  const data = await parseResponse(response);
  if (!response.ok) throw new Error(`Zealman H3 队列查询失败：HTTP ${response.status}`);
  // 兼容不同 Zealman 版本的队列字段；只有拿到真实排位时才返回位置，避免伪造数据。
  const asCount = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : null;
  const asItems = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
  const taskIdFromItem = (value: unknown): string | null => {
    if (Array.isArray(value)) return typeof value[1] === "string" ? value[1] : null;
    if (!value || typeof value !== "object") return null;
    const item = value as Record<string, unknown>;
    const candidate = item.prompt_id ?? item.task_id ?? item.id;
    return typeof candidate === "string" ? candidate : null;
  };
  const runningItems = asItems(data.queue_running ?? data.running_queue);
  const pendingItems = asItems(data.queue_pending ?? data.pending_queue);
  const running = asCount(data.running) ?? runningItems.length;
  const pending = asCount(data.pending) ?? pendingItems.length;
  const total = asCount(data.total) ?? running + pending;
  const runningIndex = runningItems.findIndex((item) => taskIdFromItem(item) === taskId);
  const pendingIndex = pendingItems.findIndex((item) => taskIdFromItem(item) === taskId);
  const isRunning = data.is_running === true || data.busy === true || runningIndex >= 0;
  const explicitPosition = asCount(data.position ?? data.queue_position);
  const position = explicitPosition !== null
    ? explicitPosition
    : runningIndex >= 0
      ? 1
      : pendingIndex >= 0
        ? running + pendingIndex + 1
        : null;
  const ahead = asCount(data.ahead ?? data.queue_ahead) ?? (position === null ? null : position - 1);
  return { running, pending, total, position, ahead, isRunning };
}

export async function fetchZealmanH3Output(taskId: string, filename: string, subfolder: string, type: string, range?: string | null): Promise<Response> {
  const result = await queryZealmanH3VideoResult(taskId);
  if (!result.filename || result.filename !== filename || result.subfolder !== subfolder || result.type !== type) {
    return new Response("H3 输出文件不存在", { status: 404 });
  }
  const data = result.raw as ZealmanResponse;
  const items = Array.isArray(data.results) ? data.results : [];
  const video = items.find((item) => {
    if (!item || typeof item !== "object" || typeof (item as { url?: unknown }).url !== "string") return false;
    const candidate = item as { type?: unknown; url: string };
    return candidate.type === "video" || candidate.url.includes(filename);
  }) as { url: string } | undefined;
  if (!video) return new Response("H3 输出文件不存在", { status: 404 });
  const url = new URL(video.url, getBaseUrl());
  return fetchWithTimeout(url, { cache: "no-store", headers: range ? { Range: range } : undefined });
}

export type ZealmanImageWorkflowMode = "character-sheet" | "text2image";

export type ZealmanImageSubmitResult = {
  raw: unknown;
  taskId: string | null;
  error?: string;
};

export type ZealmanImagePollResult = {
  raw: unknown;
  filename: string | null;
  subfolder: string;
  type: string;
  sourceUrl?: string;
  failed?: boolean;
  failMessage?: string;
};

const DEFAULT_IMAGE_WORKFLOWS: Record<ZealmanImageWorkflowMode, string> = {
  "character-sheet": "T10-Krea2做剧图像4视图",
  text2image: "A01-文生图-Qwen2512高清放大",
};

const IMAGE_WORKFLOW_ENV_NAMES: Record<ZealmanImageWorkflowMode, string> = {
  "character-sheet": "MINIMAX_H3_ZEALMAN_WORKFLOW_CHARACTER_SHEET",
  text2image: "MINIMAX_H3_ZEALMAN_WORKFLOW_TEXT2IMAGE",
};

function imageWorkflowId(mode: ZealmanImageWorkflowMode): string {
  return process.env[IMAGE_WORKFLOW_ENV_NAMES[mode]]?.trim() || DEFAULT_IMAGE_WORKFLOWS[mode];
}

function inputKeys(config: ApiConfig): string[] {
  return Array.from(new Set([...enabledKeys(config), ...Object.keys(config.formValues || {})]));
}

function chooseImagePromptKey(keys: string[], mode: ZealmanImageWorkflowMode): string | null {
  const promptKeys = keys.filter((key) => key.endsWith(":prompt") || key.endsWith(":text"));
  if (mode === "character-sheet") {
    return promptKeys.filter((key) => key.endsWith(":prompt")).at(-1) || promptKeys.at(-1) || null;
  }
  return promptKeys.find((key) => key.endsWith(":text")) || promptKeys.at(0) || null;
}

function setImageSize(values: Record<string, unknown>, keys: string[], width: number, height: number): void {
  const widthKeys = keys.filter((key) => key.endsWith(":width"));
  const heightKeys = keys.filter((key) => key.endsWith(":height"));
  if (widthKeys.length) values[widthKeys.at(-1)!] = width;
  if (heightKeys.length) values[heightKeys.at(-1)!] = height;
}

function freshImageSeed(): number {
  // ComfyUI 的 Seed 节点使用 32 位无符号整数，不能直接传入毫秒时间戳。
  return Math.floor(Math.random() * 0x100000000);
}

export async function submitZealmanImageWorkflow(input: {
  mode: ZealmanImageWorkflowMode;
  prompt: string;
  referenceImageUrl?: string;
}): Promise<ZealmanImageSubmitResult> {
  const baseUrl = getBaseUrl();
  const config = await readWorkflowConfig(baseUrl, imageWorkflowId(input.mode));
  const keys = inputKeys(config.apiConfig);
  const inputValues: Record<string, unknown> = { ...(config.apiConfig.formValues || {}) };
  const promptKey = chooseImagePromptKey(keys, input.mode);
  if (!promptKey) throw new Error("图片工作流缺少正向提示词参数");
  inputValues[promptKey] = input.prompt.trim().slice(0, 6000);

  if (input.referenceImageUrl?.trim()) {
    const imageName = await uploadImage(baseUrl, input.referenceImageUrl.trim());
    const imageKeys = keys.filter((key) => key.endsWith(":image"));
    if (!imageKeys.length) throw new Error("角色四视图工作流缺少参考图参数");
    imageKeys.forEach((key) => { inputValues[key] = imageName; });
  }

  keys.filter((key) => key.endsWith(":seed")).forEach((key) => {
    if (typeof inputValues[key] === "number") inputValues[key] = freshImageSeed();
  });
  keys.filter((key) => key.endsWith(":filename_prefix")).forEach((key) => {
    inputValues[key] = input.mode === "character-sheet" ? "auto_character_sheet" : "auto_text_to_image";
  });
  if (input.mode === "character-sheet") setImageSize(inputValues, keys, 1536, 1024);

  const response = await fetchWithTimeout(`${baseUrl}/api/workflow/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      workflow_id: imageWorkflowId(input.mode),
      input_values: inputValues,
      client_id: crypto.randomUUID(),
    }),
    cache: "no-store",
  });
  const data = await parseResponse(response);
  if (!response.ok || data.success === false || typeof data.prompt_id !== "string") {
    const directResult = await submitDirectComfyPrompt(baseUrl, config.workflowTemplate, inputValues);
    if (directResult.taskId) return directResult;
    return { raw: { standard: data, direct: directResult.raw }, taskId: null, error: directResult.error };
  }
  return { raw: data, taskId: data.prompt_id };
}

function imageOutputFromResults(data: ZealmanResponse): { filename: string; subfolder: string; type: string; sourceUrl: string } | null {
  const results = Array.isArray(data.results) ? data.results : [];
  const image = results.find((item) => {
    if (!item || typeof item !== "object" || typeof (item as { url?: unknown }).url !== "string") return false;
    const candidate = item as { type?: unknown; url: string };
    return candidate.type === "image" || /\.(png|jpe?g|webp|gif)(?:\?|$)/i.test(candidate.url);
  }) as { url: string; type?: string } | undefined;
  if (!image) return null;
  const url = new URL(image.url, getBaseUrl());
  const filename = url.searchParams.get("filename") || url.pathname.split("/").filter(Boolean).pop() || "";
  const subfolder = url.searchParams.get("subfolder") || "";
  const type = url.searchParams.get("type") || "output";
  return filename ? { filename, subfolder, type, sourceUrl: image.url } : null;
}

export async function queryZealmanImageResult(taskId: string): Promise<ZealmanImagePollResult> {
  const response = await fetchWithTimeout(`${getBaseUrl()}/api/workflow/result?prompt_id=${encodeURIComponent(taskId)}`, { cache: "no-store" });
  const data = await parseResponse(response);
  if (!response.ok) return { raw: data, filename: null, subfolder: "", type: "output", failed: true, failMessage: `图片工作流查询失败：HTTP ${response.status}` };
  if (data.error) return { raw: data, filename: null, subfolder: "", type: "output", failed: true, failMessage: readableError(data, "图片工作流执行失败") };
  const output = imageOutputFromResults(data);
  if (!output) return { raw: data, filename: null, subfolder: "", type: "output" };
  return { raw: data, ...output };
}

export async function fetchZealmanImageOutput(taskId: string, filename: string, subfolder: string, type: string): Promise<Response> {
  const result = await queryZealmanImageResult(taskId);
  if (!result.filename || result.filename !== filename || result.subfolder !== subfolder || result.type !== type || !result.sourceUrl) {
    return new Response("图片输出文件不存在", { status: 404 });
  }
  return fetchWithTimeout(new URL(result.sourceUrl, getBaseUrl()), { cache: "no-store" });
}
