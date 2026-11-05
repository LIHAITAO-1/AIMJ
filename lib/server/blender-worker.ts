import { NextRequest, NextResponse } from "next/server";
import { mockWorkerFetch } from "@/lib/server/mock-blender-worker";

const UPLOAD_LIMIT = 48 * 1024 * 1024;
const IMAGE_LIMIT = 12 * 1024 * 1024;
const ALLOWED_FILES = new Set(["whiteblock-video.mp4", "model.glb", "model.obj", "model.stl", "scene.blend"]);

function config() {
  const base = process.env.BLENDER_WORKER_URL?.trim().replace(/\/$/, "");
  const token = process.env.BLENDER_WORKER_TOKEN?.trim();
  if (!base || !token) throw new Error("白模生成服务尚未配置：请在网站服务器设置 BLENDER_WORKER_URL 和 BLENDER_WORKER_TOKEN");
  let url: URL;
  try { url = new URL(base); } catch { throw new Error("BLENDER_WORKER_URL 必须是有效的 HTTP(S) 地址"); }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("远程白模生成服务必须使用 HTTPS");
  return { base: url.origin + url.pathname.replace(/\/$/, ""), token };
}

export function rejectCrossSite(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ ok: false, error: "Invalid request origin" }, { status: 403 });
  return null;
}

export async function workerFetch(path: string, init: RequestInit = {}) {
  const mode = process.env.BLENDER_WORKER_MODE?.trim().toLowerCase() || "remote";
  if (mode === "mock") return mockWorkerFetch(path, init);
  if (mode !== "remote") throw new Error("BLENDER_WORKER_MODE 仅支持 remote 或 mock");
  const { base, token } = config();
  return fetch(`${base}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: init.signal || AbortSignal.timeout(60_000),
  });
}

export async function safeWorkerJson(response: Response) {
  const text = await response.text();
  try { return JSON.parse(text) as Record<string, unknown>; }
  catch { throw new Error(`白模工作节点返回了无法解析的响应（HTTP ${response.status}）`); }
}

export function allowedArtifact(name: string) { return ALLOWED_FILES.has(name); }
export function uploadLimit() { return { total: UPLOAD_LIMIT, image: IMAGE_LIMIT }; }
