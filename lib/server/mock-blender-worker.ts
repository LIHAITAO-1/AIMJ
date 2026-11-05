import { randomUUID } from "crypto";
import { readFile } from "fs/promises";
import path from "path";

// 仅用于不消耗 GPU 的界面与 API 联调；结果始终来自预置示例文件。
const FIXTURE_DIR = path.join(process.cwd(), "deploy", "blender_worker", "fixtures");
const ALLOWED = new Set(["whiteblock-video.mp4", "model.glb", "model.obj", "model.stl", "scene.blend"]);
const tasks = new Map<string, { createdAt: number }>();

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

function responseBuffer(data: Buffer) {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  return buffer;
}

function taskState(id: string) {
  const task = tasks.get(id);
  if (!task) return null;
  const elapsed = Date.now() - task.createdAt;
  const duration = Math.max(0, Number(process.env.BLENDER_MOCK_DURATION_MS) || 6500);
  if (elapsed >= duration) return { status: "ready", progress: 100, mode: "mock" };
  if (elapsed < 500) return { status: "queued", progress: 0, mode: "mock" };
  return { status: "processing", progress: Math.max(5, Math.min(95, Math.floor((elapsed / duration) * 95))), mode: "mock" };
}

function rangeResponse(data: Buffer, value: string, headers: Headers) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  const invalid = () => new Response(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
  if (!match || (!match[1] && !match[2]) || data.length === 0) return invalid();

  let start: number;
  let end: number;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return invalid();
    start = Math.max(0, data.length - suffixLength);
    end = data.length - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : data.length - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return invalid();
    end = Math.min(end, data.length - 1);
  }
  if (start < 0 || start >= data.length || start > end) return invalid();

  const body = data.subarray(start, end + 1);
  headers.set("Content-Range", `bytes ${start}-${end}/${data.length}`);
  headers.set("Content-Length", String(body.length));
  return new Response(responseBuffer(body), { status: 206, headers });
}

export async function mockWorkerFetch(route: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(route, "http://blender-worker.mock");
  const parts = url.pathname.split("/").filter(Boolean);

  if (init.method === "POST" && url.pathname === "/jobs") {
    const form = init.body instanceof FormData ? init.body : null;
    const images = form?.getAll("images").filter((value) => value instanceof Blob && value.size > 0) || [];
    const duration = Number(form?.get("duration") || 8);
    const quality = String(form?.get("quality") || "standard");
    if (!form || !String(form.get("prompt") || "").trim() || images.length < 1 || images.length > 8) return json({ ok: false, detail: "Mock worker requires a prompt and 1-8 images" }, 400);
    if (![6, 8, 10, 12].includes(duration) || !["draft", "standard"].includes(quality)) return json({ ok: false, detail: "Invalid duration or quality" }, 400);
    const taskId = randomUUID().replace(/-/g, "");
    tasks.set(taskId, { createdAt: Date.now() });
    return json({ ok: true, taskId, status: "queued", mode: "mock" });
  }

  if (parts.length === 2 && parts[0] === "jobs" && init.method !== "POST") {
    const task = taskState(parts[1]);
    return task ? json({ ok: true, taskId: parts[1], ...task, files: task.status === "ready" ? Array.from(ALLOWED) : [] }) : json({ ok: false, detail: "Job not found" }, 404);
  }

  if (parts.length === 4 && parts[0] === "jobs" && parts[2] === "files") {
    const filename = parts[3];
    const task = taskState(parts[1]);
    if (!task || task.status !== "ready" || !ALLOWED.has(filename)) return json({ ok: false, detail: "File not ready" }, 404);
    const data = await readFile(path.join(FIXTURE_DIR, filename));
    const types: Record<string, string> = { "whiteblock-video.mp4": "video/mp4", "model.glb": "model/gltf-binary", "model.obj": "text/plain; charset=utf-8", "model.stl": "model/stl", "scene.blend": "application/octet-stream" };
    const headers = new Headers({ "Content-Type": types[filename], "Content-Length": String(data.length), "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
    const range = new Headers(init.headers).get("range");
    if (range) return rangeResponse(data, range, headers);
    return new Response(responseBuffer(data), { headers });
  }

  return json({ ok: false, detail: "Mock worker route not found" }, 404);
}
