import { buildVolcAuthorization, getUtcDateTimeNow, sha256Hex } from "@/lib/volc-sign";

export type JimengVideoMode = "text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera";

export interface JimengVideoRequest {
  mode: JimengVideoMode;
  prompt: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
  duration?: number;
}

export interface JimengVideoSubmitResult {
  raw: unknown;
  videoUrl: string | null;
  taskId: string | null;
}

export interface JimengVideoResultPoll {
  raw: unknown;
  videoUrl: string | null;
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

function getReqKeyByMode(mode: JimengVideoMode): string {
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
    throw new Error(typeof json === "string" ? json : JSON.stringify(json));
  }
  return json;
}

function pickFirstMp4(raw: unknown): string | null {
  const text = JSON.stringify(raw || {});
  const match = text.match(/https?:\/\/[^\s"']+\.mp4/);
  return match?.[0] || null;
}

function pickTaskId(raw: unknown): string | null {
  const text = JSON.stringify(raw || {});
  const match = text.match(/"task_id"\s*:\s*"([^"]+)"/i) || text.match(/"id"\s*:\s*"([^"]+)"/i);
  return match?.[1] || null;
}

export async function callJimengVideoApi(input: JimengVideoRequest) {
  const av = getSubmitActionVersion();
  const reqKey = getReqKeyByMode(input.mode);
  const body = buildBody(input, reqKey);
  return signedInvoke({
    action: av.action,
    version: av.version,
    body,
  });
}

export async function submitJimengVideo(input: JimengVideoRequest): Promise<JimengVideoSubmitResult> {
  const raw = await callJimengVideoApi(input);
  return {
    raw,
    videoUrl: pickFirstMp4(raw),
    taskId: pickTaskId(raw),
  };
}

export async function getJimengVideoResult(taskId: string, mode?: JimengVideoMode): Promise<JimengVideoResultPoll> {
  const av = getGetResultActionVersion();
  const body: Record<string, unknown> = { task_id: taskId };
  if (mode) {
    body.req_key = getReqKeyByMode(mode);
  }
  const raw = await signedInvoke({
    action: av.action,
    version: av.version,
    body,
  });
  return {
    raw,
    videoUrl: pickFirstMp4(raw),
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
