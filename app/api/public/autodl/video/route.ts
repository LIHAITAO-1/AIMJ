import { NextRequest, NextResponse } from "next/server";
import { submitAutoDLVideo } from "@/lib/autodl-comfyui";
import type { AutoDLVideoResolution } from "@/lib/autodl-comfyui-types";

type RequestBody = {
  prompt?: string;
  duration?: number;
  resolution?: string;
  referenceImageUrls?: unknown;
  referenceAudioUrls?: unknown;
};

function urls(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
}

function resolution(value: unknown): AutoDLVideoResolution | undefined {
  const allowed: AutoDLVideoResolution[] = [
    "480p竖",
    "768p竖",
    "1080p竖",
    "480p横",
    "768p横",
    "1080p横",
  ];
  return typeof value === "string" && allowed.includes(value as AutoDLVideoResolution)
    ? value as AutoDLVideoResolution
    : undefined;
}

// 通过服务端代理提交 AutoDL 任务，避免把 Token 暴露给前端。
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as RequestBody;
    const result = await submitAutoDLVideo({
      prompt: body.prompt || "",
      duration: body.duration,
      resolution: resolution(body.resolution),
      referenceImageUrls: urls(body.referenceImageUrls),
      referenceAudioUrls: urls(body.referenceAudioUrls),
    });
    if (!result.taskId) {
      return NextResponse.json({ ok: false, error: result.error || "AutoDL 视频任务提交失败", result: result.raw }, { status: 502 });
    }
    return NextResponse.json({ ok: true, status: "processing", taskId: result.taskId, result: result.raw });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "AutoDL 视频任务提交失败" },
      { status: 502 },
    );
  }
}
