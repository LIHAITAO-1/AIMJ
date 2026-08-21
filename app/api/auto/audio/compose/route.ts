import { put } from "@vercel/blob";
import { NextRequest, NextResponse } from "next/server";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function download(url: string): Promise<Buffer> {
  return fetch(url, { cache: "no-store" }).then(async (response) => {
    if (!response.ok) throw new Error(`音频下载失败：HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  });
}

// 通过 FFmpeg 按台词时间顺序拼接多个角色的音频片段。
function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH?.trim() || "ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", (error) => reject(error));
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`音频拼接失败：FFmpeg ${code ?? "unknown"} ${stderr.slice(-800)}`)));
  });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { audioUrls?: string[] };
  const audioUrls = Array.isArray(body.audioUrls) ? body.audioUrls.filter((url): url is string => typeof url === "string" && url.trim().length > 0) : [];
  if (!audioUrls.length) return NextResponse.json({ ok: false, error: "缺少音频片段" }, { status: 400 });
  if (audioUrls.length === 1) return NextResponse.json({ ok: true, status: "ready", audioUrl: audioUrls[0] });
  if (!process.env.BLOB_READ_WRITE_TOKEN?.trim()) return NextResponse.json({ ok: false, error: "缺少 BLOB_READ_WRITE_TOKEN，无法保存合成音频" }, { status: 503 });

  let directory = "";
  try {
    // 使用临时目录处理远程音频，完成后统一清理，避免服务器留下中间文件。
    directory = await mkdtemp(path.join(tmpdir(), "aimj-auto-compose-"));
    const inputPaths = audioUrls.map((_, index) => path.join(directory, `input-${index}.audio`));
    await Promise.all(audioUrls.map(async (url, index) => writeFile(inputPaths[index], await download(url))));
    const outputPath = path.join(directory, "output.mp3");
    const filter = `${inputPaths.map((_, index) => `[${index}:a]`).join("")}concat=n=${inputPaths.length}:v=0:a=1[out]`;
    await runFfmpeg([
      "-y",
      ...inputPaths.flatMap((input) => ["-i", input]),
      "-filter_complex", filter,
      "-map", "[out]",
      "-c:a", "libmp3lame",
      "-q:a", "3",
      outputPath,
    ]);
    const blob = await put(
      `aimj/auto-audio/${new Date().toISOString().slice(0, 10)}/dialogue-composed-${Date.now()}.mp3`,
      await readFile(outputPath),
      { access: "public", addRandomSuffix: true, contentType: "audio/mpeg", cacheControlMaxAge: 31536000 },
    );
    return NextResponse.json({ ok: true, status: "ready", audioUrl: blob.url });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "音频拼接失败" }, { status: 502 });
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
