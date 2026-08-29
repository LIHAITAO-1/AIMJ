import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";

const CONTENT_TYPES: Record<string, string> = {
  aac: "audio/aac",
  gif: "image/gif",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  mov: "video/quicktime",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  png: "image/png",
  wav: "audio/wav",
  webm: "video/webm",
  webp: "image/webp",
};

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: { path: string[] } },
) {
  const segments = params.path || [];
  if (!segments.length || segments.some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment))) {
    return NextResponse.json({ ok: false, error: "无效的媒体地址" }, { status: 400 });
  }

  const relativePath = path.join(...segments);
  const mediaRoot = path.resolve(process.cwd(), "public", "uploads", "h3");
  const filePath = path.resolve(mediaRoot, relativePath);
  if (!filePath.startsWith(`${mediaRoot}${path.sep}`)) {
    return NextResponse.json({ ok: false, error: "无效的媒体地址" }, { status: 400 });
  }

  try {
    const body = await readFile(filePath);
    const extension = path.extname(filePath).slice(1).toLowerCase();
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPES[extension] || "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "媒体文件不存在" }, { status: 404 });
  }
}
