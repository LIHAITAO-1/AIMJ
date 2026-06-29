import { emitAccountBalanceChanged } from "@/lib/account-events";

type PollKind = "t2i" | "i2i";

/**
 * 调用 `/api/ai/generate-image`；若即梦返回异步 task，则在浏览器侧轮询 `/api/ai/generate-image/result`。
 * 避免在服务端一次等满队列时间，被 Vercel 等平台的函数超时掐断——此时火山侧仍会计费，但页面拿不到图。
 */
export async function fetchGeneratedImageWithJimengPoll(body: Record<string, unknown>): Promise<{
  imageUrl: string | null;
  prompt?: string;
  error?: string;
  need?: string[];
}> {
  const res = await fetch("/api/ai/generate-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const need = Array.isArray(data.need) ? (data.need as string[]) : undefined;
    return {
      imageUrl: null,
      error: String(data.error || "AI 生成失败"),
      need,
    };
  }

  const billing =
    data.billing && typeof data.billing === "object" ? (data.billing as Record<string, unknown>) : undefined;
  const chargedPoints = Number(billing?.chargedPoints || 0);
  if (chargedPoints > 0) {
    emitAccountBalanceChanged({
      scene: "image-generation",
      chargedPoints,
    });
  }

  if (typeof data.imageUrl === "string" && data.imageUrl) {
    return { imageUrl: data.imageUrl, prompt: typeof data.prompt === "string" ? data.prompt : undefined };
  }

  const taskId = typeof data.taskId === "string" ? data.taskId : "";
  const pollKind = data.pollKind as PollKind | undefined;
  if (data.status === "processing" && taskId && (pollKind === "t2i" || pollKind === "i2i")) {
    const deadline = Date.now() + 15 * 60 * 1000;
    const pollMs = 2000;
    const maxTransientFails = 16;
    let transientFails = 0;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollMs));
      try {
        const pr = await fetch("/api/ai/generate-image/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId, pollKind }),
        });
        let pd: Record<string, unknown>;
        try {
          pd = (await pr.json()) as Record<string, unknown>;
        } catch {
          transientFails += 1;
          if (transientFails >= maxTransientFails) {
            return { imageUrl: null, error: "查询图像结果时响应异常次数过多，请检查网络后重试。" };
          }
          continue;
        }
        if (!pr.ok || pd.ok === false) {
          transientFails += 1;
          if (transientFails >= maxTransientFails) {
            return {
              imageUrl: null,
              error: String(pd.error || pr.statusText || "查询图像结果失败"),
            };
          }
          continue;
        }
        transientFails = 0;
        if (pd.status === "failed") {
          return { imageUrl: null, error: String(pd.error || "图像生成失败") };
        }
        if (typeof pd.imageUrl === "string" && pd.imageUrl) {
          return { imageUrl: pd.imageUrl, prompt: typeof data.prompt === "string" ? data.prompt : undefined };
        }
      } catch {
        transientFails += 1;
        if (transientFails >= maxTransientFails) {
          return { imageUrl: null, error: "查询图像结果网络异常次数过多，请稍后重试。" };
        }
      }
    }
    return {
      imageUrl: null,
      error: "图像生成等待超时（约 15 分钟）。云端可能仍在排队，请稍后在火山控制台核对任务后再试。",
    };
  }

  return { imageUrl: null, error: "未返回图片地址" };
}
