import { put } from "@vercel/blob";
import { fetchAutoDLVideoSource } from "@/lib/autodl-comfyui";

function safeFilename(value: string): string {
  return value.replace(/[^\w.-]+/g, "_").slice(0, 180) || "autodl-video.mp4";
}

// AutoDL 返回的临时 URL 需要尽快转存，否则刷新页面后可能失效。
export async function persistAutoDLVideoOutput(sourceUrl: string, taskId: string): Promise<string> {
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    throw new Error("未配置 BLOB_READ_WRITE_TOKEN");
  }
  const upstream = await fetchAutoDLVideoSource(sourceUrl);
  if (!upstream.ok || !upstream.body) {
    throw new Error("AutoDL 视频地址已失效，无法保存");
  }
  const body = await upstream.arrayBuffer();
  const blob = await put(
    `aimj/auto-videos/${new Date().toISOString().slice(0, 10)}/autodl-${safeFilename(taskId)}.mp4`,
    body,
    {
      access: "public",
      addRandomSuffix: true,
      contentType: upstream.headers.get("content-type") || "video/mp4",
      cacheControlMaxAge: 31536000,
    },
  );
  return blob.url;
}
