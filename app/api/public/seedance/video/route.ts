import { NextRequest, NextResponse } from "next/server";
import {
  coerceSeedanceUiResolution,
  submitSeedanceVideo,
  type SeedanceReferenceImage,
  type SeedanceUiResolution,
  type SeedanceVideoMode,
  type SeedanceVideoModelKey,
} from "@/lib/seedance-video";

type ReqBody = {
  modelKey?: SeedanceVideoModelKey;
  mode?: SeedanceVideoMode;
  prompt?: string;
  duration?: number;
  resolution?: SeedanceUiResolution;
  videoAspectRatio?: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  referenceImages?: SeedanceReferenceImage[];
  generateAudio?: boolean;
  cameraScript?: string;
};

const MODES = new Set<SeedanceVideoMode>([
  "text2video",
  "image2video-first",
  "image2video-first-last",
  "image2video-camera",
]);

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ReqBody;
    const modelKey = body.modelKey || "seedance-mini";
    const mode = body.mode || "text2video";
    const prompt = body.prompt?.trim() || "";
    if (!MODES.has(mode)) return NextResponse.json({ ok: false, error: "无效的 Seedance 模式" }, { status: 400 });
    if (!prompt) return NextResponse.json({ ok: false, error: "缺少 prompt 参数" }, { status: 400 });

    const result = await submitSeedanceVideo({
      modelKey,
      mode,
      prompt,
      duration: body.duration,
      resolution: coerceSeedanceUiResolution(modelKey, body.resolution),
      videoAspectRatio: body.videoAspectRatio,
      imageUrl: body.imageUrl,
      startImageUrl: body.startImageUrl,
      endImageUrl: body.endImageUrl,
      referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : undefined,
      generateAudio: body.generateAudio === true,
      cameraScript: body.cameraScript,
    });
    if (result.error || !result.taskId) {
      return NextResponse.json({ ok: false, error: result.error || "Seedance 未返回 task_id", result: result.raw }, { status: 502 });
    }
    return NextResponse.json({ ok: true, status: "processing", taskId: result.taskId, result: result.raw });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Seedance 生成失败" }, { status: 502 });
  }
}
