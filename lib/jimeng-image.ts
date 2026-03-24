import { buildVolcAuthorization, getUtcDateTimeNow, sha256Hex } from "@/lib/volc-sign";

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
    const direct = [
      "url",
      "image_url",
      "imageUrl",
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

function pickTaskId(raw: unknown): string | null {
  if (!raw) return null;
  const text = JSON.stringify(raw || {});
  const match =
    text.match(/"task_id"\s*:\s*"([^"]+)"/i) ||
    text.match(/"id"\s*:\s*"([^"]+)"/i) ||
    text.match(/"request_id"\s*:\s*"([^"]+)"/i) ||
    text.match(/"taskId"\s*:\s*"([^"]+)"/i);
  return match?.[1] || null;
}

export async function callJimengText2Image(params: {
  prompt: string;
  width: number;
  height: number;
  seed?: number;
}) {
  const cfg = getOpenApiConfig();
  const submit = getSubmitActionVersion();
  async function signedInvoke(action: string, version: string, payload: Record<string, unknown>) {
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

  const body = {
    req_key: getText2ImageReqKey(),
    prompt: params.prompt,
    width: params.width,
    height: params.height,
    seed: params.seed ?? Date.now(),
  };

  const submitResp = await signedInvoke(submit.action, submit.version, body);
  let imageUrl = pickFirstUrl(submitResp);
  if (imageUrl) return { raw: submitResp, imageUrl };

  const taskId = pickTaskId(submitResp);
  if (!taskId) {
    return { raw: submitResp, imageUrl: null };
  }

  const getResult = getGetResultActionVersion();
  const reqKey = getText2ImageReqKey();
  let last: unknown = submitResp;
  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    // 查询结果必须始终带 req_key，否则会报 missing req_key
    const resultResp = await signedInvoke(getResult.action, getResult.version, {
      task_id: taskId,
      req_key: reqKey,
    });
    last = resultResp;
    imageUrl = pickFirstUrl(resultResp);
    if (imageUrl) return { raw: resultResp, imageUrl };
  }

  return { raw: last, imageUrl: null };
}

export async function callJimengImage2Image(params: {
  prompt: string;
  width: number;
  height: number;
  referenceImageUrls: string[];
  seed?: number;
}) {
  const cfg = getOpenApiConfig();
  const submit = getSubmitActionVersion();
  const refs = (params.referenceImageUrls || []).map((x) => (x || "").trim()).filter(Boolean);
  const refUrls = refs.filter((x) => /^https?:\/\//.test(x));
  const refDataUrls = refs.filter((x) => x.startsWith("data:image/"));
  const sanitizeBase64 = (s: string) => s.replace(/\s+/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
  const refBase64List = refDataUrls
    .map((x) => x.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([\s\S]+)$/)?.[1] || "")
    .map((x) => sanitizeBase64(x))
    .filter((x) => x.length > 100 && x.length % 4 === 0);
  if (!refUrls.length && !refBase64List.length) {
    throw new Error("图生图缺少参考图（支持 http/https URL 或 data:image/base64）");
  }

  async function signedInvoke(action: string, version: string, payload: Record<string, unknown>) {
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

  const reqKey = getImage2ImageReqKey();
  const hasBase64 = refBase64List.length > 0;
  const baseBody = {
    req_key: reqKey,
    prompt: params.prompt,
    width: params.width,
    height: params.height,
    seed: params.seed ?? Date.now(),
  };
  const body = hasBase64
    ? {
        ...baseBody,
        // 避免 string 类型报错，使用数组类型的 base64 字段。
        binary_data_base64: refBase64List,
        reference_images: refBase64List.map((binary_data_base64) => ({ binary_data_base64 })),
      }
    : {
        ...baseBody,
        image_urls: refUrls,
        image_url: refUrls[0],
        reference_image_urls: refUrls,
        reference_images: refUrls.map((url) => ({ url })),
      };

  const submitResp = await signedInvoke(submit.action, submit.version, body);
  let imageUrl = pickFirstUrl(submitResp);
  if (imageUrl) return { raw: submitResp, imageUrl };

  const taskId = pickTaskId(submitResp);
  if (!taskId) {
    return { raw: submitResp, imageUrl: null };
  }

  const getResult = getGetResultActionVersion();
  let last: unknown = submitResp;
  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const resultResp = await signedInvoke(getResult.action, getResult.version, {
      task_id: taskId,
      req_key: reqKey,
    });
    last = resultResp;
    imageUrl = pickFirstUrl(resultResp);
    if (imageUrl) return { raw: resultResp, imageUrl };
  }
  return { raw: last, imageUrl: null };
}

