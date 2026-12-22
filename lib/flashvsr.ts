import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { promises as fs, createReadStream, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { Readable, pipeline as pipelineCallback } from "node:stream";
import { promisify } from "node:util";
import busboy from "busboy";

export type FlashVSRMode = "tiny" | "full" | "preview";
export type FlashVSRScale = 2 | 4 | 6;
type AnyRecord = Record<string, any>;
type GraphNode = { id: number | string; type: string; mode?: number; inputs?: Array<{ name: string; link?: number | null; widget?: { name?: string } }>; widgets_values?: unknown[] | Record<string, unknown> };
type WorkflowGraph = { nodes?: GraphNode[]; links?: Array<[number, number | string, number, number | string, number, string]> };
type OutputFile = { filename: string; subfolder: string; type: "output" | "temp" };
type TaskClaims = { kind: "task"; promptId?: string; jobId?: string; expiresAt: number };
type FileClaims = { kind: "file"; file?: OutputFile; jobId?: string; expiresAt: number };
type VideoProbe = { frameCount: number; duration: number; fps: number; width: number; height: number; constantRate: boolean; codec: string };
type FlashJob = {
  version: 1;
  jobId: string;
  status: "processing" | "ready" | "failed" | "cancelled";
  inputPath: string;
  outputPath: string;
  originalName: string;
  frameCount: number;
  duration: number;
  fps: number;
  width: number;
  height: number;
  constantRate: boolean;
  startedAt?: number;
  phase?: string;
  chunkFrames: number;
  overlapFrames: number;
  totalChunks: number;
  completedChunks: number;
  currentChunk: number;
  currentPromptId?: string;
  cancelRequested?: boolean;
  error?: string;
  updatedAt: number;
};

const DEFAULT_COMFY_URL = "https://uu850096-7871533b68f5.bjb2.seetacloud.com:8443";
const DEFAULT_WORKFLOW_PATH = "M15-FlashVSR\u89c6\u9891\u8d85\u5206.json";
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_CHUNK_FRAMES = 96;
const DEFAULT_OVERLAP_FRAMES = 16;
const JOB_ROOT = join(tmpdir(), "aimj-flashvsr");
const execFile = promisify(execFileCallback);
const pipeline = promisify(pipelineCallback);
let flashVSRRunnerTail: Promise<void> = Promise.resolve();
let previewTail: Promise<void> = Promise.resolve();

function secret(): string {
  const value = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!value && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET must be configured for FlashVSR task tokens");
  return value || "aimj-dev-secret-change-me";
}
// 任务令牌使用服务端签名，允许访客免登录查询自己持有的任务。
function signToken<T extends object>(claims: T): string {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${body}.${createHmac("sha256", secret()).update(body).digest("base64url")}`;
}
function verifyToken<T extends TaskClaims | FileClaims>(token: string, kind: T["kind"]): T {
  const [body, signature] = token.split(".");
  if (!body || !signature) throw new Error("\u4efb\u52a1\u4ee4\u724c\u65e0\u6548\uff0c\u8bf7\u91cd\u65b0\u63d0\u4ea4\u3002");
  const expected = createHmac("sha256", secret()).update(body).digest();
  const provided = Buffer.from(signature, "base64url");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) throw new Error("\u4efb\u52a1\u4ee4\u724c\u65e0\u6548\u3002");
  let claims: T;
  try { claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T; } catch { throw new Error("\u4efb\u52a1\u4ee4\u724c\u65e0\u6548\u3002"); }
  if (claims.expiresAt <= Date.now() || claims.kind !== kind) throw new Error("\u4efb\u52a1\u4ee4\u724c\u5df2\u8fc7\u671f\u6216\u7c7b\u578b\u65e0\u6548\u3002");
  return claims;
}
function comfyBase(): URL {
  const raw = (process.env.FLASHVSR_COMFYUI_URL || DEFAULT_COMFY_URL).trim();
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("FLASHVSR_COMFYUI_URL \u5fc5\u987b\u662f\u6709\u6548\u7684\u670d\u52a1\u5668\u57fa\u7840 URL");
  return new URL(`${url.origin}${url.pathname.replace(/\/$/, "")}/`);
}
function workflowPath(): string {
  const value = (process.env.FLASHVSR_WORKFLOW_PATH || DEFAULT_WORKFLOW_PATH).trim().replace(/\\/g, "/");
  if (!value || value.startsWith("/") || value.split("/").some((part) => part === "..")) throw new Error("FLASHVSR_WORKFLOW_PATH \u4e0d\u5408\u6cd5");
  return value;
}
async function fetchWithTimeout(url: URL, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
  return fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
}
async function responseJson(response: Response): Promise<AnyRecord> {
  const text = await response.text();
  try { const value = JSON.parse(text); return value && typeof value === "object" && !Array.isArray(value) ? value as AnyRecord : { data: value }; }
  catch { return { message: text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 800) }; }
}
function envPositiveInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}
function ffmpegPath(): string { return process.env.FLASHVSR_FFMPEG_PATH?.trim() || "ffmpeg"; }
function ffprobePath(): string { return process.env.FLASHVSR_FFPROBE_PATH?.trim() || "ffprobe"; }
function jobDirectory(jobId: string): string {
  if (!/^[a-f0-9-]{20,64}$/i.test(jobId)) throw new Error("FlashVSR 任务 ID 无效");
  return join(JOB_ROOT, jobId);
}
function jobManifestPath(jobId: string): string { return join(jobDirectory(jobId), "job.json"); }
async function readJob(jobId: string): Promise<FlashJob | null> {
  try { return JSON.parse(await fs.readFile(jobManifestPath(jobId), "utf8")) as FlashJob; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function writeJob(job: FlashJob): Promise<void> {
  if (job.status === "processing" && await isCancelled(job)) throw new FlashVSRCancelled("任务已取消");
  job.updatedAt = Date.now();
  const path = jobManifestPath(job.jobId);
  const tempPath = `${path}.${randomUUID()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(job, null, 2), "utf8");
  await fs.rename(tempPath, path);
}
function asWebStream(stream: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream as Readable) as ReadableStream<Uint8Array>;
}
function fromWebStream(stream: ReadableStream<Uint8Array>): Readable {
  return Readable.fromWeb(stream as unknown as any);
}
function parseFrameRate(value: unknown): number {
  const text = String(value || "").trim();
  const [numerator, denominator] = text.split("/").map(Number);
  const rate = denominator ? numerator / denominator : Number(text);
  return Number.isFinite(rate) && rate > 0 ? rate : 30;
}
async function runCommand(command: string, args: string[], timeoutMs = 30 * 60 * 1000, cwd?: string): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFile(command, args, { maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs, windowsHide: true, cwd });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${basename(command)} 执行失败：${detail.slice(0, 1200)}`);
  }
}
async function probeVideo(inputPath: string): Promise<VideoProbe> {
  const { stdout } = await runCommand(ffprobePath(), [
    "-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=codec_name,width,height,avg_frame_rate,r_frame_rate,nb_frames,duration:format=duration", "-of", "json", inputPath,
  ], 60_000);
  let data: AnyRecord;
  try { data = JSON.parse(stdout) as AnyRecord; } catch { throw new Error("无法读取视频信息，请确认视频文件没有损坏"); }
  const stream = Array.isArray(data.streams) ? data.streams[0] as AnyRecord | undefined : undefined;
  if (!stream) throw new Error("视频中没有可读取的视频轨道");
  const fps = parseFrameRate(stream.avg_frame_rate || stream.r_frame_rate);
  const duration = Number(stream.duration) || Number(data.format?.duration || 0);
  const reportedFrames = Number(stream.nb_frames);
  const frameCount = Number.isFinite(reportedFrames) && reportedFrames > 0 ? Math.round(reportedFrames) : Math.round(duration * fps);
  const width = Number(stream.width), height = Number(stream.height);
  if (!Number.isSafeInteger(frameCount) || frameCount < 1 || !Number.isFinite(duration) || duration <= 0 || !width || !height) throw new Error("无法确定视频帧数或时长，请先转换为常见 MP4 格式");
  const constantRate = Boolean(reportedFrames && stream.r_frame_rate && stream.avg_frame_rate &&
    Math.abs(parseFrameRate(stream.r_frame_rate) - fps) < 0.00001 && Math.abs(duration * fps - frameCount) < 1);
  return { frameCount, duration, fps, width, height, constantRate, codec: String(stream.codec_name || "") };
}
async function saveMultipartVideo(body: ReadableStream<Uint8Array>, contentType: string, outputPath: string, maxBytes: number): Promise<string> {
  const parser = busboy({ headers: { "content-type": contentType }, limits: { files: 1, fileSize: maxBytes } });
  let originalName = "input.mp4";
  let fileSeen = false;
  let filePromise: Promise<void> | null = null;
  let truncated = false;
  const parsed = new Promise<void>((resolve, reject) => {
    parser.on("file", (fieldName, stream, info) => {
      if (fieldName !== "file" || fileSeen) { stream.resume(); return; }
      fileSeen = true;
      originalName = typeof info.filename === "string" && info.filename.trim() ? info.filename : originalName;
      stream.on("limit", () => { truncated = true; });
      filePromise = pipeline(stream, createWriteStream(outputPath, { flags: "wx" }));
    });
    parser.on("error", reject);
    parser.on("filesLimit", () => reject(new Error("只能上传一个视频文件")));
    parser.on("finish", () => {
      void (async () => {
        try {
          if (!filePromise) throw new Error("没有收到视频文件");
          await filePromise;
          if (truncated) throw new Error(`视频文件超过上传限制（${Math.floor(maxBytes / 1024 / 1024)} MB）`);
          resolve();
        } catch (error) { reject(error); }
      })();
    });
  });
  fromWebStream(body).pipe(parser);
  try { await parsed; } catch (error) { await fs.rm(outputPath, { force: true }); throw error; }
  return originalName;
}
function multipartFileBody(filePath: string, filename: string): { body: Readable; contentType: string } {
  const boundary = `----aimj-${randomUUID()}`;
  async function* parts() {
    yield Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ninput\r\n`);
    yield Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\nfalse\r\n`);
    yield Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename.replace(/["\r\n]/g, "_")}\"\r\nContent-Type: video/mp4\r\n\r\n`);
    yield* createReadStream(filePath);
    yield Buffer.from(`\r\n--${boundary}--\r\n`);
  }
  return { body: Readable.from(parts()), contentType: `multipart/form-data; boundary=${boundary}` };
}
function widgetValues(node: GraphNode): Record<string, unknown> {
  const widgetInputs = (node.inputs || []).filter((input) => input.widget?.name);
  if (node.widgets_values && !Array.isArray(node.widgets_values) && typeof node.widgets_values === "object") return node.widgets_values as Record<string, unknown>;
  const values = Array.isArray(node.widgets_values) ? node.widgets_values : [];
  if (values.length < widgetInputs.length) throw new Error(`FlashVSR \u8282\u70b9 ${node.id} \u7684\u5de5\u4f5c\u6d41\u53c2\u6570\u5df2\u4e0d\u5339\u914d`);
  return Object.fromEntries(widgetInputs.map((input, index) => [input.widget!.name || input.name, values[index]]));
}

// 将 ComfyUI 画布工作流转换为执行 API 节点字典，并剔除编辑用便笺与标签节点。
export function workflowGraphToPrompt(graph: WorkflowGraph | Record<string, AnyRecord>): Record<string, AnyRecord> {
  // 控制面板导出 JSON 已是 API 格式，直接校验后复制，避免再按画布格式转换。
  if (!Array.isArray((graph as WorkflowGraph).nodes) || !Array.isArray((graph as WorkflowGraph).links)) {
    const prompt = graph as Record<string, AnyRecord>;
    if (!prompt["195"]?.inputs || !prompt["192"]?.inputs || !prompt["194"]?.inputs || !prompt["196"] || !prompt["204"]) {
      throw new Error("FlashVSR \u5de5\u4f5c\u6d41\u7ed3\u6784\u4e0e\u672c\u7ad9\u96c6\u6210\u4e0d\u5339\u914d");
    }
    return Object.fromEntries(Object.entries(prompt).map(([id, node]) => [id, { ...node, inputs: { ...(node.inputs || {}) } }]));
  }
  const canvas = graph as WorkflowGraph;
  if (!Array.isArray(canvas.nodes) || !Array.isArray(canvas.links)) throw new Error("FlashVSR \u5de5\u4f5c\u6d41\u683c\u5f0f\u65e0\u6548");
  const nodes = new Map(canvas.nodes.map((node) => [String(node.id), node]));
  const links = new Map<number, [string, number]>();
  for (const link of canvas.links) if (Array.isArray(link) && link.length >= 6) links.set(Number(link[0]), [String(link[1]), Number(link[2])]);
  // 画布转接节点只用于排版，提交前递归找到实际生成节点。
  const resolveLink = (linkId: number, visited = new Set<number>()): [string, number] => {
    if (visited.has(linkId)) throw new Error("FlashVSR \u5de5\u4f5c\u6d41\u5305\u542b\u65e0\u6548\u73af\u5f62\u8fde\u7ebf");
    visited.add(linkId);
    const origin = links.get(linkId);
    if (!origin) throw new Error("FlashVSR \u5de5\u4f5c\u6d41\u7f3a\u5c11\u8fde\u7ebf\u5b9a\u4e49");
    const sourceNode = nodes.get(origin[0]);
    if (sourceNode?.type === "Reroute") {
      const inputLink = sourceNode.inputs?.find((item) => item.link != null)?.link;
      if (inputLink == null) throw new Error("FlashVSR \u5de5\u4f5c\u6d41\u4e2d\u6709\u7a7a\u8f6c\u63a5\u8282\u70b9");
      return resolveLink(inputLink, visited);
    }
    return origin;
  };
  const prompt: Record<string, AnyRecord> = {};
  for (const node of canvas.nodes) {
    if (["Note", "Label (rgthree)", "Reroute"].includes(node.type) || node.mode === 2 || node.mode === 4) continue;
    const inputs: Record<string, unknown> = {};
    const values = widgetValues(node);
    for (const input of node.inputs || []) {
      if (input.link != null) inputs[input.name] = resolveLink(Number(input.link));
      else if (input.widget?.name && Object.prototype.hasOwnProperty.call(values, input.widget.name)) inputs[input.name] = values[input.widget.name];
    }
    prompt[String(node.id)] = { class_type: node.type, inputs };
  }
  if (!prompt["195"]?.inputs || !prompt["192"]?.inputs || !prompt["194"]?.inputs || !prompt["196"] || !prompt["204"]) throw new Error("FlashVSR \u5de5\u4f5c\u6d41\u7ed3\u6784\u4e0e\u672c\u7ad9\u96c6\u6210\u4e0d\u5339\u914d");
  return prompt;
}
async function loadWorkflow(): Promise<WorkflowGraph> {
  const path = workflowPath().split("/").map(encodeURIComponent).join("/");
  const url = new URL(path, comfyBase());
  const response = await fetchWithTimeout(url, {});
  if (!response.ok) throw new Error(`\u8bfb\u53d6 5090 FlashVSR \u5de5\u4f5c\u6d41\u5931\u8d25\uff08HTTP ${response.status}\uff09\uff1b\u8bf7\u68c0\u67e5\u63a7\u5236\u9762\u677f\u5730\u5740\u4e0e\u5de5\u4f5c\u6d41\u6587\u4ef6\u540d`);
  return await response.json() as WorkflowGraph;
}
async function ensureComfyRunning(): Promise<void> {
  // 5090 面板代理要求先启动 ComfyUI；只做状态查询，不触发启动或重启。
  const response = await fetchWithTimeout(new URL("api/comfy/status", comfyBase()), {});
  const status = await responseJson(response);
  if (!response.ok) throw new Error(`\u68c0\u67e5 5090 ComfyUI \u72b6\u6001\u5931\u8d25\uff08HTTP ${response.status}\uff09`);
  if (status.running !== true) throw new Error("5090 ComfyUI \u5c1a\u672a\u542f\u52a8\uff0c\u8bf7\u5148\u5728 5090 \u63a7\u5236\u9762\u677f\u542f\u52a8 ComfyUI\uff0c\u7136\u540e\u91cd\u8bd5");
}
function setNodeWidget(prompt: Record<string, AnyRecord>, nodeId: string, name: string, value: unknown): void {
  const inputs = prompt[nodeId]?.inputs;
  if (!inputs || !Object.prototype.hasOwnProperty.call(inputs, name)) throw new Error(`FlashVSR \u5de5\u4f5c\u6d41\u7f3a\u5c11\u53c2\u6570 ${nodeId}.${name}`);
  inputs[name] = value;
}

// 使用流式转发处理大视频，避免服务端将整个文件载入内存。
// 如果 ComfyUI 返回了 node_errors，即使有 prompt_id 也不能视为任务成功入队。
export function comfyPromptSubmissionError(data: AnyRecord, httpStatus: number): string | null {
  const promptId = typeof data.prompt_id === "string" ? data.prompt_id.trim() : "";
  const rawNodeErrors = data.node_errors;
  const hasNodeErrors = Boolean(rawNodeErrors && typeof rawNodeErrors === "object" && Object.keys(rawNodeErrors as object).length > 0);
  if (httpStatus >= 200 && httpStatus < 300 && promptId && !hasNodeErrors && !data.error) return null;

  const formatDetail = (value: unknown) => {
    if (typeof value === "string") return value;
    if (value && typeof value === "object") return JSON.stringify(value);
    return "";
  };
  const detail = formatDetail(rawNodeErrors) || formatDetail(data.error) || formatDetail(data.message);
  return (detail || `FlashVSR \u4efb\u52a1\u63d0\u4ea4\u5931\u8d25\uff08HTTP ${httpStatus}\uff0c\u672a\u8fd4\u56de\u6709\u6548\u4efb\u52a1 ID\uff09`).slice(0, 1400);
}

export type FlashVSRChunkRange = { start: number; end: number; dropLeading: number };
export function createFlashVSRChunkRanges(frameCount: number, chunkFrames = DEFAULT_CHUNK_FRAMES, overlapFrames = DEFAULT_OVERLAP_FRAMES): FlashVSRChunkRange[] {
  if (!Number.isInteger(frameCount) || frameCount <= 0) throw new Error("视频帧数必须是正整数");
  if (!Number.isInteger(chunkFrames) || chunkFrames <= 0) throw new Error("分段帧数必须是正整数");
  if (!Number.isInteger(overlapFrames) || overlapFrames < 0 || overlapFrames >= chunkFrames) throw new Error("重叠帧数必须小于分段帧数");
  const ranges: FlashVSRChunkRange[] = [];
  const step = chunkFrames - overlapFrames;
  for (let start = 0; start < frameCount && (start === 0 || start + overlapFrames < frameCount); start += step) {
    ranges.push({ start, end: Math.min(frameCount, start + chunkFrames), dropLeading: start === 0 ? 0 : overlapFrames });
  }
  return ranges;
}
function chunkPath(job: FlashJob, index: number): string { return join(jobDirectory(job.jobId), `chunk-${index}.mp4`); }
function processedChunkPath(job: FlashJob, index: number): string { return join(jobDirectory(job.jobId), `processed-${index}.mp4`); }
class FlashVSRCancelled extends Error {}
async function isCancelled(job: FlashJob) {
  return Boolean(job.cancelRequested || await fs.stat(join(jobDirectory(job.jobId), "cancel")).then(() => true, () => false));
}
async function checkCancel(job: FlashJob) {
  if (await isCancelled(job)) throw new FlashVSRCancelled("任务已取消");
}

// CFR 可以按时间准确定位；VFR 按帧号截取，避免时间定位造成漏帧。
export function chunkInputArgs(probe: Pick<VideoProbe, "fps" | "constantRate">, range: FlashVSRChunkRange, source: string) {
  const seek = probe.constantRate && range.start > 0;
  return [
    ...(seek ? ["-ss", (range.start / probe.fps).toFixed(8)] : []), "-i", source,
    "-vf", `trim=start_frame=${seek ? 0 : range.start}:end_frame=${seek ? range.end - range.start : range.end},setpts=N/${probe.fps}/TB`,
    "-frames:v", String(range.end - range.start), "-an", "-vsync", "0",
  ];
}
const encode = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-pix_fmt", "yuv420p"];
const quiet = ["-y", "-hide_banner", "-loglevel", "error"];
async function extractChunk(job: FlashJob, range: FlashVSRChunkRange, index: number): Promise<string> {
  const outputPath = chunkPath(job, index);
  await runCommand(ffmpegPath(), [...quiet, ...chunkInputArgs(job, range, job.inputPath), ...encode, outputPath]);
  return outputPath;
}
async function uploadChunk(base: URL, filePath: string, index: number): Promise<string> {
  const multipart = multipartFileBody(filePath, `flashvsr-chunk-${index}.mp4`);
  const response = await fetchWithTimeout(new URL("api/comfy/upload/file", base), {
    method: "POST", headers: { "Content-Type": multipart.contentType }, body: multipart.body as unknown as BodyInit, duplex: "half",
  } as RequestInit & { duplex: "half" }, 30 * 60 * 1000);
  const data = await responseJson(response);
  const uploadedPath = [data.path, data.filename, data.name].find((value) => typeof value === "string" && value.trim()) as string | undefined;
  const filename = uploadedPath?.replace(/\\/g, "/").split("/").pop() || "";
  if (!response.ok || !filename) throw new Error(String(data.error || data.message || `视频片段上传失败（HTTP ${response.status}）`).slice(0, 1000));
  return filename;
}
async function submitComfyPrompt(base: URL, promptTemplate: Record<string, AnyRecord>, videoName: string, mode: FlashVSRMode, scale: FlashVSRScale, jobId: string, index: number): Promise<string> {
  const prompt = JSON.parse(JSON.stringify(promptTemplate)) as Record<string, AnyRecord>;
  setNodeWidget(prompt, "195", "video", videoName);
  setNodeWidget(prompt, "192", "value", scale);
  setNodeWidget(prompt, "194", "mode", mode);
  setNodeWidget(prompt, "204", "filename_prefix", `aimj_flashvsr/${jobId}/chunk-${index}-${randomUUID().slice(0, 8)}`);
  if (prompt["196"]?.inputs && "seed" in prompt["196"].inputs) prompt["196"].inputs.seed = Math.floor(Math.random() * 2 ** 32);
  const response = await fetchWithTimeout(new URL("api/comfy/proxy/prompt", base), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt, client_id: randomUUID() }),
  }, 60_000);
  const submitted = await responseJson(response);
  const promptId = typeof submitted.prompt_id === "string" ? submitted.prompt_id.trim() : "";
  const submitError = comfyPromptSubmissionError(submitted, response.status);
  if (!response.ok || !promptId || submitError) throw new Error(submitError || `FlashVSR 片段任务提交失败（HTTP ${response.status}）`);
  return promptId;
}
async function queryComfyPrompt(base: URL, promptId: string): Promise<OutputFile | null> {
  const historyUrl = new URL("api/comfy/proxy/history", base);
  historyUrl.searchParams.set("prompt_id", promptId);
  const response = await fetchWithTimeout(historyUrl, {});
  const data = await responseJson(response);
  if (!response.ok) throw new Error(response.status === 404 ? "5090 未找到片段任务记录，可能服务刚刚重启" : `查询 FlashVSR 片段状态失败（HTTP ${response.status}）`);
  const job = data[promptId] && typeof data[promptId] === "object" ? data[promptId] as AnyRecord : null;
  if (!job) return null;
  const status = job.status && typeof job.status === "object" ? job.status as AnyRecord : {};
  const statusText = String(status.status_str || "").toLowerCase();
  if (statusText === "error" || statusText === "interrupted") throw new Error(JSON.stringify(status.messages || job.messages || statusText).slice(0, 1000));
  const file = outputFile(job);
  if (file) return file;
  if (status.completed === true || statusText === "success") throw new Error("FlashVSR 片段已结束，但没有返回视频结果");
  return null;
}
async function waitForComfyOutput(job: FlashJob, promptId: string): Promise<OutputFile> {
  const base = comfyBase();
  const deadline = Date.now() + 6 * 60 * 60 * 1000;
  while (Date.now() < deadline) {
    await checkCancel(job);
    const file = await queryComfyPrompt(base, promptId);
    if (file) return file;
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  throw new Error("超分片段等待超时");
}
async function downloadComfyFile(file: OutputFile, outputPath: string): Promise<void> {
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
  const response = await fetchWithTimeout(new URL(`api/comfy/view?${query.toString()}`, comfyBase()), {}, 30 * 60 * 1000);
  if (!response.ok || !response.body) throw new Error(`下载 FlashVSR 片段结果失败（HTTP ${response.status}）`);
  await pipeline(fromWebStream(response.body), createWriteStream(outputPath, { flags: "wx" }));
}
async function prepareOutput(job: FlashJob, range: FlashVSRChunkRange, file: OutputFile, index: number) {
  const input = processedChunkPath(job, index);
  const target = join(jobDirectory(job.jobId), `trimmed-${index}.mp4`);
  await downloadComfyFile(file, input);
  await checkCancel(job);
  const probe = await probeVideo(input);
  const frames = range.end - range.start;
  if (probe.frameCount < frames) throw new Error(`第 ${index + 1} 段超分输出不足 ${frames} 帧，请检查工作流帧数限制`);
  if (job.totalChunks === 1 && probe.frameCount === frames && Math.abs(probe.fps - job.fps) < 0.0001 && probe.codec === "h264") {
    await fs.rename(input, target);
    return;
  }
  const filter = `trim=start_frame=${range.dropLeading}:end_frame=${frames},setpts=N/${job.fps}/TB`;
  await runCommand(ffmpegPath(), [...quiet, "-i", input, "-vf", filter, "-r", String(job.fps), "-an", "-vsync", "1", "-frames:v", String(frames - range.dropLeading), ...encode, target]);
  await fs.rm(input, { force: true });
}
async function mergeProcessedChunks(job: FlashJob): Promise<void> {
  const dir = jobDirectory(job.jobId);
  const path = join(dir, "concat.txt");
  // 使用相对路径，兼容 Windows；拼接和恢复原声合并为一次封装。短音轨不截断视频。
  const files = Array.from({ length: job.totalChunks }, (_, i) => `file 'trimmed-${i}.mp4'`);
  await fs.writeFile(path, files.join("\n") + "\n", "utf8");
  await runCommand(ffmpegPath(), [...quiet, "-f", "concat", "-safe", "0", "-i", "concat.txt", "-i", job.inputPath,
    "-map", "0:v:0", "-map", "1:a?", "-c:v", "copy", "-c:a", "aac", "-t", String(job.frameCount / job.fps), "-movflags", "+faststart", job.outputPath], undefined, dir);
}

async function cleanupJobWorkFiles(job: FlashJob): Promise<void> {
  const names = ["upload.bin", "concat.txt", "video-only.mp4", ...Array.from({ length: job.totalChunks }, (_, index) => `chunk-${index}.mp4`), ...Array.from({ length: job.totalChunks }, (_, index) => `processed-${index}.mp4`), ...Array.from({ length: job.totalChunks }, (_, index) => `trimmed-${index}.mp4`)];
  await Promise.all([fs.rm(job.inputPath, { force: true }), ...names.map((name) => fs.rm(join(jobDirectory(job.jobId), name), { force: true }))]);
}
async function runChunkedJob(job: FlashJob, promptTemplate: Record<string, AnyRecord>, mode: FlashVSRMode, scale: FlashVSRScale): Promise<void> {
  const ranges = createFlashVSRChunkRanges(job.frameCount, job.chunkFrames, job.overlapFrames);
  const stage = async (phase: string) => { job.phase = phase; await writeJob(job); };
  const prepare = async (i: number) => {
    await checkCancel(job);
    const direct = ranges.length === 1 && job.constantRate && extname(job.inputPath) === ".mp4";
    const path = direct ? job.inputPath : await extractChunk(job, ranges[i], i);
    await checkCancel(job);
    const name = await uploadChunk(comfyBase(), path, i);
    if (!direct) await fs.rm(path, { force: true });
    return name;
  };
  // 预取和回收都最多一个片段。先捕获异常，避免并行步骤提前拒绝造成未处理的 Promise。
  function settle<T>(work: Promise<T>) {
    return work.then(value => () => value, error => () => { throw error; });
  }
  let next: Promise<() => string> | undefined;
  let output: Promise<() => void> | undefined;
  try {
    job.startedAt = Date.now();
    if (mode === "preview") {
      await stage("快速放大中（不使用 AI）");
      await runCommand(ffmpegPath(), [...quiet, "-i", job.inputPath, "-map", "0:v:0", "-map", "0:a?",
        "-vf", `scale=iw*${scale}:ih*${scale}:flags=lanczos`, ...encode, "-c:a", "aac", "-movflags", "+faststart", job.outputPath]);
      job.completedChunks = 1;
    } else {
      const base = comfyBase();
      for (let index = 0; index < ranges.length; index++) {
        job.currentChunk = index + 1;
        await stage("准备片段");
        const video = next ? (await next)() : await prepare(index);
        await checkCancel(job);
        const id = await submitComfyPrompt(base, promptTemplate, video, mode, scale, job.jobId, index);
        job.currentPromptId = id;
        await stage("AI 超分");
        next = index + 1 < ranges.length ? settle(prepare(index + 1)) : undefined;
        const file = await waitForComfyOutput(job, id);
        job.currentPromptId = undefined;
        if (output) (await output)();
        job.completedChunks = index;
        output = settle(prepareOutput(job, ranges[index], file, index));
      }
      await stage("接收并校验最后一段");
      if (output) (await output)();
      job.completedChunks = ranges.length;
      await stage("合并并恢复原声");
      await mergeProcessedChunks(job);
    }
    await checkCancel(job);
    const final = await probeVideo(job.outputPath);
    if (mode !== "preview" && final.frameCount !== job.frameCount) throw new Error(`合并后帧数异常：${final.frameCount}/${job.frameCount}`);
    job.status = "ready";
    await writeJob(job);
  } catch (error) {
    job.status = error instanceof FlashVSRCancelled || await isCancelled(job) ? "cancelled" : "failed";
    job.currentPromptId = undefined;
    job.error = job.status === "cancelled" ? "任务已取消" : String(error instanceof Error ? error.message : error).slice(0, 1400);
    await writeJob(job);
  } finally {
    await Promise.allSettled([next, output]);
    await cleanupJobWorkFiles(job).catch(() => undefined);
  }
}
// 5090 只有一个 FlashVSR 工作流时串行执行整项任务，避免多个长视频同时争抢显存。
function scheduleChunkedJob(job: FlashJob, promptTemplate: Record<string, AnyRecord>, mode: FlashVSRMode, scale: FlashVSRScale): void {
  if (mode === "preview") {
    previewTail = previewTail.then(() => runChunkedJob(job, promptTemplate, mode, scale)).catch(() => undefined);
    return;
  }
  const run = flashVSRRunnerTail.then(() => runChunkedJob(job, promptTemplate, mode, scale));
  flashVSRRunnerTail = run.catch(() => undefined);
}
export async function submitFlashVSR(options: { requestBody: ReadableStream<Uint8Array>; contentType: string; mode: FlashVSRMode; scale: FlashVSRScale }): Promise<{ taskToken: string; promptId: string }> {
  if (!/^multipart\/form-data;\s*boundary=/i.test(options.contentType)) throw new Error("请以视频表单格式上传文件");
  const maxBytes = Math.max(20 * 1024 * 1024, Number(process.env.FLASHVSR_MAX_UPLOAD_BYTES) || 1024 * 1024 * 1024);
  const jobId = randomUUID();
  secret();
  const directory = jobDirectory(jobId);
  await fs.mkdir(directory, { recursive: true });
  try {
    const uploadPath = join(directory, "upload.bin");
    const originalName = await saveMultipartVideo(options.requestBody, options.contentType, uploadPath, maxBytes);
    const extension = extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, "") || ".mp4";
    const inputPath = join(directory, `input${extension}`);
    await fs.rename(uploadPath, inputPath);
    const preview = options.mode === "preview";
    const [probe, promptTemplate] = await Promise.all([
      probeVideo(inputPath),
      preview ? Promise.resolve({}) : Promise.all([ensureComfyRunning(), loadWorkflow()]).then(([, graph]) => workflowGraphToPrompt(graph)),
    ]);
    if (preview && probe.width * probe.height * options.scale ** 2 > 4096 * 2160) throw new Error("快速预览最多输出 4K，请选择较小的放大倍率");
    const chunkFrames = preview ? probe.frameCount : envPositiveInt("FLASHVSR_CHUNK_FRAMES", DEFAULT_CHUNK_FRAMES);
    const overlapFrames = preview ? 0 : Math.min(process.env.FLASHVSR_OVERLAP_FRAMES === "0" ? 0 : envPositiveInt("FLASHVSR_OVERLAP_FRAMES", DEFAULT_OVERLAP_FRAMES), chunkFrames - 1);
    const totalChunks = createFlashVSRChunkRanges(probe.frameCount, chunkFrames, overlapFrames).length;
    const job: FlashJob = { version: 1, jobId, status: "processing", inputPath, outputPath: join(directory, "result.mp4"), originalName, ...probe, chunkFrames, overlapFrames, totalChunks, completedChunks: 0, currentChunk: 0, updatedAt: Date.now() };
    await writeJob(job);
    scheduleChunkedJob(job, promptTemplate, options.mode, options.scale);
    const taskToken: TaskClaims = { kind: "task", jobId, expiresAt: Date.now() + TOKEN_TTL_MS };
    return { promptId: "", taskToken: signToken(taskToken) };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

function verifyTask(token: string): TaskClaims { return verifyToken<TaskClaims>(token, "task"); }
function verifyFile(token: string): FileClaims { return verifyToken<FileClaims>(token, "file"); }
async function interruptComfyPrompt(promptId: string): Promise<void> {
  const response = await fetchWithTimeout(new URL("api/comfy/proxy/interrupt", comfyBase()), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt_id: promptId }) });
  if (!response.ok) throw new Error(`取消 FlashVSR 片段任务失败（HTTP ${response.status}）`);
}
export async function cancelFlashVSR(taskToken: string): Promise<void> {
  const task = verifyTask(taskToken);
  if (task.jobId) {
    const job = await readJob(task.jobId);
    if (!job) throw new Error("FlashVSR 任务记录不存在，可能服务刚刚重启");
    if (job.status !== "processing") return;
    await fs.writeFile(join(jobDirectory(job.jobId), "cancel"), "1");
    if (job.currentPromptId) await interruptComfyPrompt(job.currentPromptId);
    return;
  }
  if (!task.promptId) throw new Error("FlashVSR 任务令牌缺少任务 ID");
  await interruptComfyPrompt(task.promptId);
}
function outputFile(job: AnyRecord): OutputFile | null {
  const output = job.outputs && typeof job.outputs === "object" ? (job.outputs as AnyRecord)["204"] as AnyRecord | undefined : undefined;
  const list = [...(Array.isArray(output?.gifs) ? output.gifs : []), ...(Array.isArray(output?.videos) ? output.videos : [])];
  const item = list.find((value) => value && typeof value.filename === "string" && value.filename.trim());
  if (!item) return null;
  const filename = String(item.filename), subfolder = typeof item.subfolder === "string" ? item.subfolder : "";
  if (filename.includes("..") || filename.includes("/") || filename.includes("\\") || subfolder.split(/[\\/]/).includes("..") || subfolder.startsWith("/")) throw new Error("ComfyUI \u8fd4\u56de\u4e86\u65e0\u6548\u89c6\u9891\u8def\u5f84");
  return { filename, subfolder, type: item.type === "temp" ? "temp" : "output" };
}
export type FlashVSRResult = { status: "processing" | "ready" | "failed" | "cancelled"; error?: string; fileUrl?: string; progress?: number; message?: string };
async function queryLegacyFlashVSR(promptId: string): Promise<FlashVSRResult> {
  const historyUrl = new URL("api/comfy/proxy/history", comfyBase());
  historyUrl.searchParams.set("prompt_id", promptId);
  const response = await fetchWithTimeout(historyUrl, {});
  const data = await responseJson(response);
  if (!response.ok) {
    const error = response.status === 404
      ? "ComfyUI \u672a\u627e\u5230\u8be5\u4efb\u52a1\u8bb0\u5f55\uff1b\u53ef\u80fd\u4efb\u52a1\u6ca1\u6709\u6210\u529f\u5165\u961f\u3001\u8fde\u63a5\u4e86\u4e0d\u540c\u7684 ComfyUI \u5b9e\u4f8b\uff0c\u6216\u670d\u52a1\u91cd\u542f\u540e\u5386\u53f2\u8bb0\u5f55\u5df2\u6e05\u7406\u3002\u8bf7\u91cd\u65b0\u63d0\u4ea4\u5e76\u7559\u610f\u8282\u70b9\u6821\u9a8c\u9519\u8bef\u3002"
      : `\u67e5\u8be2 FlashVSR \u72b6\u6001\u5931\u8d25\uff08HTTP ${response.status}\uff09`;
    return { status: "failed", error };
  }
  const job = data[promptId] && typeof data[promptId] === "object" ? data[promptId] as AnyRecord : null;
  if (!job) return { status: "processing" };
  const status = job.status && typeof job.status === "object" ? job.status as AnyRecord : {};
  const statusText = String(status.status_str || "").toLowerCase();
  if (statusText === "error" || statusText === "interrupted") return { status: "failed", error: JSON.stringify(status.messages || job.messages || statusText).slice(0, 1000) };
  const file = outputFile(job);
  if (file) {
    const fileToken: FileClaims = { kind: "file", file, expiresAt: Date.now() + TOKEN_TTL_MS };
    return { status: "ready", fileUrl: `/api/flashvsr/file?token=${encodeURIComponent(signToken(fileToken))}` };
  }
  if (status.completed === true || statusText === "success") return { status: "failed", error: "FlashVSR \u5df2\u7ed3\u675f\uff0c\u4f46\u6ca1\u6709\u8fd4\u56de\u89c6\u9891\u7ed3\u679c" };
  return { status: "processing" };
}
async function queryChunkedFlashVSR(jobId: string): Promise<FlashVSRResult> {
  const job = await readJob(jobId);
  if (!job) return { status: "failed", error: "FlashVSR 任务记录不存在，可能服务刚刚重启" };
  if (job.status === "failed") return { status: "failed", error: job.error || "FlashVSR 任务失败" };
  if (job.status === "cancelled") return { status: "cancelled", error: job.error || "任务已取消" };
  if (job.status === "ready") {
    const fileToken: FileClaims = { kind: "file", jobId, expiresAt: Date.now() + TOKEN_TTL_MS };
    return { status: "ready", message: job.startedAt ? `处理用时 ${((job.updatedAt - job.startedAt) / 1000).toFixed(1)} 秒` : "", fileUrl: `/api/flashvsr/file?token=${encodeURIComponent(signToken(fileToken))}` };
  }
  if (await isCancelled(job)) return { status: "cancelled", error: "已取消" };
  const progress = job.totalChunks > 0 ? Math.min(0.99, job.completedChunks / job.totalChunks) : 0;
  const message = job.startedAt ? `${job.phase || "处理中"} ${job.currentChunk ? `· ${job.currentChunk}/${job.totalChunks} 段` : ""} · 已用 ${Math.floor((Date.now() - job.startedAt) / 1000)} 秒` : "任务已入队";
  return { status: "processing", progress, message };
}
// 按任务令牌轮询结果；分段任务从本地清单读取进度，旧版令牌继续查询 ComfyUI 历史。
export async function queryFlashVSR(taskToken: string): Promise<FlashVSRResult> {
  const task = verifyTask(taskToken);
  if (task.jobId) return queryChunkedFlashVSR(task.jobId);
  if (task.promptId) return queryLegacyFlashVSR(task.promptId);
  return { status: "failed", error: "FlashVSR 任务令牌缺少任务 ID" };
}
// 仅依据有签名的文件令牌代理输出，浏览器不需要直连 ComfyUI。
export async function fetchFlashVSRFile(token: string): Promise<Response> {
  const claims = verifyFile(token);
  if (claims.jobId) {
    const job = await readJob(claims.jobId);
    if (!job || job.status !== "ready") throw new Error("FlashVSR 输出视频尚未准备好");
    const stat = await fs.stat(job.outputPath);
    return new Response(asWebStream(createReadStream(job.outputPath)), {
      headers: { "Content-Type": "video/mp4", "Content-Length": String(stat.size), "Content-Disposition": "inline; filename=flashvsr-output.mp4", "Cache-Control": "private, max-age=3600" },
    });
  }
  if (!claims.file) throw new Error("FlashVSR 文件令牌缺少文件信息");
  const { file } = claims;
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
  return fetchWithTimeout(new URL(`api/comfy/view?${query.toString()}`, comfyBase()), {}, 10 * 60 * 1000);
}
