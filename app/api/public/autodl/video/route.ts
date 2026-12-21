import { NextRequest, NextResponse } from "next/server";
import { submitAutoDLVideo, type AutoDLVideoMode } from "@/lib/autodl-comfyui";
import type { AutoDLVideoResolution } from "@/lib/autodl-comfyui-types";

type RequestBody = {
  mode?: unknown;
  prompt?: string;
  duration?: number;
  resolution?: string;
  referenceImageUrls?: unknown;
  referenceAudioUrls?: unknown;
};

function mode(value: unknown): AutoDLVideoMode | undefined {
  const allowed: AutoDLVideoMode[] = [
    "text2video",
    "image2video-first",
    "image2video-first-last",
    "reference2video",
    "storyboard2video",
  ];
  return typeof value === "string" && allowed.includes(value as AutoDLVideoMode)
    ? value as AutoDLVideoMode
    : undefined;
}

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
    "480p(1:1)",
    "768p(1:1)",
  ];
  return typeof value === "string" && allowed.includes(value as AutoDLVideoResolution)
    ? value as AutoDLVideoResolution
    : undefined;
}

// 通过服务端代理提交 AutoDL 任务，避免把 Token 暴露给前端。
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as RequestBody;
    const referenceImageUrls = urls(body.referenceImageUrls);
    const referenceAudioUrls = urls(body.referenceAudioUrls);
    const requestMode = mode(body.mode)
      || (referenceAudioUrls.length
        ? "reference2video"
        : referenceImageUrls.length === 2
          ? "image2video-first-last"
          : referenceImageUrls.length
            ? "image2video-first"
            : "text2video");
    const result = await submitAutoDLVideo({
      mode: requestMode,
      prompt: body.prompt || "",
      duration: body.duration,
      resolution: resolution(body.resolution),
      referenceImageUrls,
      referenceAudioUrls,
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
