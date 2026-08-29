import { BlobNotFoundError, head, put } from "@vercel/blob";
import { fetchAutoDLVideoSource } from "@/lib/autodl-comfyui";

function safeFilename(value: string): string {
  return value.replace(/[^\w.-]+/g, "_").slice(0, 180) || "autodl-video.mp4";
}

// AutoDL 返回的临时 URL 需要尽快转存，否则刷新页面后可能失效。
export async function persistAutoDLVideoOutput(sourceUrl: string, taskId: string): Promise<string> {
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    throw new Error("未配置 BLOB_READ_WRITE_TOKEN");
  }

  const pathname = `aimj/auto-videos/autodl-${safeFilename(taskId)}.mp4`;
  try {
    return (await head(pathname)).url;
  } catch (error) {
    if (!(error instanceof BlobNotFoundError)) throw error;
  }

  const upstream = await fetchAutoDLVideoSource(sourceUrl);
  if (!upstream.ok || !upstream.body) {
    throw new Error("AutoDL 视频地址已失效，无法保存");
  }
  const body = await upstream.arrayBuffer();
  try {
    const blob = await put(pathname, body, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: upstream.headers.get("content-type") || "video/mp4",
      cacheControlMaxAge: 31536000,
    });
    return blob.url;
  } catch (error) {
    try {
      return (await head(pathname)).url;
    } catch {
      throw error;
    }
  }
}
