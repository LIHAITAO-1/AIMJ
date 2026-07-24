import { buildVolcAuthorization, getUtcDateTimeNow, sha256Hex } from "@/lib/volc-sign";
import { extractVolcBizError } from "@/lib/jimeng";

function getEnv(name: string, required = true): string {
  const value = process.env[name]?.trim();
  if (!value && required) throw new Error(`Missing environment variable: ${name}`);
  return value || "";
}

function getOpenApiConfig() {
  return {
    host: getEnv("JIMENG_HOST"),
    region: getEnv("JIMENG_REGION"),
    service: getEnv("JIMENG_SERVICE"),
    accessKeyId: getEnv("VOLC_ACCESS_KEY_ID"),
    secretAccessKey: getEnv("VOLC_SECRET_ACCESS_KEY"),
  };
}

function getSubmitActionVersion() {
  return {
    action: getEnv("JIMENG_ACTION_SUBMIT"),
    version: getEnv("JIMENG_VERSION_SUBMIT"),
  };
}

function getGetResultActionVersion() {
  return {
    action: getEnv("JIMENG_ACTION_GET_RESULT"),
    version: getEnv("JIMENG_VERSION_GET_RESULT"),
  };
}

function getText2ImageReqKey() {
  return getEnv("JIMENG_REQ_KEY_TEXT2IMG", false) || "jimeng_t2i_v30";
}

function getImage2ImageReqKey() {
  return getEnv("JIMENG_REQ_KEY_IMG2IMG", false) || "jimeng_i2i_v30";
}

/** 单次 HTTP 调用（Submit / GetResult 共用），避免重复签名逻辑 */
async function visualSignedPost(action: string, version: string, payload: Record<string, unknown>): Promise<unknown> {
  const cfg = getOpenApiConfig();
  const bodyStr = JSON.stringify(payload);
  const xDate = getUtcDateTimeNow();
  const bodySha = sha256Hex(bodyStr);
  const method = "POST";
  const pathName = "/";
  const query = {
    Action: action,
    Version: version,
  };
  const headers: Record<string, string> = {
    Host: cfg.host,
    "X-Date": xDate,
    "X-Content-Sha256": bodySha,
    "Content-Type": "application/json",
  };
  headers.Authorization = buildVolcAuthorization({
    method,
    pathName,
    query,
    headers,
    bodySha,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    serviceName: cfg.service,
    region: cfg.region,
  });
  const url = `https://${cfg.host}/?Action=${encodeURIComponent(action)}&Version=${encodeURIComponent(version)}`;
  const res = await fetch(url, {
    method,
    headers,
    body: bodyStr,
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    // keep text
  }
  if (!res.ok) {
    throw new Error(typeof json === "string" ? json : JSON.stringify(json));
  }
  return json;
}

function maybeBase64Image(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.startsWith("data:image/")) return v;
  const pure = v.replace(/\s+/g, "");
  if (pure.length > 200 && /^[A-Za-z0-9+/=]+$/.test(pure)) {
    return `data:image/png;base64,${pure}`;
  }
  return null;
}

function pickFirstUrl(obj: unknown): string | null {
  if (!obj) return null;
  if (typeof obj === "string") {
    if (/^https?:\/\//.test(obj)) return obj;
    const b64 = maybeBase64Image(obj);
    if (b64) return b64;
    return null;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = pickFirstUrl(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === "object") {
    const map = obj as Record<string, unknown>;
    const rd = map.resp_data ?? map.RespData;
    if (typeof rd === "string" && rd.trim()) {
      try {
        const parsed = JSON.parse(rd) as unknown;
        const u = pickFirstUrl(parsed);
        if (u) return u;
      } catch {
        const t = rd.trim();
        if (/^https?:\/\//.test(t)) return t;
      }
    }
    const direct = [
      "url",
      "image_url",
      "imageUrl",
      "image_urls",
      "origin_url",
      "output_url",
      "binary_data_base64",
      "base64",
      "image_base64",
      "data",
    ];
    for (const key of direct) {
      const found = pickFirstUrl(map[key]);
      if (found) return found;
    }
    for (const key of Object.keys(map)) {
      const found = pickFirstUrl(map[key]);
      if (found) return found;
    }
  }
  return null;
}

/** 只从「输出型」字段取值，避免整包 JSON 递归扫到 reference_image_urls / 回显参考图，误判为已出图 */
const IMAGE_OUTPUT_FIELD_KEYS = [
  "image_urls",
  "binary_data_base64",
  "url",
  "image_url",
  "imageUrl",
  "output_url",
  "origin_url",
  "download_url",
  "aigc_image_url",
  "result_url",
  "ResultUrl",
] as const;

function pickOutputImageUrlFromRecord(rec: Record<string, unknown>): string | null {
  for (const k of IMAGE_OUTPUT_FIELD_KEYS) {
    const v = rec[k];
    if (v == null) continue;
    const u = pickFirstUrl(v);
    if (u) return u;
  }
  const rd = rec.resp_data ?? rec.RespData;
  if (typeof rd === "string" && rd.trim()) {
    try {
      const parsed = JSON.parse(rd) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const inner = pickOutputImageUrlFromRecord(parsed as Record<string, unknown>);
        if (inner) return inner;
      }
      const u = pickFirstUrl(parsed);
      if (u) return u;
    } catch {
      const t = rd.trim();
      if (/^https?:\/\//.test(t)) return t;
    }
  }
  return null;
}

/** 优先 data / result 块内的输出字段（与即梦 CVSync2AsyncGetResult 常见结构一致） */
function pickJimengImageResultUrl(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  for (const key of ["data", "result", "Result"] as const) {
    const block = root[key];
    if (block && typeof block === "object" && !Array.isArray(block)) {
      const u = pickOutputImageUrlFromRecord(block as Record<string, unknown>);
      if (u) return u;
    }
  }
  return pickOutputImageUrlFromRecord(root);
}

function readJimengDataBlocks(raw: unknown): Record<string, unknown>[] {
  if (!raw || typeof raw !== "object") return [];
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown>[] = [];
  if (r.data && typeof r.data === "object" && !Array.isArray(r.data)) out.push(r.data as Record<string, unknown>);
  const res = r.result ?? r.Result;
  if (res && typeof res === "object" && !Array.isArray(res)) out.push(res as Record<string, unknown>);
  return out;
}

/** 是否已明确生成完成（与 in_queue / processing 区分） */
function isJimengImageGenerationDone(raw: unknown): boolean {
  for (const d of readJimengDataBlocks(raw)) {
    const st = String(d.status ?? d.task_status ?? "").toLowerCase();
    if (["done", "success", "succeed", "finished", "complete", "completed"].includes(st)) return true;
    const iu = d.image_urls;
    if (Array.isArray(iu) && iu.length > 0) return true;
    const b64 = d.binary_data_base64;
    if (Array.isArray(b64) && b64.some((x) => typeof x === "string" && x.length > 80)) return true;
  }
  return false;
}

function resolveSubmitJimengImage(submitResp: unknown): JimengImageSubmitResult {
  const tid = pickTaskId(submitResp);
  const done = isJimengImageGenerationDone(submitResp);
  if (tid && !done) {
    return { raw: submitResp, imageUrl: null, taskId: tid };
  }
  let imageUrl = pickJimengImageResultUrl(submitResp);
  if (imageUrl) {
    return { raw: submitResp, imageUrl, taskId: null };
  }
  if (tid) {
    return { raw: submitResp, imageUrl: null, taskId: tid };
  }
  /** 无 task_id 的同步类返回：保留全树兜底，避免非标准字段名漏解析 */
  imageUrl = pickFirstUrl(submitResp);
  if (imageUrl) {
    return { raw: submitResp, imageUrl, taskId: null };
  }
  return { raw: submitResp, imageUrl: null, taskId: null };
}

/**
 * 异步任务 ID：必须从 data / result 取 task_id（可为数字）。
 * 不要用 request_id —— 与视频接口一致，request_id 是请求追踪，用于 GetResult 无效。
 */
function readTaskIdFromRecord(rec: Record<string, unknown> | undefined): string | null {
  if (!rec) return null;
  const keys = ["task_id", "taskId", "TaskId", "async_task_id", "AsyncTaskId"] as const;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "number" && Number.isFinite(v)) {
      const s = String(v);
      if (s.length >= 1) return s;
    }
    if (typeof v === "string" && v.trim().length >= 4 && !/^connectivity-test$/i.test(v.trim())) return v.trim();
  }
  return null;
}

function walkPickTaskId(o: unknown, depth: number): string | null {
  if (depth > 12 || o == null) return null;
  if (typeof o === "object" && !Array.isArray(o)) {
    const rec = o as Record<string, unknown>;
    if ("task_id" in rec || "taskId" in rec || "TaskId" in rec || "async_task_id" in rec) {
      const t = readTaskIdFromRecord(rec);
      if (t) return t;
    }
    for (const [k, v] of Object.entries(rec)) {
      if (k === "request_id" || k === "RequestId") continue;
      const w = walkPickTaskId(v, depth + 1);
      if (w) return w;
    }
  }
  if (Array.isArray(o)) {
    for (const item of o) {
      const w = walkPickTaskId(item, depth + 1);
      if (w) return w;
    }
  }
  return null;
}

function pickTaskId(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const fromRoot = readTaskIdFromRecord(root);
  if (fromRoot) return fromRoot;
  const data = root.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const d = readTaskIdFromRecord(data as Record<string, unknown>);
    if (d) return d;
  }
  const resBlock = root.result ?? root.Result;
  if (resBlock && typeof resBlock === "object" && !Array.isArray(resBlock)) {
    const r = readTaskIdFromRecord(resBlock as Record<string, unknown>);
    if (r) return r;
  }
  const walked = walkPickTaskId(raw, 0);
  if (walked) return walked;
  const text = JSON.stringify(raw);
  const quoted = text.match(/"task_id"\s*:\s*"([^"]+)"/i);
  if (quoted?.[1]) return quoted[1];
  const numeric = text.match(/"task_id"\s*:\s*(\d+)/);
  if (numeric?.[1]) return numeric[1];
  return null;
}

function parseImageTaskFailure(raw: unknown): string | null {
  const walk = (o: unknown): string | null => {
    if (!o || typeof o !== "object") return null;
    const rec = o as Record<string, unknown>;
    const st = String(rec.status ?? rec.task_status ?? "").toLowerCase();
    if (["failed", "fail", "error", "cancelled", "canceled"].includes(st)) {
      return String(rec.message ?? rec.fail_msg ?? rec.error_msg ?? rec.reason ?? "图像任务失败");
    }
    for (const v of Object.values(rec)) {
      if (v && typeof v === "object") {
        const f = walk(v);
        if (f) return f;
      }
    }
    return null;
  };
  return walk(raw);
}

export type JimengImagePollKind = "t2i" | "i2i";

export interface JimengImageSubmitResult {
  raw: unknown;
  imageUrl: string | null;
  taskId: string | null;
}

/** 单次查询异步图任务（供前端轮询；每次请求应在平台函数超时时间内完成） */
export async function pollJimengImageTaskOnce(
  taskId: string,
  kind: JimengImagePollKind
): Promise<{ raw: unknown; imageUrl: string | null; failMessage: string | null }> {
  const tid = taskId.trim();
  if (!tid) return { raw: null, imageUrl: null, failMessage: "缺少 taskId" };

  const getResult = getGetResultActionVersion();
  const reqKey = kind === "t2i" ? getText2ImageReqKey() : getImage2ImageReqKey();
  const raw = await visualSignedPost(getResult.action, getResult.version, {
    task_id: tid,
    req_key: reqKey,
  });

  const biz = extractVolcBizError(raw);
  if (biz) return { raw, imageUrl: null, failMessage: biz };

  const fail = parseImageTaskFailure(raw);
  if (fail) return { raw, imageUrl: null, failMessage: fail };

  let imageUrl = pickJimengImageResultUrl(raw);
  if (!imageUrl && isJimengImageGenerationDone(raw)) {
    imageUrl = pickFirstUrl(raw);
  }
  return { raw, imageUrl, failMessage: null };
}

export async function submitJimengText2Image(params: {
  prompt: string;
  width: number;
  height: number;
  seed?: number;
}): Promise<JimengImageSubmitResult> {
  const submit = getSubmitActionVersion();
  const body = {
    req_key: getText2ImageReqKey(),
    prompt: params.prompt,
    width: params.width,
    height: params.height,
    seed: params.seed ?? Date.now(),
  };
  const submitResp = await visualSignedPost(submit.action, submit.version, body);
  const biz = extractVolcBizError(submitResp);
  if (biz) {
    throw new Error(biz);
  }
  return resolveSubmitJimengImage(submitResp);
}

export async function submitJimengImage2Image(params: {
  prompt: string;
  width: number;
  height: number;
  referenceImageUrls: string[];
  seed?: number;
}): Promise<JimengImageSubmitResult> {
  const refs = (params.referenceImageUrls || []).map((x) => (x || "").trim()).filter(Boolean);
  const sanitizeBase64 = (s: string) => s.replace(/\s+/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
  const ordered: Array<{ kind: "url" | "base64"; value: string }> = [];
  for (const ref of refs) {
    if (/^https?:\/\//.test(ref)) {
      ordered.push({ kind: "url", value: ref });
      continue;
    }
    if (ref.startsWith("data:image/")) {
      const raw = ref.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([\s\S]+)$/)?.[1] || "";
      const b64 = sanitizeBase64(raw);
      if (b64.length > 100 && b64.length % 4 === 0) ordered.push({ kind: "base64", value: b64 });
    }
  }
  if (!ordered.length) {
    throw new Error("图生图缺少参考图（支持 http/https URL 或 data:image/base64）");
  }

  // 保持调用方传入顺序；禁止「有 base64 就丢弃 URL」导致背景/角色参考丢失。
  const refUrls = ordered.filter((x) => x.kind === "url").map((x) => x.value);
  const refBase64List = ordered.filter((x) => x.kind === "base64").map((x) => x.value);
  const referenceImages = ordered.map((item) =>
    item.kind === "url" ? { url: item.value } : { binary_data_base64: item.value }
  );

  const submit = getSubmitActionVersion();
  const reqKey = getImage2ImageReqKey();
  const body: Record<string, unknown> = {
    req_key: reqKey,
    prompt: params.prompt,
    width: params.width,
    height: params.height,
    seed: params.seed ?? Date.now(),
    reference_images: referenceImages,
  };
  if (refUrls.length) {
    body.image_urls = refUrls;
    body.image_url = refUrls[0];
    body.reference_image_urls = refUrls;
  }
  if (refBase64List.length) {
    body.binary_data_base64 = refBase64List;
  }

  const submitResp = await visualSignedPost(submit.action, submit.version, body);
  const biz = extractVolcBizError(submitResp);
  if (biz) {
    throw new Error(biz);
  }
  return resolveSubmitJimengImage(submitResp);
}
