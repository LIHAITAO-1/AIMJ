import {
  normalizeLanguageModel,
  type LanguageModelKey,
} from "./language-model-types";

type LanguageModelMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type LanguageModelResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
};

export type LanguageModelJsonResult<T> = {
  data: T;
  usedModel: boolean;
  model: LanguageModelKey;
  error?: string;
};

type LanguageModelOptions = {
  operation?: string;
  signal?: AbortSignal;
};

function modelConfig(model: LanguageModelKey) {
  if (model === "gpt-5.6-luna-high") {
    return {
      apiKey: process.env.OPENAI_API_KEY?.trim(),
      baseUrl: process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1",
      model: process.env.OPENAI_MODEL?.trim() || "gpt-5.6-luna",
      reasoningEffort: process.env.OPENAI_REASONING_EFFORT?.trim() || "high",
    };
  }
  return {
    apiKey: process.env.DEEPSEEK_API_KEY?.trim(),
    baseUrl: process.env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com",
    model: process.env.DEEPSEEK_MODEL?.trim() || "deepseek-v4-flash",
    reasoningEffort: "",
  };
}

function operationLabel(options?: LanguageModelOptions): string {
  return options?.operation ? `${options.operation}：` : "语言模型请求：";
}

function errorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return "未知网络错误";
  const source = error as { cause?: unknown; code?: unknown; name?: unknown };
  const cause = source.cause && typeof source.cause === "object"
    ? source.cause as { code?: unknown; errno?: unknown }
    : undefined;
  const code = [source.code, cause?.code, cause?.errno].find((value) => typeof value === "string");
  if (source.name === "TimeoutError") return "请求超时";
  return typeof code === "string" ? code : "网络连接被拒绝、中断或超时";
}

function stripCodeFence(text: string): string {
  const value = text.trim();
  if (!value.startsWith("```")) return value;
  return value.replace(/^```[a-zA-Z]*\r?\n?/, "").replace(/\r?\n?```$/, "").trim();
}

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

function fallbackResult<T>(model: LanguageModelKey, message: string, fallback: T): LanguageModelJsonResult<T> {
  console.error(message);
  return { data: fallback, usedModel: false, model, error: message };
}

export async function languageModelChatJson<T>(
  modelInput: unknown,
  messages: LanguageModelMessage[],
  fallback: T,
  options?: LanguageModelOptions,
): Promise<LanguageModelJsonResult<T>> {
  const modelKey = normalizeLanguageModel(modelInput);
  const config = modelConfig(modelKey);
  if (!config.apiKey) {
    return fallbackResult(
      modelKey,
      `${operationLabel(options)}未配置${modelKey === "gpt-5.6-luna-high" ? " OPENAI_API_KEY" : " DEEPSEEK_API_KEY"}。`,
      fallback,
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30 * 60 * 1000);
  const abortExternalRequest = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", abortExternalRequest, { once: true });
  }

  try {
    const body: Record<string, unknown> = {
      model: config.model,
      response_format: { type: "json_object" },
      messages,
    };
    if (config.reasoningEffort) body.reasoning_effort = config.reasoningEffort;
    else body.temperature = 0.2;

    const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      const detail = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 500);
      return fallbackResult(
        modelKey,
        `${operationLabel(options)}${config.model} 返回 HTTP ${response.status}${detail ? `：${detail}` : ""}。`,
        fallback,
      );
    }

    const data = (await response.json()) as LanguageModelResponse;
    const raw = data.choices?.[0]?.message?.content || "";
    if (!raw) return fallbackResult(modelKey, `${operationLabel(options)}${config.model} 没有返回有效内容。`, fallback);
    try {
      return { data: JSON.parse(extractJsonValue(raw)) as T, usedModel: true, model: modelKey };
    } catch {
      return fallbackResult(modelKey, `${operationLabel(options)}${config.model} 返回内容不是有效 JSON。`, fallback);
    }
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    return fallbackResult(
      modelKey,
      `${operationLabel(options)}无法连接 ${config.baseUrl}；${errorDetail(error)}。`,
      fallback,
    );
  } finally {
    clearTimeout(timeout);
    options?.signal?.removeEventListener("abort", abortExternalRequest);
  }
}
