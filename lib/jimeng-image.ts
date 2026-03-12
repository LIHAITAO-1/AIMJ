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

  const rawText = JSON.stringify(submitResp || {});
  const taskIdMatch =
    rawText.match(/"task_id"\s*:\s*"([^"]+)"/i) ||
    rawText.match(/"id"\s*:\s*"([^"]+)"/i);
  const taskId = taskIdMatch?.[1];
  if (!taskId) {
    return { raw: submitResp, imageUrl: null };
  }

  const getResult = getGetResultActionVersion();
  const reqKey = getText2ImageReqKey();
  let last: unknown = submitResp;
  for (let i = 0; i < 12; i += 1) {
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

export async function callJimengImage2Image(params: {
  prompt: string;
  width: number;
  height: number;
  referenceImageUrls: string[];
  seed?: number;
}) {
  const cfg = getOpenApiConfig();
  const submit = getSubmitActionVersion();
  const refUrls = (params.referenceImageUrls || []).filter((x) => /^https?:\/\//.test(x) || x.startsWith("data:image/"));
  if (!refUrls.length) {
    throw new Error("图生图缺少参考图");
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
  const body = {
    req_key: reqKey,
    prompt: params.prompt,
    width: params.width,
    height: params.height,
    seed: params.seed ?? Date.now(),
    // 兼容不同字段命名，按接口版本择一生效。
    image_urls: refUrls,
    image_url: refUrls[0],
    reference_image_urls: refUrls,
    reference_images: refUrls.map((url) => ({ url })),
  };

  const submitResp = await signedInvoke(submit.action, submit.version, body);
  let imageUrl = pickFirstUrl(submitResp);
  if (imageUrl) return { raw: submitResp, imageUrl };

  const rawText = JSON.stringify(submitResp || {});
  const taskIdMatch = rawText.match(/"task_id"\s*:\s*"([^"]+)"/i) || rawText.match(/"id"\s*:\s*"([^"]+)"/i);
  const taskId = taskIdMatch?.[1];
  if (!taskId) {
    return { raw: submitResp, imageUrl: null };
  }

  const getResult = getGetResultActionVersion();
  let last: unknown = submitResp;
  for (let i = 0; i < 12; i += 1) {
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

