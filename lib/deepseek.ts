type DeepSeekMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

interface DeepSeekResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

const DEEPSEEK_MIN_REQUEST_TIMEOUT_MS = 120_000;
const DEEPSEEK_MAX_REQUEST_TIMEOUT_MS = 30 * 60 * 1000;

export interface DeepSeekJsonResult<T> {
  data: T;
  usedModel: boolean;
  error?: string;
}

type DeepSeekRequestOptions = {
  operation?: string;
  signal?: AbortSignal;
};

function errorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return "未知网络错误";
  const source = error as { cause?: unknown; code?: unknown; errno?: unknown; syscall?: unknown; hostname?: unknown; name?: unknown };
  const cause = source.cause && typeof source.cause === "object"
    ? source.cause as { code?: unknown; errno?: unknown; syscall?: unknown; hostname?: unknown; message?: unknown }
    : undefined;
  const code = [source.code, source.errno, cause?.code, cause?.errno].find((value) => typeof value === "string") as string | undefined;
  const syscall = [source.syscall, cause?.syscall].find((value) => typeof value === "string") as string | undefined;
  const hostname = [source.hostname, cause?.hostname].find((value) => typeof value === "string") as string | undefined;
  const parts = [code, syscall, hostname].filter(Boolean);
  if (!parts.length && source.name === "TimeoutError") return "请求超时";
  return parts.length ? parts.join(" / ") : "网络连接被拒绝、中断或超时";
}

function operationLabel(options?: DeepSeekRequestOptions): string {
  return options?.operation ? `${options.operation}：` : "DeepSeek 请求：";
}

function requestTimeoutMs(messages: DeepSeekMessage[]): number {
  const inputChars = messages.reduce((total, message) => total + message.content.length, 0);
  // 输入越长，模型生成结构化结果所需时间越久；最多等待 30 分钟。
  const extraMinutes = Math.ceil(Math.max(0, inputChars - 8_000) / 12_000);
  return Math.min(
    DEEPSEEK_MAX_REQUEST_TIMEOUT_MS,
    Math.max(DEEPSEEK_MIN_REQUEST_TIMEOUT_MS, (2 + extraMinutes) * 60 * 1000),
  );
}

function returnFallback<T>(message: string, fallback: T): DeepSeekJsonResult<T> {
  console.error(message);
  return { data: fallback, usedModel: false, error: message };
}

function stripCodeFence(text: string): string {
  const t = text.trim();
  if (t.startsWith("```")) {
    return t.replace(/^```[a-zA-Z]*\r?\n?/, "").replace(/\r?\n?```$/, "").trim();
  }
  return t;
}

// 兼容模型偶尔在 JSON 前后附带说明，只截取首个完整 JSON 值并保留字符串内容。
function extractJsonValue(text: string): string {
  const source = stripCodeFence(text);
  const start = source.search(/[\[{]/);
  if (start < 0) return source;

  const stack: string[] = [];
  let quoted = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === "{" || char === "[") stack.push(char);
    else if (char === "}" || char === "]") {
      const opening = stack[stack.length - 1];
      if ((char === "}" && opening !== "{") || (char === "]" && opening !== "[")) break;
      stack.pop();
      if (!stack.length) return source.slice(start, index + 1).trim();
    }
  }
  return source;
}

export async function deepseekChatJsonDetailed<T>(
  messages: DeepSeekMessage[],
  fallback: T,
  options?: DeepSeekRequestOptions,
): Promise<DeepSeekJsonResult<T>> {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return { data: fallback, usedModel: false };

  const baseUrl = process.env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com";
  const model = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";
  const requestController = new AbortController();
  const timeoutId = setTimeout(() => requestController.abort(), requestTimeoutMs(messages));
  const abortExternalRequest = () => requestController.abort();
  if (options?.signal) {
    if (options.signal.aborted) requestController.abort();
    else options.signal.addEventListener("abort", abortExternalRequest, { once: true });
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages,
      }),
      signal: requestController.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const responseText = (await res.text()).replace(/\s+/g, " ").trim().slice(0, 500);
      const detail = responseText ? ` 上游信息：${responseText}` : "";
      const message = `${operationLabel(options)}DeepSeek 返回 HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}。${detail} 请检查 API Key、账户额度、模型名称和接口地址。`;
      return returnFallback(message, fallback);
    }

    let data: DeepSeekResponse;
    try {
      data = (await res.json()) as DeepSeekResponse;
    } catch (error) {
      if (options?.signal?.aborted) throw error;
      const message = `${operationLabel(options)}DeepSeek 返回内容不是有效 JSON；${errorDetail(error)}。`;
      return returnFallback(message, fallback);
    }
    const raw = data.choices?.[0]?.message?.content || "";
    if (!raw) {
      const message = `${operationLabel(options)}DeepSeek 响应中没有 choices.message.content，可能是模型或上游响应格式不匹配。`;
      return returnFallback(message, fallback);
    }

    try {
      return { data: JSON.parse(extractJsonValue(raw)) as T, usedModel: true };
    } catch {
      const message = `${operationLabel(options)}模型返回的内容不是有效 JSON，无法解析结构化结果。`;
      return returnFallback(message, fallback);
    }
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    const message = `${operationLabel(options)}无法连接 ${baseUrl}；${errorDetail(error)}。请检查服务器外网、DNS、代理、防火墙和 DEEPSEEK_BASE_URL 配置。`;
    return returnFallback(message, fallback);
  } finally {
    clearTimeout(timeoutId);
    options?.signal?.removeEventListener("abort", abortExternalRequest);
  }
}

export async function deepseekChatJson<T>(
  messages: DeepSeekMessage[],
  fallback: T,
  options?: DeepSeekRequestOptions,
): Promise<T> {
  const result = await deepseekChatJsonDetailed(messages, fallback, options);
  return result.data;
}
