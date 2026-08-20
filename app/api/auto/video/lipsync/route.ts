import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  fetchZealmanOutputUrl,
  isZealmanConfigured,
  submitZealmanLipSyncWorkflow,
} from "@/lib/minimax-h3-zealman";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function configured(name: string): string {
  return process.env[name]?.trim() || "";
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || /^127\.|^10\.|^192\.168\.|^169\.254\./.test(host);
}

async function downloadMedia(value: string, request: NextRequest): Promise<Buffer> {
  const url = new URL(value, request.nextUrl.origin);
  if (!/^https?:$/.test(url.protocol) || (url.hostname !== request.nextUrl.hostname && isPrivateHost(url.hostname))) {
    throw new Error("视频地址必须是公开的 HTTP(S) 地址");
  }
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`下载视频失败：HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(configured("FFMPEG_PATH") || "ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", (error) => reject(new Error(`FFmpeg 启动失败：${error.message}`)));
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`视频首帧提取失败（FFmpeg ${code ?? "unknown"}）：${stderr.slice(-800)}`)));
  });
}

function probeVideoSize(videoPath: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const child = spawn("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", videoPath], { stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    child.stdout?.on("data", (chunk) => { output += String(chunk); });
    child.on("close", () => {
      const match = output.trim().match(/^(\d+)x(\d+)/);
      resolve(match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 768, height: 1344 });
    });
    child.on("error", () => resolve({ width: 768, height: 1344 }));
  });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { videoUrl?: string; audioUrl?: string };
  const videoUrl = body.videoUrl?.trim() || "";
  const audioUrl = body.audioUrl?.trim() || "";
  if (!videoUrl || !audioUrl) return NextResponse.json({ ok: false, error: "缺少口型同步所需的视频或音频" }, { status: 400 });

  const endpoint = configured("AUTO_LIPSYNC_API_URL");
  if (!endpoint && isZealmanConfigured()) {
    let directory = "";
    try {
      directory = await mkdtemp(path.join(tmpdir(), "aimj-lipsync-"));
      const videoPath = path.join(directory, "input-video");
      const framePath = path.join(directory, "first-frame.jpg");
      await writeFile(videoPath, await downloadMedia(videoUrl, request));
      await runFfmpeg(["-y", "-i", videoPath, "-vf", "select=eq(n\\,0)", "-frames:v", "1", "-q:v", "2", framePath]);
      const [frame, size] = await Promise.all([readFile(framePath), probeVideoSize(videoPath)]);
      const result = await submitZealmanLipSyncWorkflow({
        imageUrl: `data:image/jpeg;base64,${frame.toString("base64")}`,
        audioUrl: new URL(audioUrl, request.nextUrl.origin).toString(),
        width: size.width,
        height: size.height,
      });
      if (!result.taskId) throw new Error(result.error || "5090 口型同步工作流未返回任务 ID");
      return NextResponse.json({ ok: true, status: "queued", taskId: result.taskId });
    } catch (error) {
      return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "5090 口型同步工作流提交失败" }, { status: 502 });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  if (!endpoint) return NextResponse.json({ ok: true, status: "skipped", reason: "未配置口型同步工作流" });

  try {
    // 兼容 MuseTalk、Wav2Lip 等同步接口；服务返回 JSON 地址或直接返回视频二进制均可。
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(configured("AUTO_LIPSYNC_API_KEY") ? { Authorization: `Bearer ${configured("AUTO_LIPSYNC_API_KEY")}` } : {}),
      },
      body: JSON.stringify({ video_url: videoUrl, audio_url: audioUrl }),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`口型同步服务失败：HTTP ${response.status}`);
    const contentType = response.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("video/")) {
      if (!configured("BLOB_READ_WRITE_TOKEN")) throw new Error("缺少 BLOB_READ_WRITE_TOKEN，无法保存口型同步视频");
      const blob = await put(
        `aimj/auto-video/${new Date().toISOString().slice(0, 10)}/lipsync-${Date.now()}.mp4`,
        Buffer.from(await response.arrayBuffer()),
        { access: "public", addRandomSuffix: true, contentType: contentType || "video/mp4", cacheControlMaxAge: 31536000 },
      );
      return NextResponse.json({ ok: true, status: "ready", videoUrl: blob.url });
    }
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const outputUrl = [data.videoUrl, data.video_url, data.outputUrl, data.output_url, data.url].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    if (!outputUrl) throw new Error("口型同步服务未返回视频地址");
    return NextResponse.json({ ok: true, status: "ready", videoUrl: outputUrl });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "口型同步失败" }, { status: 502 });
  }
}
