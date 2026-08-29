import { put } from "@vercel/blob";
import { fetchZealmanImageOutput } from "@/lib/minimax-h3-zealman";

type AutoImageOutputInput = {
  taskId: string;
  filename: string;
  subfolder: string;
  type: string;
  sourceUrl?: string;
};

const OUTPUT_RETRY_DELAYS_MS = [0, 1_500, 3_000, 5_000, 8_000];

function safeFilename(value: string): string {
  return value.replace(/[^\w.-]+/g, "_").slice(0, 180) || "auto-image.png";
}

function shouldRetryOutput(response: Response): boolean {
  return response.status === 404 || response.status === 409 || response.status === 425 || response.status === 429 || response.status >= 500;
}

async function waitForOutput(input: AutoImageOutputInput): Promise<Response> {
  let lastResponse: Response | null = null;
  let lastError: unknown;
  for (const delay of OUTPUT_RETRY_DELAYS_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      // 工作流刚返回结果时，ComfyUI 的文件服务可能还没有完成落盘。
      const response = input.sourceUrl
        ? await fetch(new URL(input.sourceUrl, process.env.MINIMAX_H3_ZEALMAN_URL), { cache: "no-store" })
        : await fetchZealmanImageOutput(input.taskId, input.filename, input.subfolder, input.type);
      lastResponse = response;
      if (response.ok && response.body) return response;
      if (!shouldRetryOutput(response)) return response;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return lastResponse || new Response("图片输出文件暂不可用", { status: 404 });
}

export async function persistAutoImageOutput(input: AutoImageOutputInput): Promise<string> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("缺少 BLOB_READ_WRITE_TOKEN，无法持久化图片");
  }

  // 结果接口已拿到源地址时直接读取，避免再次查询工作流导致输出状态不一致。
  const upstream = await waitForOutput(input);
  if (!upstream.ok || !upstream.body) {
    throw new Error("图片输出文件暂不可用，无法持久化");
  }

  const contentType = upstream.headers.get("content-type") || "image/png";
  const body = await upstream.arrayBuffer();
  const blob = await put(
    `aimj/auto-images/${new Date().toISOString().slice(0, 10)}/${safeFilename(input.filename)}`,
    body,
    {
      access: "public",
      addRandomSuffix: true,
      contentType,
      cacheControlMaxAge: 31536000,
    },
  );
  return blob.url;
}
