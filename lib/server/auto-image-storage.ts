import { put } from "@vercel/blob";
import { fetchZealmanImageOutput } from "@/lib/minimax-h3-zealman";

type AutoImageOutputInput = {
  taskId: string;
  filename: string;
  subfolder: string;
  type: string;
  sourceUrl?: string;
};

function safeFilename(value: string): string {
  return value.replace(/[^\w.-]+/g, "_").slice(0, 180) || "auto-image.png";
}

export async function persistAutoImageOutput(input: AutoImageOutputInput): Promise<string> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("缺少 BLOB_READ_WRITE_TOKEN，无法持久化图片");
  }

  // 结果接口已拿到源地址时直接读取，避免再次查询工作流导致输出状态不一致。
  const upstream = input.sourceUrl
    ? await fetch(new URL(input.sourceUrl, process.env.MINIMAX_H3_ZEALMAN_URL), {
        cache: "no-store",
      })
    : await fetchZealmanImageOutput(
        input.taskId,
        input.filename,
        input.subfolder,
        input.type,
      );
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
