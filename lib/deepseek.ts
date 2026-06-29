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
  fallback: T
): Promise<DeepSeekJsonResult<T>> {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return { data: fallback, usedModel: false };

  const baseUrl = process.env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com";
  const model = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-chat";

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
    cache: "no-store",
  });

  if (!res.ok) {
    return { data: fallback, usedModel: false };
  }

  const data = (await res.json()) as DeepSeekResponse;
  const raw = data.choices?.[0]?.message?.content || "";
  if (!raw) return { data: fallback, usedModel: false };

  try {
    return { data: JSON.parse(stripCodeFence(raw)) as T, usedModel: true };
  } catch {
    return { data: fallback, usedModel: false };
  }
}

export async function deepseekChatJson<T>(
  messages: DeepSeekMessage[],
  fallback: T
): Promise<T> {
  const result = await deepseekChatJsonDetailed(messages, fallback);
  return result.data;
}

