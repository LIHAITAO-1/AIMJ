import env from "@next/env";
import { setTimeout as wait } from "node:timers/promises";

env.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
const token = process.env.AUTO_VIDEO_WORKER_TOKEN?.trim();
if (!token) {
  console.log("未启用后台视频队列：请先配置 AUTO_VIDEO_WORKER_TOKEN");
  process.exit(0);
}
const endpoint = new URL("/api/auto/video/queue", process.env.AUTO_VIDEO_WORKER_URL || "http://127.0.0.1:3000");
for (;;) {
  try {
    const result = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-auto-video-worker": token },
      body: JSON.stringify({ action: "tick" }),
      signal: AbortSignal.timeout(600000),
      redirect: "error",
    });
    if (!result.ok) throw new Error(`HTTP ${result.status}`);
    await wait((await result.json()).active ? 3500 : 5000);
  } catch (error) {
    console.error("视频队列轮询失败", error.message);
    await wait(8000);
  }
}
