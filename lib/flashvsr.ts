import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type FlashVSRMode = "tiny" | "full";
export type FlashVSRScale = 2 | 4 | 6;
type AnyRecord = Record<string, any>;
type GraphNode = { id: number | string; type: string; mode?: number; inputs?: Array<{ name: string; link?: number | null; widget?: { name?: string } }>; widgets_values?: unknown[] | Record<string, unknown> };
type WorkflowGraph = { nodes?: GraphNode[]; links?: Array<[number, number | string, number, number | string, number, string]> };
type OutputFile = { filename: string; subfolder: string; type: "output" | "temp" };
type TaskClaims = { kind: "task"; promptId: string; expiresAt: number };
type FileClaims = { kind: "file"; file: OutputFile; expiresAt: number };

const DEFAULT_COMFY_URL = "https://uu850096-7871533b68f5.bjb2.seetacloud.com:8443";
const DEFAULT_WORKFLOW_PATH = "M15-FlashVSR\u89c6\u9891\u8d85\u5206.json";
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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

export async function submitFlashVSR(options: { requestBody: ReadableStream<Uint8Array>; contentType: string; mode: FlashVSRMode; scale: FlashVSRScale }): Promise<{ taskToken: string; promptId: string }> {
  if (!/^multipart\/form-data;\s*boundary=/i.test(options.contentType)) throw new Error("\u8bf7\u4ee5\u89c6\u9891\u8868\u5355\u683c\u5f0f\u4e0a\u4f20\u6587\u4ef6");
  const base = comfyBase();
  await ensureComfyRunning();
  const prompt = workflowGraphToPrompt(await loadWorkflow());
  const maxBytes = Math.max(20 * 1024 * 1024, Number(process.env.FLASHVSR_MAX_UPLOAD_BYTES) || 1024 * 1024 * 1024);
  let sentBytes = 0;
  const body = options.requestBody.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { sentBytes += chunk.byteLength; if (sentBytes > maxBytes) throw new Error(`\u89c6\u9891\u6587\u4ef6\u8d85\u51fa\u4e0a\u4f20\u9650\u5236\uff08${Math.floor(maxBytes / 1024 / 1024)} MB\uff09`); controller.enqueue(chunk); },
  }));
  const upload = await fetchWithTimeout(new URL("api/comfy/upload/file", base), {
    method: "POST", headers: { "Content-Type": options.contentType }, body: body as unknown as BodyInit,
    duplex: "half",
  } as RequestInit & { duplex: "half" }, 30 * 60 * 1000);
  const uploaded = await responseJson(upload);
  const uploadedPath = [uploaded.path, uploaded.filename, uploaded.name].find((value) => typeof value === "string" && value.trim()) as string | undefined;
  const videoName = uploadedPath?.replace(/\\/g, "/").split("/").pop() || "";
  if (!upload.ok || !videoName) throw new Error(String(uploaded.error || uploaded.message || `\u89c6\u9891\u4e0a\u4f20\u5931\u8d25\uff08HTTP ${upload.status}\uff09`).slice(0, 1000));

  setNodeWidget(prompt, "195", "video", videoName);
  setNodeWidget(prompt, "192", "value", options.scale);
  setNodeWidget(prompt, "194", "mode", options.mode);
  setNodeWidget(prompt, "204", "filename_prefix", `aimj_flashvsr/${Date.now()}_${randomUUID().slice(0, 8)}`);
  if (prompt["196"]?.inputs && "seed" in prompt["196"].inputs) prompt["196"].inputs.seed = Math.floor(Math.random() * 2 ** 32);
  const response = await fetchWithTimeout(new URL("api/comfy/proxy/prompt", base), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, client_id: randomUUID() }),
  }, 60_000);
  const submitted = await responseJson(response);
  const promptId = typeof submitted.prompt_id === "string" ? submitted.prompt_id.trim() : "";
  const submitError = comfyPromptSubmissionError(submitted, response.status);
  if (!response.ok || !promptId || submitError) throw new Error(submitError || `FlashVSR \u4efb\u52a1\u63d0\u4ea4\u5931\u8d25\uff08HTTP ${response.status}\uff09`);
  const taskToken: TaskClaims = { kind: "task", promptId, expiresAt: Date.now() + TOKEN_TTL_MS };
  return { promptId, taskToken: signToken(taskToken) };
}

function verifyTask(token: string): TaskClaims { return verifyToken<TaskClaims>(token, "task"); }
function verifyFile(token: string): FileClaims { return verifyToken<FileClaims>(token, "file"); }
export async function cancelFlashVSR(taskToken: string): Promise<void> {
  const task = verifyTask(taskToken);
  const response = await fetchWithTimeout(new URL("api/comfy/proxy/interrupt", comfyBase()), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt_id: task.promptId }) });
  if (!response.ok) throw new Error(`\u53d6\u6d88 FlashVSR \u4efb\u52a1\u5931\u8d25\uff08HTTP ${response.status}\uff09`);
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
export type FlashVSRResult = { status: "processing" | "ready" | "failed"; error?: string; fileUrl?: string };
// 按任务 ID 轮询结果，不读取或返回服务器其他任务。
export async function queryFlashVSR(taskToken: string): Promise<FlashVSRResult> {
  const task = verifyTask(taskToken);
  const historyUrl = new URL("api/comfy/proxy/history", comfyBase());
  historyUrl.searchParams.set("prompt_id", task.promptId);
  const response = await fetchWithTimeout(historyUrl, {});
  const data = await responseJson(response);
  if (!response.ok) {
    const error = response.status === 404
      ? "ComfyUI \u672a\u627e\u5230\u8be5\u4efb\u52a1\u8bb0\u5f55\uff1b\u53ef\u80fd\u4efb\u52a1\u6ca1\u6709\u6210\u529f\u5165\u961f\u3001\u8fde\u63a5\u4e86\u4e0d\u540c\u7684 ComfyUI \u5b9e\u4f8b\uff0c\u6216\u670d\u52a1\u91cd\u542f\u540e\u5386\u53f2\u8bb0\u5f55\u5df2\u6e05\u7406\u3002\u8bf7\u91cd\u65b0\u63d0\u4ea4\u5e76\u7559\u610f\u8282\u70b9\u6821\u9a8c\u9519\u8bef\u3002"
      : `\u67e5\u8be2 FlashVSR \u72b6\u6001\u5931\u8d25\uff08HTTP ${response.status}\uff09`;
    return { status: "failed", error };
  }
  const job = data[task.promptId] && typeof data[task.promptId] === "object" ? data[task.promptId] as AnyRecord : null;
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
// 仅依据有签名的文件令牌代理输出，浏览器不需要直连 ComfyUI。
export async function fetchFlashVSRFile(token: string): Promise<Response> {
  const { file } = verifyFile(token);
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
  return fetchWithTimeout(new URL(`api/comfy/view?${query.toString()}`, comfyBase()), {}, 10 * 60 * 1000);
}
