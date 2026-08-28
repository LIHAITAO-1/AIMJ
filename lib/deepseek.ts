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

export interface DeepSeekJsonResult<T> {
  data: T;
  usedModel: boolean;
  error?: string;
}

type DeepSeekRequestOptions = {
  operation?: string;
  throwOnError?: boolean;
};

function errorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return "未知网络错误";
  const source = error as { cause?: unknown; code?: unknown; errno?: unknown; syscall?: unknown; hostname?: unknown };
  const cause = source.cause && typeof source.cause === "object"
    ? source.cause as { code?: unknown; errno?: unknown; syscall?: unknown; hostname?: unknown; message?: unknown }
    : undefined;
  const code = [source.code, source.errno, cause?.code, cause?.errno].find((value) => typeof value === "string") as string | undefined;
  const syscall = [source.syscall, cause?.syscall].find((value) => typeof value === "string") as string | undefined;
  const hostname = [source.hostname, cause?.hostname].find((value) => typeof value === "string") as string | undefined;
  const parts = [code, syscall, hostname].filter(Boolean);
  return parts.length ? parts.join(" / ") : "网络连接被拒绝、中断或超时";
}

function operationLabel(options?: DeepSeekRequestOptions): string {
  return options?.operation ? `${options.operation}：` : "DeepSeek 请求：";
}

function throwOrReturnFallback<T>(message: string, fallback: T, options?: DeepSeekRequestOptions): DeepSeekJsonResult<T> {
  console.error(message);
  if (options?.throwOnError) throw new Error(message);
  return { data: fallback, usedModel: false, error: message };
}

function stripCodeFence(text: string): string {
  const t = text.trim();
  if (t.startsWith("```")) {
    return t.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();
  }
  return t;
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

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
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
      cache: "no-store",
    });
  } catch (error) {
    const message = `${operationLabel(options)}无法连接 ${baseUrl}；${errorDetail(error)}。请检查服务器外网、DNS、代理、防火墙和 DEEPSEEK_BASE_URL 配置。`;
    return throwOrReturnFallback(message, fallback, options);
  }

  if (!res.ok) {
    const responseText = (await res.text()).replace(/\s+/g, " ").trim().slice(0, 500);
    const detail = responseText ? ` 上游信息：${responseText}` : "";
    const message = `${operationLabel(options)}DeepSeek 返回 HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}。${detail} 请检查 API Key、账户额度、模型名称和接口地址。`;
    return throwOrReturnFallback(message, fallback, options);
  }

  let data: DeepSeekResponse;
  try {
    data = (await res.json()) as DeepSeekResponse;
  } catch (error) {
    const message = `${operationLabel(options)}DeepSeek 返回内容不是有效 JSON；${errorDetail(error)}。`;
    return throwOrReturnFallback(message, fallback, options);
  }
  const raw = data.choices?.[0]?.message?.content || "";
  if (!raw) {
    const message = `${operationLabel(options)}DeepSeek 响应中没有 choices.message.content，可能是模型或上游响应格式不匹配。`;
    return throwOrReturnFallback(message, fallback, options);
  }

  try {
    return { data: JSON.parse(stripCodeFence(raw)) as T, usedModel: true };
  } catch {
    const message = `${operationLabel(options)}模型返回的内容不是有效 JSON，无法解析结构化结果。`;
    return throwOrReturnFallback(message, fallback, options);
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

