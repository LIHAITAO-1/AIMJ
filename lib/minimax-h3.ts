import { promises as fs } from "node:fs";
import path from "node:path";
import {
  fetchZealmanH3Output,
  isZealmanConfigured,
  cancelZealmanH3VideoTask,
  queryZealmanH3Queue,
  queryZealmanH3VideoResult,
  submitZealmanH3Video,
} from "./minimax-h3-zealman";

export type MiniMaxH3VideoMode =
  | "text2video"
  | "image2video-first"
  | "image2video-first-last"
  | "image2video-camera"
  | "reference2video";

export type MiniMaxH3WorkflowProfile = "standard" | "director";

export interface MiniMaxH3Request {
  mode: MiniMaxH3VideoMode;
  workflowProfile?: MiniMaxH3WorkflowProfile;
  prompt: string;
  duration?: number;
  resolution?: string;
  videoAspectRatio?: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  referenceImageUrls?: string[];
  referenceVideoUrls?: string[];
  referenceAudioUrls?: string[];
  cameraScript?: string;
}

export interface MiniMaxH3SubmitResult {
  raw: unknown;
  taskId: string | null;
  error?: string;
}

export interface MiniMaxH3PollResult {
  raw: unknown;
  filename: string | null;
  subfolder: string;
  type: string;
  failed?: boolean;
  failMessage?: string;
}

export interface MiniMaxH3QueueResult {
  running: number;
  pending: number;
  total: number;
  position: number | null;
  ahead: number | null;
  isRunning: boolean;
}

type ComfyWorkflow = Record<string, Record<string, unknown>>;

function getEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

function getBaseUrl(): string {
  return getEnv("MINIMAX_H3_COMFYUI_URL").replace(/\/$/, "");
}

function workflowSettingNames(mode: MiniMaxH3VideoMode): string[] {
  if (mode === "text2video") {
    return ["MINIMAX_H3_WORKFLOW_TEXT2VIDEO", "MINIMAX_H3_WORKFLOW_JSON"];
  }
  if (mode === "image2video-first-last" || mode === "reference2video") {
    return ["MINIMAX_H3_WORKFLOW_REFERENCE2VIDEO", "MINIMAX_H3_WORKFLOW_IMAGE2VIDEO", "MINIMAX_H3_WORKFLOW_JSON"];
  }
  return ["MINIMAX_H3_WORKFLOW_IMAGE2VIDEO", "MINIMAX_H3_WORKFLOW_TEXT2VIDEO", "MINIMAX_H3_WORKFLOW_JSON"];
}

async function readWorkflow(mode: MiniMaxH3VideoMode): Promise<ComfyWorkflow> {
  for (const name of workflowSettingNames(mode)) {
    const configured = process.env[name]?.trim();
    if (!configured) continue;
    if (configured.startsWith("{")) {
      return JSON.parse(configured) as ComfyWorkflow;
    }
    const filePath = path.isAbsolute(configured) ? configured : path.join(process.cwd(), configured);
    try {
      return JSON.parse(await fs.readFile(filePath, "utf8")) as ComfyWorkflow;
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      if (code === "ENOENT") {
        throw new Error(
          `找不到 H3 工作流文件：${filePath}。请先在 ComfyUI 导出 API Format JSON，并复制到叮咛短剧服务器。`,
        );
      }
      throw new Error(`读取 H3 工作流文件失败：${filePath}`);
    }
  }
  throw new Error(
    `未配置 H3 工作流，请设置 ${workflowSettingNames(mode).join(" 或 ")}（ComfyUI API Format JSON）`,
  );
}

function imageDataFromUrl(value: string): { body: Uint8Array; contentType: string; filename: string } | null {
  const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  if (!match) return null;
  const bytes = Buffer.from(match[2], "base64");
  return { body: bytes, contentType: match[1], filename: `h3-input-${Date.now()}.png` };
}

async function uploadImage(baseUrl: string, imageUrl: string): Promise<string> {
  const dataImage = imageDataFromUrl(imageUrl);
  let body: Uint8Array | ArrayBuffer;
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
    const response = await fetch(parsed, { cache: "no-store" });
    if (!response.ok) throw new Error(`下载 H3 参考图失败：HTTP ${response.status}`);
    body = await response.arrayBuffer();
    contentType = response.headers.get("content-type") || contentType;
    filename = path.basename(parsed.pathname) || filename;
  }

  const form = new FormData();
  form.append("image", new Blob([body as BlobPart], { type: contentType }), filename);
  form.append("overwrite", "true");
  const response = await fetch(`${baseUrl}/upload/image`, { method: "POST", body: form, cache: "no-store" });
  if (!response.ok) throw new Error(`上传 H3 参考图失败：HTTP ${response.status}`);
  const json = (await response.json()) as { name?: string };
  if (!json.name) throw new Error("H3 上传参考图未返回文件名");
  return json.name;
}

function configureReferenceImages(workflow: ComfyWorkflow, imageNames: string[]): void {
  const referenceEntry = Object.entries(workflow).find(([, node]) =>
    /MiniMaxH3ReferenceToVideo/i.test(String(node?.class_type || "")),
  );
  if (!referenceEntry) throw new Error("H3 多媒体参考工作流中没有找到 MiniMaxH3ReferenceToVideo 节点");

  const [, referenceNode] = referenceEntry;
  const referenceInputs = (referenceNode.inputs ||= {}) as Record<string, unknown>;
  const existingLoaders = new Map<number, string>();
  for (const [key, value] of Object.entries(referenceInputs)) {
    const match = key.match(/^ref_images\.ref_image_(\d+)$/);
    if (match && Array.isArray(value) && typeof value[0] === "string") existingLoaders.set(Number(match[1]), value[0]);
    if (match) delete referenceInputs[key];
  }

  for (let index = 0; index < imageNames.length; index += 1) {
    const imageName = imageNames[index];
    let loaderId = existingLoaders.get(index);
    let loader = loaderId ? workflow[loaderId] : undefined;
    if (!loader || String(loader.class_type || "") !== "LoadImage") {
      const baseId = `h3_reference_image_${index}`;
      loaderId = baseId;
      let suffix = 1;
      while (workflow[loaderId]) loaderId = `${baseId}_${suffix++}`;
      loader = { class_type: "LoadImage", inputs: {} };
      workflow[loaderId] = loader;
    }
    const loaderInputs = (loader.inputs ||= {}) as Record<string, unknown>;
    loaderInputs.image = imageName;
    referenceInputs[`ref_images.ref_image_${index}`] = [loaderId, 0];
  }
}

function configureReferenceMedia(workflow: ComfyWorkflow, videoUrls: string[], audioUrls: string[]): void {
  if (!videoUrls.length && !audioUrls.length) return;
  const referenceEntry = Object.entries(workflow).find(([, node]) =>
    /MiniMaxH3ReferenceToVideo/i.test(String(node?.class_type || "")),
  );
  if (!referenceEntry) throw new Error("H3 多参考工作流中没有找到 MiniMaxH3ReferenceToVideo 节点");

  const [, referenceNode] = referenceEntry;
  const inputs = (referenceNode.inputs ||= {}) as Record<string, unknown>;
  for (const key of Object.keys(inputs)) {
    if (/^ref_(videos|video_audios|audios)\./.test(key)) delete inputs[key];
  }

  const addNode = (kind: "video" | "audio", index: number, url: string): string => {
    const baseId = `h3_reference_${kind}_${index}`;
    let nodeId = baseId;
    let suffix = 1;
    while (workflow[nodeId]) nodeId = `${baseId}_${suffix++}`;
    workflow[nodeId] = {
      class_type: kind === "video" ? "AIMJ_LoadRemoteReferenceVideo" : "AIMJ_LoadRemoteReferenceAudio",
      inputs: { url },
    };
    return nodeId;
  };

  for (let index = 0; index < videoUrls.length; index += 1) {
    const nodeId = addNode("video", index, videoUrls[index]);
    inputs[`ref_videos.ref_video_${index}`] = [nodeId, 0];
    inputs[`ref_video_audios.ref_video_audio_${index}`] = [nodeId, 1];
  }
  for (let index = 0; index < audioUrls.length; index += 1) {
    const nodeId = addNode("audio", index, audioUrls[index]);
    inputs[`ref_audios.ref_audio_${index}`] = [nodeId, 0];
  }
}

function updateWorkflow(workflow: ComfyWorkflow, input: MiniMaxH3Request, imageNames: string[] = []): void {
  let promptSet = false;
  let imageIndex = 0;
  const seed = Math.floor(Math.random() * 2 ** 32);
  // H3 官方开源模型支持 4-15 秒输出，统一在服务端约束请求范围。
  const duration = Math.max(4, Math.min(15, Math.round(input.duration || 4)));
  const aspect = String(input.videoAspectRatio || process.env.MINIMAX_H3_ASPECT_RATIO || "16:9");
  // 高清档位会提高分辨率，同时增加显存占用和生成耗时。
  const highQuality = input.resolution === "high";
  const [width, height] = aspect === "9:16"
    ? highQuality ? [720, 1280] : [480, 864]
    : aspect === "4:3"
      ? highQuality ? [960, 720] : [640, 480]
      : aspect === "3:4"
        ? highQuality ? [720, 960] : [480, 640]
        : aspect === "1:1"
          ? highQuality ? [720, 720] : [576, 576]
          : highQuality ? [1280, 720] : [864, 480];

  if (input.mode === "reference2video") {
    configureReferenceImages(workflow, imageNames);
    configureReferenceMedia(workflow, input.referenceVideoUrls || [], input.referenceAudioUrls || []);
  }

  // Official H3 workflows derive `length` from a PrimitiveFloat through a
  // math node. Follow that link instead of relying on a node title or ID.
  const durationNodeIds = new Set<string>();
  const visitedDurationNodes = new Set<string>();
  const findDurationNodes = (value: unknown): void => {
    if (!Array.isArray(value) || typeof value[0] !== "string") return;
    const nodeId = value[0];
    if (visitedDurationNodes.has(nodeId)) return;
    visitedDurationNodes.add(nodeId);
    const node = workflow[nodeId];
    if (!node || typeof node !== "object") return;
    const inputs = (node.inputs ||= {}) as Record<string, unknown>;
    if (String(node.class_type || "") === "PrimitiveFloat" && "value" in inputs) {
      durationNodeIds.add(nodeId);
      return;
    }
    for (const input of Object.values(inputs)) findDurationNodes(input);
  };

  for (const node of Object.values(workflow)) {
    if (!node || typeof node !== "object" || !/MiniMaxH3/i.test(String(node.class_type || ""))) continue;
    findDurationNodes((node.inputs as Record<string, unknown> | undefined)?.length);
  }

  for (const [nodeId, node] of Object.entries(workflow)) {
    if (!node || typeof node !== "object") continue;
    const inputs = (node.inputs ||= {}) as Record<string, unknown>;
    const classType = String(node.class_type || "");
    if (/MiniMaxH3/i.test(classType)) {
      for (const key of ["prompt", "text"]) {
        if (key in inputs) {
          inputs[key] = input.prompt;
          promptSet = true;
        }
      }
    }
    if (input.mode !== "reference2video" && imageIndex < imageNames.length && classType === "LoadImage" && "image" in inputs) {
      inputs.image = imageNames[imageIndex];
      imageIndex += 1;
    }
    if ("seed" in inputs) inputs.seed = seed;
    if ("width" in inputs) inputs.width = width;
    if ("height" in inputs) inputs.height = height;
    if ("fps" in inputs) inputs.fps = 24;
    if ("num_frames" in inputs) inputs.num_frames = Math.max(17, duration * 24 + 1);
    if ("frames" in inputs && typeof inputs.frames === "number") inputs.frames = Math.max(17, duration * 24 + 1);
    if (durationNodeIds.has(nodeId) && classType === "PrimitiveFloat") inputs.value = duration;
  }

  if (!promptSet) throw new Error("H3 API Format 工作流中没有找到 MiniMaxH3 prompt/text 输入");
  if (input.mode !== "reference2video" && imageIndex < imageNames.length) throw new Error("已提供参考图，但 H3 工作流中的 LoadImage 节点数量不足");
}

export async function submitMiniMaxH3Video(input: MiniMaxH3Request): Promise<MiniMaxH3SubmitResult> {
  if (isZealmanConfigured()) return submitZealmanH3Video(input);
  const base = getBaseUrl();
  const workflow = await readWorkflow(input.mode);
  const imageUrls = input.mode === "image2video-first-last"
    ? [input.startImageUrl, input.endImageUrl]
    : input.mode === "reference2video"
      ? [input.startImageUrl, ...(input.referenceImageUrls || [])].map((url) => url?.trim()).filter(Boolean)
      : [input.imageUrl || input.startImageUrl];
  if (input.mode === "reference2video" && imageUrls.length > 9) {
    return { raw: null, taskId: null, error: "H3 多媒体参考模式最多支持 9 张参考图" };
  }
  const referenceVideoUrls = (input.referenceVideoUrls || []).map((url) => url.trim()).filter(Boolean);
  const referenceAudioUrls = (input.referenceAudioUrls || []).map((url) => url.trim()).filter(Boolean);
  if (input.mode === "reference2video" && (referenceVideoUrls.length > 3 || referenceAudioUrls.length > 3)) {
    return { raw: null, taskId: null, error: "H3 多参考模式最多支持 3 段参考视频和 3 段独立参考音频" };
  }
  if (input.mode === "reference2video" && !imageUrls.length && !referenceVideoUrls.length && !referenceAudioUrls.length) {
    return { raw: null, taskId: null, error: "H3 多媒体参考模式至少需要一张图片、一段视频或一段音频" };
  }
  const imageNames: string[] = [];
  for (const imageUrl of imageUrls) {
    if (imageUrl?.trim()) imageNames.push(await uploadImage(base, imageUrl.trim()));
  }
  if (input.mode === "image2video-first-last" && imageNames.length !== 2) {
    return { raw: null, taskId: null, error: "H3 首尾帧模式需要首帧和尾帧图片" };
  }
  const prompt = [input.prompt.trim(), input.cameraScript?.trim()].filter(Boolean).join("\n");
  updateWorkflow(workflow, { ...input, prompt, referenceVideoUrls, referenceAudioUrls }, imageNames);
  const clientId = crypto.randomUUID();
  const response = await fetch(`${base}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    cache: "no-store",
  });
  const text = await response.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    /* 保留非 JSON 响应文本，便于返回上游错误 */
  }
  if (!response.ok || !json || typeof json !== "object") {
    const detail = json && typeof json === "object"
      ? (json as { error?: unknown; node_errors?: unknown }).error || (json as { node_errors?: unknown }).node_errors || json
      : json;
    const serialized = typeof detail === "string" ? detail : JSON.stringify(detail);
    const readable = serialized.length > 5000 ? `${serialized.slice(0, 5000)}…` : serialized;
    return { raw: json, taskId: null, error: `ComfyUI 提交失败（HTTP ${response.status}）：${readable}` };
  }
  const data = json as { prompt_id?: string; error?: unknown; node_errors?: unknown };
  if (!data.prompt_id) {
    const detail = data.error || data.node_errors;
    return { raw: json, taskId: null, error: detail ? `ComfyUI 提交失败：${JSON.stringify(detail)}` : "ComfyUI 未返回 prompt_id" };
  }
  return { raw: json, taskId: data.prompt_id };
}

function chooseOutput(outputs: unknown): { filename: string; subfolder: string; type: string } | null {
  if (!outputs || typeof outputs !== "object") return null;
  for (const nodeOutput of Object.values(outputs as Record<string, unknown>)) {
    if (!nodeOutput || typeof nodeOutput !== "object") continue;
    for (const key of ["videos", "gifs", "files", "images"]) {
      const items = (nodeOutput as Record<string, unknown>)[key];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || typeof item !== "object" || typeof (item as { filename?: unknown }).filename !== "string") continue;
        const filename = (item as { filename: string }).filename;
        if (!/\.(mp4|webm|mov|mkv|gif)$/i.test(filename)) continue;
        return {
          filename,
          subfolder: String((item as { subfolder?: unknown }).subfolder || ""),
          type: String((item as { type?: unknown }).type || "output"),
        };
      }
    }
  }
  return null;
}

export async function queryMiniMaxH3VideoResult(taskId: string): Promise<MiniMaxH3PollResult> {
  if (isZealmanConfigured()) return queryZealmanH3VideoResult(taskId);
  const base = getBaseUrl();
  const response = await fetch(`${base}/history/${encodeURIComponent(taskId)}`, { cache: "no-store" });
  const json = (await response.json()) as Record<string, { outputs?: unknown; status?: { status_str?: string } }>;
  if (!response.ok) return { raw: json, filename: null, subfolder: "", type: "output", failed: true, failMessage: `ComfyUI 查询失败：HTTP ${response.status}` };
  const history = json[taskId];
  if (!history) return { raw: json, filename: null, subfolder: "", type: "output" };
  const status = String(history.status?.status_str || "").toLowerCase();
  if (["error", "failed", "failure"].includes(status)) {
    return { raw: json, filename: null, subfolder: "", type: "output", failed: true, failMessage: "H3 工作流执行失败，请检查 ComfyUI 日志" };
  }
  const output = chooseOutput(history.outputs);
  if (!output) return { raw: json, filename: null, subfolder: "", type: "output" };
  return { raw: json, ...output };
}

function queueTaskId(item: unknown): string | null {
  if (Array.isArray(item)) return typeof item[1] === "string" ? item[1] : null;
  if (!item || typeof item !== "object") return null;
  const value = (item as { prompt_id?: unknown; task_id?: unknown }).prompt_id ?? (item as { task_id?: unknown }).task_id;
  return typeof value === "string" ? value : null;
}

export async function queryMiniMaxH3Queue(taskId: string): Promise<MiniMaxH3QueueResult> {
  if (isZealmanConfigured()) return queryZealmanH3Queue(taskId);
  const response = await fetch(`${getBaseUrl()}/queue`, { cache: "no-store" });
  if (!response.ok) throw new Error(`ComfyUI 队列查询失败：HTTP ${response.status}`);
  const json = (await response.json()) as { queue_running?: unknown; queue_pending?: unknown };
  const running = Array.isArray(json.queue_running) ? json.queue_running : [];
  const pending = Array.isArray(json.queue_pending) ? json.queue_pending : [];
  const runningIndex = running.findIndex((item) => queueTaskId(item) === taskId);
  const pendingIndex = pending.findIndex((item) => queueTaskId(item) === taskId);
  const isRunning = runningIndex >= 0;
  const position = isRunning ? 1 : pendingIndex >= 0 ? running.length + pendingIndex + 1 : null;

  return {
    running: running.length,
    pending: pending.length,
    total: running.length + pending.length,
    position,
    ahead: position === null ? null : position - 1,
    isRunning,
  };
}

// 根据当前 H3 部署方式选择 Zealman 代理或本地 ComfyUI 的取消接口。
export async function cancelMiniMaxH3VideoTask(taskId: string): Promise<{ cancelled: boolean; error?: string }> {
  if (isZealmanConfigured()) return cancelZealmanH3VideoTask(taskId);
  const baseUrl = getBaseUrl();
  const errors: string[] = [];
  let cancelled = false;
  const requests = [
    { path: "/interrupt", body: { prompt_id: taskId } },
    { path: "/queue", body: { delete: [taskId] } },
  ];
  for (const request of requests) {
    try {
      const response = await fetch(baseUrl + request.path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
        cache: "no-store",
      });
      const responseText = await response.text();
      if (response.ok) {
        cancelled = true;
      } else {
        const detail = responseText ? "：" + responseText.slice(0, 300) : "";
        errors.push("HTTP " + response.status + detail);
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "请求失败");
    }
  }
  return cancelled ? { cancelled: true } : { cancelled: false, error: errors.join("；") || "ComfyUI 未提供任务取消接口" };
}

export async function fetchMiniMaxH3Output(taskId: string, filename: string, subfolder: string, type: string, range?: string | null): Promise<Response> {
  if (isZealmanConfigured()) return fetchZealmanH3Output(taskId, filename, subfolder, type, range);
  const result = await queryMiniMaxH3VideoResult(taskId);
  if (!result.filename || result.filename !== filename || result.subfolder !== subfolder || result.type !== type) {
    return new Response("H3 输出文件不存在", { status: 404 });
  }
  const url = new URL(`${getBaseUrl()}/view`);
  url.searchParams.set("filename", result.filename);
  url.searchParams.set("subfolder", result.subfolder);
  url.searchParams.set("type", result.type);
  return fetch(url, {
    cache: "no-store",
    headers: range ? { Range: range } : undefined,
  });
}
