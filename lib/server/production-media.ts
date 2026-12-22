import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

export function studioOrigin() {
  return new URL(process.env.AUTO_VIDEO_WORKER_URL || "http://127.0.0.1:3000").origin;
}
export async function mediaCommand(args: string[], probe = false, cwd?: string) {
  const command = probe
    ? process.env.FLASHVSR_FFPROBE_PATH || "ffprobe"
    : process.env.FFMPEG_PATH || process.env.FLASHVSR_FFMPEG_PATH || "ffmpeg";
  try {
    return await promisify(execFile)(command, ["-v", "error", ...args], {
      cwd,
      timeout: 900000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error(`服务器未安装 ${probe ? "ffprobe" : "FFmpeg"}`);
    throw new Error("视频读取或编码失败，请检查源视频和服务端媒体工具");
  }
}
export async function withMediaDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "aimj-edit-"));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export function trustedMediaUrl(raw: string) {
  const url = new URL(raw, studioOrigin());
  if (url.username || url.password) throw new Error("无效素材地址");
  if (
    url.origin === studioOrigin() &&
    ["/api/public/h3/video/file", "/api/public/autodl/video/file", "/api/auto/images/file"].includes(url.pathname)
  )
    return url;
  const hosts = (process.env.AUTO_MEDIA_HOSTS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (
    url.protocol === "https:" &&
    !url.port &&
    (url.hostname.endsWith(".public.blob.vercel-storage.com") || hosts.includes(url.hostname))
  )
    return url;
  throw new Error("请将素材 CDN 的主机名加入 AUTO_MEDIA_HOSTS，或使用站内生成的视频");
}
export async function downloadMedia(url: string, path: string, limit = 300 * 1024 * 1024) {
  const res = await fetch(trustedMediaUrl(url), {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok || !res.body) throw new Error(`素材下载失败（HTTP ${res.status}）`);
  let received = 0;
  const bound = new Transform({
    transform(chunk, _, cb) {
      received += chunk.length;
      cb(received > limit ? new Error("素材过大") : null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
    bound,
    createWriteStream(path, { flags: "wx" }),
  );
}
export async function captureTail(url: string) {
  return withMediaDir(async (dir) => {
    await downloadMedia(url, join(dir, "in.mp4"));
    await mediaCommand(
      [
        "-protocol_whitelist",
        "file,pipe",
        "-sseof",
        "-0.10",
        "-i",
        "in.mp4",
        "-frames:v",
        "1",
        "-q:v",
        "2",
        "frame.jpg",
      ],
      false,
      dir,
    );
    return "data:image/jpeg;base64," + (await readFile(join(dir, "frame.jpg"))).toString("base64");
  });
}
