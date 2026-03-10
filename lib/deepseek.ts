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

function stripCodeFence(text: string): string {
  const t = text.trim();
  if (t.startsWith("```")) {
    return t.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();
  }
  return t;
}

export async function deepseekChatJson<T>(
  messages: DeepSeekMessage[],
  fallback: T
): Promise<T> {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return fallback;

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
    return fallback;
  }

  const data = (await res.json()) as DeepSeekResponse;
  const raw = data.choices?.[0]?.message?.content || "";
  if (!raw) return fallback;

  try {
    return JSON.parse(stripCodeFence(raw)) as T;
  } catch {
    return fallback;
  }
}

