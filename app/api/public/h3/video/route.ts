import { NextRequest, NextResponse } from "next/server";
import { submitMiniMaxH3Video, type MiniMaxH3VideoMode, type MiniMaxH3WorkflowProfile } from "@/lib/minimax-h3";

type RequestBody = {
  mode?: MiniMaxH3VideoMode;
  workflowProfile?: MiniMaxH3WorkflowProfile;
  prompt?: string;
  duration?: number;
  resolution?: string;
  videoAspectRatio?: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  referenceImageUrls?: unknown;
  referenceVideoUrls?: unknown;
  referenceAudioUrls?: unknown;
  cameraScript?: string;
};

const MODES = new Set<MiniMaxH3VideoMode>([
  "text2video",
  "image2video-first",
  "image2video-first-last",
  "image2video-camera",
  "reference2video",
]);

function referenceMediaUrls(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) return [];
  const urls = value
    .filter((url): url is string => typeof url === "string" && Boolean(url.trim()))
    .map((url) => url.trim());
  for (const url of urls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error(`${label} URL 格式无效`);
    }
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || host === "localhost" || host.endsWith(".localhost") || /^127\.|^10\.|^192\.168\.|^169\.254\./.test(host)) {
      throw new Error(`${label}必须是公开的 HTTPS URL`);
    }
  }
  return urls;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as RequestBody;
    const mode = body.mode;
    const workflowProfile = body.workflowProfile === "director" ? "director" : "standard";
    const prompt = body.prompt?.trim() || "";
    if (!mode || !MODES.has(mode)) {
      return NextResponse.json({ ok: false, error: "请选择有效的视频生成模式" }, { status: 400 });
    }
    if (!prompt) return NextResponse.json({ ok: false, error: "请输入视频描述" }, { status: 400 });
    if (prompt.length > 12000) return NextResponse.json({ ok: false, error: "视频描述不能超过 12000 个字符" }, { status: 400 });
    if (mode === "image2video-first-last" && (!body.startImageUrl?.trim() || !body.endImageUrl?.trim())) {
      return NextResponse.json({ ok: false, error: "首尾帧模式需要首帧和尾帧图片" }, { status: 400 });
    }
    if ((mode === "image2video-first" || mode === "image2video-camera") && !body.imageUrl?.trim()) {
      return NextResponse.json({ ok: false, error: "图生视频模式需要参考图片" }, { status: 400 });
    }
    const referenceImageUrls = Array.isArray(body.referenceImageUrls)
      ? body.referenceImageUrls.filter((url): url is string => typeof url === "string" && Boolean(url.trim())).map((url) => url.trim())
      : [];
    const referenceVideoUrls = referenceMediaUrls(body.referenceVideoUrls, "参考视频");
    const referenceAudioUrls = referenceMediaUrls(body.referenceAudioUrls, "参考音频");
    if (mode === "reference2video" && referenceImageUrls.length + (body.startImageUrl?.trim() ? 1 : 0) > 9) {
      return NextResponse.json({ ok: false, error: "多媒体参考模式最多支持 9 张参考图（含首帧）" }, { status: 400 });
    }
    if (mode !== "reference2video" && (referenceVideoUrls.length || referenceAudioUrls.length)) {
      return NextResponse.json({ ok: false, error: "参考音频和视频仅能用于多媒体参考模式" }, { status: 400 });
    }
    if (referenceVideoUrls.length > 3 || referenceAudioUrls.length > 3) {
      return NextResponse.json({ ok: false, error: "最多可添加 3 段参考视频和 3 段独立参考音频" }, { status: 400 });
    }
    if (mode === "reference2video" && !referenceImageUrls.length && !body.startImageUrl?.trim() && !referenceVideoUrls.length && !referenceAudioUrls.length) {
      return NextResponse.json({ ok: false, error: "多媒体参考模式至少需要一张图片、一段视频或一段音频" }, { status: 400 });
    }

    const result = await submitMiniMaxH3Video({
      mode,
      workflowProfile,
      prompt,
      duration: body.duration,
      resolution: body.resolution,
      videoAspectRatio: body.videoAspectRatio?.trim(),
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      referenceImageUrls,
      referenceVideoUrls,
      referenceAudioUrls,
      cameraScript: body.cameraScript?.trim(),
    });
    if (result.error || !result.taskId) {
      return NextResponse.json({ ok: false, error: result.error || "H3 未返回任务 ID", result: result.raw }, { status: 502 });
    }
    return NextResponse.json({ ok: true, status: "processing", taskId: result.taskId, result: result.raw });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "H3 视频生成失败" },
      { status: 502 },
    );
  }
}
