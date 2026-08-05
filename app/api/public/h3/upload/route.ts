import { NextRequest, NextResponse } from "next/server";
import { put } from "@vercel/blob";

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
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json({ ok: false, error: "服务端未配置媒体存储" }, { status: 503 });
    }

    const originalName = file.name.replace(/[\\/:*?"<>|]+/g, "_").replace(/^\.+/, "") || `h3-${Date.now()}.${fallbackExtension(type)}`;
    const blob = await put(`h3-public/${new Date().toISOString().slice(0, 10)}/${originalName}`, file, {
      access: "public",
      addRandomSuffix: true,
      contentType: type,
      cacheControlMaxAge: 86400,
    });
    return NextResponse.json({ ok: true, url: blob.url, kind: isImage ? "image" : isVideo ? "video" : "audio" });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "媒体上传失败" }, { status: 500 });
  }
}
