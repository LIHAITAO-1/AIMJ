import { NextRequest, NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { randomUUID } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4", "audio/aac", "audio/ogg"]);

function fallbackExtension(type: string): string {
  const extensions: Record<string, string> = {
    "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/png": "png",
    "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
    "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
    "audio/mp4": "m4a", "audio/aac": "aac", "audio/ogg": "ogg",
  };
  return extensions[type] || "bin";
}

function publicOrigin(req: NextRequest): string {
  const configured = process.env.APP_BASE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
    } catch {
      // 使用请求头回退，避免错误的站点地址阻塞上传。
    }
  }
  const protocol = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.nextUrl.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host") || req.nextUrl.host;
  return `${protocol}://${host}`;
}

async function saveToLocalPublicDirectory(req: NextRequest, file: File, type: string): Promise<string> {
  const date = new Date().toISOString().slice(0, 10);
  const extension = fallbackExtension(type);
  const relativePath = path.join(date, `${randomUUID()}.${extension}`);
  const absolutePath = path.join(process.cwd(), "public", "uploads", "h3", relativePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, Buffer.from(await file.arrayBuffer()));
  const publicPath = relativePath.split(path.sep).join("/");
  return `${publicOrigin(req)}/api/public/h3/media/${publicPath}`;
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "缺少上传文件" }, { status: 400 });

    const type = file.type.toLowerCase();
    const isImage = IMAGE_TYPES.has(type);
    const isVideo = VIDEO_TYPES.has(type);
    const isAudio = AUDIO_TYPES.has(type);
    if (!isImage && !isVideo && !isAudio) {
      return NextResponse.json({ ok: false, error: "仅支持 PNG、JPG、WEBP、GIF、MP4、WebM、MOV、MP3、WAV、M4A、AAC 或 OGG 文件" }, { status: 400 });
    }
    const maxSize = isImage ? 12 * 1024 * 1024 : isVideo ? 200 * 1024 * 1024 : 50 * 1024 * 1024;
    if (file.size > maxSize) {
      return NextResponse.json({ ok: false, error: `${isImage ? "图片不能超过 12MB" : isVideo ? "参考视频不能超过 200MB" : "参考音频不能超过 50MB"}` }, { status: 413 });
    }
    const originalName = file.name.replace(/[\\/:*?"<>|]+/g, "_").replace(/^\.+/, "") || `h3-${Date.now()}.${fallbackExtension(type)}`;
    const kind = isImage ? "image" : isVideo ? "video" : "audio";
    if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
      const url = await saveToLocalPublicDirectory(req, file, type);
      return NextResponse.json({ ok: true, url, kind, storage: "local" });
    }

    try {
      const blob = await put(`h3-public/${new Date().toISOString().slice(0, 10)}/${originalName}`, file, {
        access: "public",
        addRandomSuffix: true,
        contentType: type,
        cacheControlMaxAge: 86400,
      });
      return NextResponse.json({ ok: true, url: blob.url, kind, storage: "blob" });
    } catch (blobError) {
      // Blob 配额满时仍保留 H3 所需的公网地址，站点磁盘作为兜底存储。
      const url = await saveToLocalPublicDirectory(req, file, type);
      console.warn("H3 媒体已改用本机公开存储：", blobError instanceof Error ? blobError.message : blobError);
      return NextResponse.json({ ok: true, url, kind, storage: "local" });
    }
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "媒体上传失败" }, { status: 500 });
  }
}
