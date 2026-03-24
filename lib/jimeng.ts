import { buildVolcAuthorization, getUtcDateTimeNow, sha256Hex } from "@/lib/volc-sign";

export type JimengVideoMode = "text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera";

/** 与制作页一致：即梦仅 720p / 1080p（不再使用 480p） */
export type JimengVideoResolution = "720p" | "1080p";

/** 接口入参容错：768p/480p/缺省等均按 720p 提交即梦 */
export function coerceJimengVideoResolution(r: unknown): JimengVideoResolution {
  return r === "1080p" ? "1080p" : "720p";
}

export interface JimengVideoRequest {
  mode: JimengVideoMode;
  prompt: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
  duration?: number;
  /** 清晰度：会写入请求体 resolution / video_resolution（此前仅写在 prompt 里，未真正传给即梦） */
  resolution?: JimengVideoResolution;
  /** 画幅比例，如 16:9、9:16、1:1 */
  videoAspectRatio?: string;
}

export interface JimengVideoSubmitResult {
  raw: unknown;
  videoUrl: string | null;
  taskId: string | null;
  /** 提交阶段即返回的业务错误（如 Antidirt 50521） */
  error?: string;
}

export interface JimengVideoResultPoll {
  raw: unknown;
  videoUrl: string | null;
  /** 即梦侧已明确失败，应停止轮询并提示用户 */
  failed?: boolean;
  failMessage?: string;
}

interface OpenApiConfig {
  host: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function getEnv(name: string, required = true): string {
  const value = process.env[name]?.trim();
  if (!value && required) throw new Error(`Missing environment variable: ${name}`);
  return value || "";
}

function getOpenApiConfig(): OpenApiConfig {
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

function getOptionalEnv(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v || undefined;
}

/**
 * 即梦 3.0 按分辨率/产品线可能对应不同 req_key（见火山文档 720P/1080P 各子接口）。
 * 不配 *_720P / *_1080P / *_480P 时，使用下方默认 JIMENG_REQ_KEY_* + 请求体里的 resolution。
 */
function getReqKeyByMode(mode: JimengVideoMode, resolution?: JimengVideoResolution): string {
  const res = resolution || "720p";
  if (res === "1080p") {
    const map1080: Record<JimengVideoMode, string | undefined> = {
      text2video: getOptionalEnv("JIMENG_REQ_KEY_TEXT2VIDEO_1080P"),
      "image2video-first": getOptionalEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_FIRST_1080P"),
      "image2video-first-last": getOptionalEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_FIRST_LAST_1080P"),
      "image2video-camera": getOptionalEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_CAMERA_1080P"),
    };
    const k = map1080[mode];
    if (k) return k;
  }
  if (res === "720p") {
    const map720: Record<JimengVideoMode, string | undefined> = {
      text2video: getOptionalEnv("JIMENG_REQ_KEY_TEXT2VIDEO_720P"),
      "image2video-first": getOptionalEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_FIRST_720P"),
      "image2video-first-last": getOptionalEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_FIRST_LAST_720P"),
      "image2video-camera": getOptionalEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_CAMERA_720P"),
    };
    const k720 = map720[mode];
    if (k720) return k720;
  }
  const map: Record<JimengVideoMode, string> = {
    "text2video": getEnv("JIMENG_REQ_KEY_TEXT2VIDEO"),
    "image2video-first": getEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_FIRST"),
    "image2video-first-last": getEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_FIRST_LAST"),
    "image2video-camera": getEnv("JIMENG_REQ_KEY_IMAGE2VIDEO_CAMERA"),
  };
  return map[mode];
}

function buildBody(input: JimengVideoRequest, reqKey: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    req_key: reqKey,
    prompt: input.prompt, // 按不同接口可映射为 text / prompt 等，先统一 prompt
  };
  if (typeof input.duration === "number") body.duration = input.duration;
  if (input.imageUrl) body.image_url = input.imageUrl;
  if (input.startImageUrl) body.start_image_url = input.startImageUrl;
  if (input.endImageUrl) body.end_image_url = input.endImageUrl;
  if (input.cameraScript) body.camera_script = input.cameraScript;
  if (input.resolution) {
    body.resolution = input.resolution;
    body.video_resolution = input.resolution;
  }
  if (input.videoAspectRatio) {
    const ar = input.videoAspectRatio.trim();
    body.aspect_ratio = ar;
    body.ratio = ar;
    body.video_aspect_ratio = ar;
    body.ar = ar;
  }
  return body;
}

async function signedInvoke(params: {
  action: string;
  version: string;
  body: Record<string, unknown>;
}) {
  const cfg = getOpenApiConfig();
  const bodyStr = JSON.stringify(params.body);
  const xDate = getUtcDateTimeNow();
  const bodySha = sha256Hex(bodyStr);
  const method = "POST";
  const pathName = "/";
  const query = {
    Action: params.action,
    Version: params.version,
  };

  const headers: Record<string, string> = {
    Host: cfg.host,
    "X-Date": xDate,
    "X-Content-Sha256": bodySha,
    "Content-Type": "application/json",
  };
  const authorization = buildVolcAuthorization({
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
  headers.Authorization = authorization;

  const url = `https://${cfg.host}/?Action=${encodeURIComponent(params.action)}&Version=${encodeURIComponent(params.version)}`;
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
    // keep raw text
  }

  if (!res.ok) {
    const friendly =
      json && typeof json === "object"
        ? extractVolcBizError(json)
        : extractVolcBizErrorFromThrownMessage(text);
    const fallback =
      typeof json === "string" ? json : typeof json === "object" && json != null ? JSON.stringify(json) : text;
    throw new Error(friendly?.trim() || fallback || `HTTP ${res.status}`);
  }
  return json;
}

function isHttpUrl(s: string) {
  return /^https?:\/\//i.test(s);
}

/** 排除封面/预览图被误当成视频（此前 volces/byteimg 会误匹配 .jpg） */
function looksLikeImageUrl(s: string): boolean {
  return /\.(jpg|jpeg|png|webp|gif|bmp|svg)(\?|#|$)/i.test(s);
}

/** 判断字符串是否像可直链播放的视频地址 */
function looksLikeVideoUrl(s: string): boolean {
  const t = s.trim();
  if (!isHttpUrl(t)) return false;
  if (looksLikeImageUrl(t)) return false;
  if (/\.(mp4|webm|mov|m4v|m3u8)(\?|#|$)/i.test(t)) return true;
  // 无扩展名 CDN：需同时像视频路径且不像纯图片域名
  if (/byteimg|\/img\//i.test(t) && !/video|vod|mp4|media/i.test(t)) return false;
  if (/(vod|video|tos|aigc).*\.(volces|volcengine)|\/video\//i.test(t)) return true;
  // 即梦/火山/字节系常见域名（直链常无 .mp4 后缀，仅在 query 里带鉴权）
  if (
    /\.volces\.com|volcengine|bytednsdoc|pstatp\.com|snssdk\.com|bytevod|imagex\.volc|aigc.*tos/i.test(t) &&
    !/\/(cover|thumb|thumbnail|poster)(\/|\.|$)/i.test(t)
  ) {
    return true;
  }
  return false;
}

function scoreVideoCandidate(s: string): number {
  let score = 0;
  if (/\.mp4(\?|#|$)/i.test(s)) score += 100;
  else if (/\.(webm|mov|m4v)(\?|#|$)/i.test(s)) score += 80;
  else if (/\.m3u8(\?|#|$)/i.test(s)) score += 40;
  if (/video|vod|output|result|download|play/i.test(s)) score += 10;
  if (/\/(cover|thumb|thumbnail|poster|preview)(\/|\.|\?|$)/i.test(s)) score -= 250;
  if (/cover|thumbnail|poster/i.test(s) && !/\.mp4|video|vod/i.test(s)) score -= 120;
  if (looksLikeImageUrl(s)) score -= 1000;
  return score;
}

/** 遍历整棵 JSON，收集所有疑似视频 URL，再按优先级取最佳 */
function collectVideoUrlCandidates(obj: unknown, out: Set<string>, depth = 0) {
  if (depth > 24 || obj == null) return;
  if (typeof obj === "string") {
    if (looksLikeVideoUrl(obj)) out.add(obj.trim());
    return;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectVideoUrlCandidates(item, out, depth + 1);
    return;
  }
  if (typeof obj === "object") {
    const rec = obj as Record<string, unknown>;
    const preferKeys = [
      "video_url",
      "VideoUrl",
      "videoUrl",
      "output_video_url",
      "OutputVideoUrl",
      "output_url",
      "OutputUrl",
      "result_url",
      "ResultUrl",
      "download_url",
      "DownloadUrl",
      "play_url",
      "PlayUrl",
      "media_url",
      "file_url",
      "video_uri",
      "aigc_video_url",
      "AigcVideoUrl",
      "video_path",
      "VideoPath",
      "url",
    ];
    for (const k of preferKeys) {
      const v = rec[k];
      if (typeof v === "string" && looksLikeVideoUrl(v)) out.add(v.trim());
      if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === "string" && looksLikeVideoUrl(item)) out.add(item.trim());
          if (item && typeof item === "object") {
            const o = item as Record<string, unknown>;
            const inner = o.url ?? o.video_url ?? o.VideoUrl;
            if (typeof inner === "string" && looksLikeVideoUrl(inner)) out.add(inner.trim());
          }
        }
      }
    }
    for (const v of Object.values(rec)) collectVideoUrlCandidates(v, out, depth + 1);
  }
}

function pickBestFromVideoCandidates(candidates: Set<string>): string | null {
  if (!candidates.size) return null;
  const list = Array.from(candidates).sort((a, b) => scoreVideoCandidate(b) - scoreVideoCandidate(a));
  const mp4 = list.find((u) => /\.mp4(\?|#|$)/i.test(u));
  if (mp4) return mp4;
  return list[0] ?? null;
}

function regexVideoUrlsInJsonChunk(chunk: unknown): string | null {
  const text = JSON.stringify(chunk ?? {});
  for (const re of [
    /https?:\/\/[^\s"']+\.mp4(?:\?[^\s"']*)?/gi,
    /https?:\/\/[^\s"']+\.webm(?:\?[^\s"']*)?/gi,
    /https?:\/\/[^\s"']+\.mov(?:\?[^\s"']*)?/gi,
  ]) {
    const matches = text.match(re);
    if (matches?.length) {
      const best = matches
        .filter((u) => !looksLikeImageUrl(u))
        .sort((a, b) => scoreVideoCandidate(b) - scoreVideoCandidate(a))[0];
      if (best) return best;
    }
  }
  return null;
}

/** 仅取 data / result 等业务结果子树，避免整包 JSON 里混入示例/文档/其它任务链接 */
function getVolcDataResultRoots(raw: unknown): unknown[] {
  if (!raw || typeof raw !== "object") return [];
  const r = raw as Record<string, unknown>;
  const roots: unknown[] = [];
  const data = r.data;
  const result = r.result ?? r.Result;
  if (data && typeof data === "object") {
    roots.push(data);
    const dr = (data as Record<string, unknown>).result ?? (data as Record<string, unknown>).Result;
    if (dr && typeof dr === "object") roots.push(dr);
  }
  if (result && typeof result === "object") roots.push(result);
  return roots;
}

function normTaskIdForMatch(s: string): string {
  return s.trim().toLowerCase();
}

function readTaskIdFromRecord(rec: Record<string, unknown>): string | null {
  const keys = ["task_id", "taskId", "TaskId", "async_task_id", "AsyncTaskId"] as const;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "string" && v.trim().length >= 6 && !/^connectivity-test$/i.test(v)) return v.trim();
  }
  return null;
}

function taskIdsEqual(a: string, b: string): boolean {
  return normTaskIdForMatch(a) === normTaskIdForMatch(b);
}

function subtreeContainsTaskId(o: unknown, wantTid: string, depth = 0): boolean {
  if (depth > 28 || o == null) return false;
  if (typeof o === "object" && !Array.isArray(o)) {
    const rec = o as Record<string, unknown>;
    const tid = readTaskIdFromRecord(rec);
    if (tid && taskIdsEqual(tid, wantTid)) return true;
    return Object.values(rec).some((v) => subtreeContainsTaskId(v, wantTid, depth + 1));
  }
  if (Array.isArray(o)) return o.some((item) => subtreeContainsTaskId(item, wantTid, depth + 1));
  return false;
}

function objectDeepHasExactString(o: unknown, url: string, depth = 0): boolean {
  if (depth > 20 || o == null) return false;
  if (typeof o === "string") return o === url;
  if (typeof o !== "object") return false;
  if (Array.isArray(o)) return o.some((x) => objectDeepHasExactString(x, url, depth + 1));
  return Object.values(o).some((v) => objectDeepHasExactString(v, url, depth + 1));
}

/** 在包含指定 task_id 的节点及其子树内取视频；并合并父/祖父对象（video 常与 task_id 分属兄弟字段） */
function pickVideoPlayUrlUnderTaskId(raw: unknown, taskId: string): string | null {
  const want = taskId.trim();
  if (!want) return null;

  const matches: Record<string, unknown>[] = [];
  const parentObj = new WeakMap<object, Record<string, unknown>>();

  /** 数组项内的 task 不应把外层 data 当「父节点」合并，否则会扫进同数组里其它任务的视频 */
  function walk(o: unknown, parentRec: Record<string, unknown> | null, fromArrayItem: boolean): void {
    if (o == null) return;
    if (Array.isArray(o)) {
      for (const item of o) walk(item, parentRec, true);
      return;
    }
    if (typeof o !== "object") return;
    const rec = o as Record<string, unknown>;
    if (parentRec && !fromArrayItem) parentObj.set(rec, parentRec);

    const nodeTid = readTaskIdFromRecord(rec);
    if (nodeTid && taskIdsEqual(nodeTid, want)) {
      matches.push(rec);
    }
    for (const v of Object.values(rec)) {
      if (Array.isArray(v)) {
        for (const item of v) walk(item, rec, true);
      } else {
        walk(v, rec, false);
      }
    }
  }

  walk(raw, null, false);

  const candidates = new Set<string>();
  const absorb = (node: unknown) => {
    if (node != null && typeof node === "object") collectVideoUrlCandidates(node, candidates, 0);
  };

  for (const m of matches) {
    absorb(m);
    const p = parentObj.get(m);
    if (p) absorb(p);
    const gp = p ? parentObj.get(p) : undefined;
    if (gp) absorb(gp);
  }

  const pickAnchoredBest = (): string | null => {
    if (!candidates.size) return null;
    const list = Array.from(candidates).sort((a, b) => {
      const da = matches.some((m) => objectDeepHasExactString(m, a)) ? 800 : 0;
      const db = matches.some((m) => objectDeepHasExactString(m, b)) ? 800 : 0;
      const sa = da + scoreVideoCandidate(a);
      const sb = db + scoreVideoCandidate(b);
      return sb - sa;
    });
    const mp4 = list.find((u) => /\.mp4(\?|#|$)/i.test(u));
    return mp4 ?? list[0] ?? null;
  };

  const best = pickAnchoredBest();
  if (best) return best;

  const roots = getVolcDataResultRoots(raw);
  const chunk =
    roots.find((root) => root && typeof root === "object" && subtreeContainsTaskId(root, want)) ?? roots[0];
  return regexVideoUrlsInJsonChunk(chunk);
}

function pickVideoPlayUrlFromRoots(roots: unknown[]): string | null {
  const candidates = new Set<string>();
  for (const root of roots) {
    if (root != null) collectVideoUrlCandidates(root, candidates, 0);
  }
  const best = pickBestFromVideoCandidates(candidates);
  if (best) return best;
  for (const root of roots) {
    const r = regexVideoUrlsInJsonChunk(root);
    if (r) return r;
  }
  return null;
}

/** 最后兜底：整棵树扫描（易误选文档/示例里的 mp4，仅在前序步骤失败时使用） */
function pickVideoPlayUrlLegacyFullTree(raw: unknown): string | null {
  const candidates = new Set<string>();
  collectVideoUrlCandidates(raw, candidates, 0);
  const best = pickBestFromVideoCandidates(candidates);
  if (best) return best;
  return regexVideoUrlsInJsonChunk(raw);
}

/**
 * 从即梦返回体解析可播放地址。
 * @param pollTaskId 查询结果时传入当前轮询的 task_id，优先只取该任务子树下的链接，避免错片。
 */
function pickVideoPlayUrl(raw: unknown, pollTaskId?: string | null): string | null {
  const tid = pollTaskId?.trim();
  const roots = getVolcDataResultRoots(raw);

  if (tid) {
    const anchored = pickVideoPlayUrlUnderTaskId(raw, tid);
    if (anchored) return anchored;
    const taskRoots = roots.filter((root) => root && typeof root === "object" && subtreeContainsTaskId(root, tid));
    if (taskRoots.length) {
      const scopedTask = pickVideoPlayUrlFromRoots(taskRoots);
      if (scopedTask) return scopedTask;
    }
  }

  if (roots.length) {
    const scoped = pickVideoPlayUrlFromRoots(roots);
    if (scoped) return scoped;
  }
  return pickVideoPlayUrlLegacyFullTree(raw);
}

/**
 * 异步任务 ID：优先 data.task_id；不要用 request_id（多为请求追踪号，用于查结果会无效）
 */
function pickVideoTaskId(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const root = raw as Record<string, unknown>;
  const tryRead = (o: Record<string, unknown> | undefined): string | null => {
    if (!o) return null;
    return readTaskIdFromRecord(o);
  };
  const fromData = tryRead(root.data as Record<string, unknown> | undefined);
  if (fromData) return fromData;
  const resBlock = (root.result ?? root.Result) as Record<string, unknown> | undefined;
  const fromResult = tryRead(resBlock);
  if (fromResult) return fromResult;
  const fromRoot = tryRead(root);
  if (fromRoot) return fromRoot;

  const walk = (o: unknown): string | null => {
    if (!o || typeof o !== "object") return null;
    const rec = o as Record<string, unknown>;
    const tid = readTaskIdFromRecord(rec);
    if (tid) return tid;
    for (const [k, v] of Object.entries(rec)) {
      if (k === "request_id" || k === "RequestId") continue;
      if (v && typeof v === "object") {
        const found = walk(v);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(raw);
}

/** 文本/内容风控：Antidirt、50521、Text Risk Not Pass 等 */
function isVolcContentBlockMessage(message: string): boolean {
  const m = (message || "").trim();
  if (!m) return false;
  const lower = m.toLowerCase();
  return (
    /50521|antidirt|内容风险|文本风险|安全审核|敏感词|涉政|涉黄/.test(m) ||
    /text\s*risk/.test(lower) ||
    /\bnot\s*pass\b/.test(lower)
  );
}

function formatVolcContentBlockHint(original: string): string {
  return [
    "未通过即梦「文本/内容风控」（常见提示：Text Risk Not Pass、Antidirt、50521），与分辨率、画幅无关。",
    "请改写或删减：剧情描述、镜头台词、动作/音效说明、全局风格词，以及 prompt 里自动拼上的场景/角色长文本；避免暴力、灵异惊悚、敏感隐喻等表述后重试。",
    original ? `接口原文：${original}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 火山/即梦业务错误：HTTP 200 但 code≠10000，或 Antidirt 等 */
function formatVolcVideoUserMessage(code: number, message: string): string {
  const msg = (message || "").trim();
  /** 并发限流：常见于同时提交过多视频任务 */
  if (code === 50430) {
    return [
      "即梦/火山视频接口已达到并发上限（错误码 50430）。",
      "请等待约 1～2 分钟后再点「生成视频」，并尽量避免同时批量生成多个镜头。",
      msg ? `接口说明：${msg}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (code === 50521 || isVolcContentBlockMessage(msg)) {
    return formatVolcContentBlockHint(msg);
  }
  return msg || `即梦返回错误码 ${code}`;
}

/** 遍历返回体，识别仅出现在 message 字段的风控文案（可能没有非 10000 的 code） */
function deepFindContentBlockMessage(o: unknown, depth = 0): string | null {
  if (depth > 12 || o == null) return null;
  if (typeof o === "string") {
    return isVolcContentBlockMessage(o) ? o : null;
  }
  if (Array.isArray(o)) {
    for (const item of o) {
      const f = deepFindContentBlockMessage(item, depth + 1);
      if (f) return f;
    }
    return null;
  }
  if (typeof o === "object") {
    const rec = o as Record<string, unknown>;
    for (const k of ["message", "Message", "msg", "error_msg", "reason", "fail_msg"]) {
      const v = rec[k];
      if (typeof v === "string" && isVolcContentBlockMessage(v)) return v;
    }
    for (const v of Object.values(rec)) {
      const f = deepFindContentBlockMessage(v, depth + 1);
      if (f) return f;
    }
  }
  return null;
}

export function extractVolcBizError(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const tryPair = (o: Record<string, unknown> | undefined): string | null => {
    if (!o) return null;
    const codeRaw = o.code ?? o.Code;
    let codeNum: number | null = null;
    if (typeof codeRaw === "number" && !Number.isNaN(codeRaw)) codeNum = codeRaw;
    else if (typeof codeRaw === "string") {
      const n = Number.parseInt(codeRaw, 10);
      if (!Number.isNaN(n)) codeNum = n;
    }
    if (codeNum !== null && codeNum !== 10000) {
      return formatVolcVideoUserMessage(codeNum, String(o.message ?? o.Message ?? ""));
    }
    return null;
  };
  const top = tryPair(r);
  if (top) return top;
  const data = r.data;
  if (data && typeof data === "object") {
    const d = tryPair(data as Record<string, unknown>);
    if (d) return d;
  }
  // 部分火山 OpenAPI 错误在 ResponseMetadata.Error
  const meta = r.ResponseMetadata as Record<string, unknown> | undefined;
  const errMeta = meta?.Error as Record<string, unknown> | undefined;
  if (errMeta) {
    const c = errMeta.CodeN ?? errMeta.Code;
    const codeNum = typeof c === "number" ? c : Number.parseInt(String(c || ""), 10);
    const errMsg = String(errMeta.Message ?? errMeta.message ?? "");
    if (!Number.isNaN(codeNum) && codeNum !== 10000) {
      return formatVolcVideoUserMessage(codeNum, errMsg);
    }
    if (isVolcContentBlockMessage(errMsg)) {
      return formatVolcContentBlockHint(errMsg);
    }
  }
  const riskOnly = deepFindContentBlockMessage(r);
  if (riskOnly) return formatVolcContentBlockHint(riskOnly);
  return null;
}

function extractVolcBizErrorFromThrownMessage(thrown: string): string | null {
  try {
    const j = JSON.parse(thrown) as { code?: number; message?: string };
    const jmsg = String(j.message ?? "");
    if (isVolcContentBlockMessage(jmsg)) {
      return formatVolcContentBlockHint(jmsg);
    }
    if (typeof j.code === "number" && j.code !== 10000) {
      return formatVolcVideoUserMessage(j.code, jmsg);
    }
  } catch {
    if (/50521|antidirt|text\s*risk|not\s*pass/i.test(thrown)) {
      return formatVolcContentBlockHint(thrown);
    }
  }
  if (/text\s*risk|not\s*pass|50521|antidirt/i.test(thrown)) {
    return formatVolcContentBlockHint(thrown);
  }
  return null;
}

/** 即梦明确失败时返回原因；不将 in_queue / done 无 url 判为失败（避免误判） */
function parseTaskFailure(raw: unknown): string | null {
  const walk = (o: unknown): string | null => {
    if (!o || typeof o !== "object") return null;
    const rec = o as Record<string, unknown>;
    const st = String(rec.status ?? rec.task_status ?? "").toLowerCase();
    if (["failed", "fail", "error", "cancelled", "canceled"].includes(st)) {
      return String(rec.message ?? rec.fail_msg ?? rec.error_msg ?? rec.reason ?? "视频任务失败");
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

export async function callJimengVideoApi(input: JimengVideoRequest) {
  const av = getSubmitActionVersion();
  const reqKey = getReqKeyByMode(input.mode, input.resolution);
  const body = buildBody(input, reqKey);
  return signedInvoke({
    action: av.action,
    version: av.version,
    body,
  });
}

export async function submitJimengVideo(input: JimengVideoRequest): Promise<JimengVideoSubmitResult> {
  const raw = await callJimengVideoApi(input);
  const bizErr = extractVolcBizError(raw);
  if (bizErr) {
    return { raw, videoUrl: null, taskId: null, error: bizErr };
  }
  const taskId = pickVideoTaskId(raw);
  return {
    raw,
    videoUrl: pickVideoPlayUrl(raw, taskId),
    taskId,
  };
}

export async function getJimengVideoResult(
  taskId: string,
  mode?: JimengVideoMode,
  resolution?: JimengVideoResolution
): Promise<JimengVideoResultPoll> {
  const av = getGetResultActionVersion();
  const body: Record<string, unknown> = { task_id: taskId };
  // 与图生图一致：查询结果必须带 req_key，否则即梦会报 missing req_key
  if (mode) {
    body.req_key = getReqKeyByMode(mode, resolution);
  }
  let raw: unknown;
  try {
    raw = await signedInvoke({
      action: av.action,
      version: av.version,
      body,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const friendly = extractVolcBizErrorFromThrownMessage(msg);
    if (friendly) {
      return { raw: null, videoUrl: null, failed: true, failMessage: friendly };
    }
    throw e;
  }
  const bizErr = extractVolcBizError(raw);
  if (bizErr) {
    return { raw, videoUrl: null, failed: true, failMessage: bizErr };
  }
  const failMsg = parseTaskFailure(raw);
  if (failMsg) {
    return { raw, videoUrl: null, failed: true, failMessage: failMsg };
  }
  const videoUrl = pickVideoPlayUrl(raw, taskId);
  return {
    raw,
    videoUrl,
  };
}

function containsInvalidActionOrVersion(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("invalidaction") ||
    lower.includes("invalid action") ||
    lower.includes("invalidversion") ||
    lower.includes("invalid version") ||
    lower.includes("signaturedoesnotmatch")
  );
}

export async function verifyJimengConnectivity() {
  const submit = getSubmitActionVersion();
  const getResult = getGetResultActionVersion();

  const checks = [
    {
      name: "submit",
      action: submit.action,
      version: submit.version,
      body: { req_key: getEnv("JIMENG_REQ_KEY_TEXT2VIDEO", false) || "jimeng_t2v_v30", prompt: "connectivity test" },
    },
    {
      name: "get_result",
      action: getResult.action,
      version: getResult.version,
      body: { task_id: "connectivity-test" },
    },
  ] as const;

  const output: Record<string, { ok: boolean; message: string }> = {};
  for (const item of checks) {
    try {
      const res = await signedInvoke({ action: item.action, version: item.version, body: item.body });
      output[item.name] = { ok: true, message: JSON.stringify(res) };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      output[item.name] = {
        ok: !containsInvalidActionOrVersion(message),
        message,
      };
    }
  }
  return output;
}
