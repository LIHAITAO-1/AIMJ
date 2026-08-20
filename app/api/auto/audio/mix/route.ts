import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || /^127\.|^10\.|^192\.168\.|^169\.254\./.test(host);
}

async function downloadMedia(value: string, request: NextRequest): Promise<Buffer> {
  const url = new URL(value, request.nextUrl.origin);
  if (!/^https?:$/.test(url.protocol) || (url.hostname !== request.nextUrl.hostname && isPrivateHost(url.hostname))) {
    throw new Error("媒体地址必须是公开的 HTTP(S) 地址");
  }
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`下载媒体失败：HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function runFfmpeg(videoPath: string, audioPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const command = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
    const child = spawn(command, [
      "-y", "-i", videoPath, "-i", audioPath,
      "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest", outputPath,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", (error) => reject(new Error(`FFmpeg 启动失败：${error.message}`)));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`音频合成失败（FFmpeg ${code ?? "unknown"}）：${stderr.slice(-1200)}`));
    });
  });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { videoUrl?: string; audioUrl?: string };
  const videoUrl = body.videoUrl?.trim() || "";
  const audioUrl = body.audioUrl?.trim() || "";
  if (!videoUrl || !audioUrl) return NextResponse.json({ ok: false, error: "缺少视频或音频地址" }, { status: 400 });
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) return NextResponse.json({ ok: false, error: "缺少 BLOB_READ_WRITE_TOKEN，无法保存合成视频" }, { status: 503 });

  let directory = "";
  try {
    directory = await mkdtemp(path.join(tmpdir(), "aimj-auto-audio-"));
    const videoPath = path.join(directory, "input-video");
    const audioPath = path.join(directory, "input-audio");
    const outputPath = path.join(directory, "output.mp4");
    const [video, audio] = await Promise.all([downloadMedia(videoUrl, request), downloadMedia(audioUrl, request)]);
    await Promise.all([writeFile(videoPath, video), writeFile(audioPath, audio)]);
    await runFfmpeg(videoPath, audioPath, outputPath);
    const output = await readFile(outputPath);
    const blob = await put(
      `aimj/auto-video/${new Date().toISOString().slice(0, 10)}/voiced-${Date.now()}.mp4`,
      output,
      { access: "public", addRandomSuffix: true, contentType: "video/mp4", cacheControlMaxAge: 31536000 },
    );
    return NextResponse.json({ ok: true, status: "ready", videoUrl: blob.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "音频合成失败" }, { status: 502 });
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
