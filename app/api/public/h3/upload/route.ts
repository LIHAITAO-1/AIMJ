import { NextRequest, NextResponse } from "next/server";
import { put } from "@vercel/blob";

function parseDataUrl(value: string): { mime: string; buffer: Buffer } | null {
  const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
  if (!match) return null;
  try {
    return { mime: match[1], buffer: Buffer.from(match[2], "base64") };
  } catch {
    return null;
  }
}

function extension(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "png";
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { dataUrl?: string; filename?: string };
    const parsed = parseDataUrl(body.dataUrl?.trim() || "");
    if (!parsed) return NextResponse.json({ ok: false, error: "只支持 PNG、JPG、WEBP 或 GIF 图片" }, { status: 400 });
    if (parsed.buffer.byteLength > 12 * 1024 * 1024) {
      return NextResponse.json({ ok: false, error: "图片不能超过 12MB" }, { status: 413 });
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return NextResponse.json({ ok: false, error: "服务端未配置图片存储，请直接填写图片 URL" }, { status: 503 });
    }
    const safeName = (body.filename || `h3-${Date.now()}`).replace(/[^\w.-]+/g, "_");
    const blob = await put(`h3-public/${new Date().toISOString().slice(0, 10)}/${safeName}.${extension(parsed.mime)}`, parsed.buffer, {
      access: "public",
      addRandomSuffix: true,
      contentType: parsed.mime,
      cacheControlMaxAge: 86400,
    });
    return NextResponse.json({ ok: true, url: blob.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "图片上传失败" }, { status: 500 });
  }
}
