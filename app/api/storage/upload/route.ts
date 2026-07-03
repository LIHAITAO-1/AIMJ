import { NextRequest, NextResponse } from "next/server";
import { put } from "@vercel/blob";

type UploadReq = {
  dataUrl?: string;
  filename?: string;
};

function parseDataUrl(dataUrl: string): { mime: string; buffer: Buffer } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  const b64 = match[2] || "";
  try {
    return { mime, buffer: Buffer.from(b64, "base64") };
  } catch {
    return null;
  }
}

function extFromMime(mime: string) {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "video/mp4") return "mp4";
  if (mime === "video/webm") return "webm";
  if (mime === "video/quicktime") return "mov";
  if (mime === "audio/mpeg") return "mp3";
  if (mime === "audio/mp3") return "mp3";
  if (mime === "audio/wav" || mime === "audio/x-wav") return "wav";
  if (mime === "audio/mp4") return "m4a";
  if (mime === "audio/aac") return "aac";
  if (mime === "audio/ogg") return "ogg";
  return "bin";
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as UploadReq;
    const dataUrl = (body.dataUrl || "").trim();
    if (!dataUrl) return NextResponse.json({ error: "缺少 dataUrl" }, { status: 400 });

    const parsed = parseDataUrl(dataUrl);
    if (!parsed) return NextResponse.json({ error: "dataUrl 格式错误" }, { status: 400 });

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json(
        { error: "缺少 BLOB_READ_WRITE_TOKEN，无法上传到云端存储" },
        { status: 500 }
      );
    }

    const originalName = (body.filename || "").replace(/[^\w.-]+/g, "_");
    const fallback = `upload_${Date.now()}.${extFromMime(parsed.mime)}`;
    const finalName = originalName || fallback;

    const pathname = `aimj/${new Date().toISOString().slice(0, 10)}/${finalName}`;
    const blob = await put(pathname, parsed.buffer, {
      access: "public",
      addRandomSuffix: true,
      contentType: parsed.mime,
      cacheControlMaxAge: 31536000,
    });

    return NextResponse.json({ url: blob.url });
  } catch (e) {
    const message = e instanceof Error ? e.message : "上传失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

