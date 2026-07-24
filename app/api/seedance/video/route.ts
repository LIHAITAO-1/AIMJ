import { NextRequest, NextResponse } from "next/server";
import {
  coerceSeedanceUiResolution,
  submitSeedanceVideo,
  type SeedanceReferenceImage,
  type SeedanceUiResolution,
  type SeedanceVideoMode,
  type SeedanceVideoModelKey,
} from "@/lib/seedance-video";
import { getVideoPricingSummary } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";

interface ReqBody {
  modelKey?: SeedanceVideoModelKey;
  mode: SeedanceVideoMode;
  prompt: string;
  duration?: number;
  resolution?: SeedanceUiResolution;
  videoAspectRatio?: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  referenceImages?: SeedanceReferenceImage[];
  referenceVideoUrl?: string;
  referenceAudioUrl?: string;
  generateAudio?: boolean;
  cameraScript?: string;
}

function toSeedanceUserError(error: string): string {
  if (!error.includes("InputImageSensitiveContentDetected.PrivacyInformation")) return error;
  return "Seedance 拦截了参考图：系统判定其中可能包含真实人物或可识别的个人隐私信息。即使图片由 AI 生成，过于写实或接近真人照片的人脸也可能触发该审核。请替换为虚构角色设定图，避免使用真人照片、名人肖像或高度写实的证件照式正脸图后重试。";
}

export async function POST(req: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  let charged = false;
  let chargedPoints = 0;

  try {
    const body = (await req.json()) as ReqBody;
    if (!body?.mode) {
      return NextResponse.json({ ok: false, error: "缺少 mode 参数" }, { status: 400 });
    }
    if (!body?.prompt?.trim()) {
      return NextResponse.json({ ok: false, error: "缺少 prompt 参数" }, { status: 400 });
    }

    const modelKey = body.modelKey || "seedance-mini";
    const resolution = coerceSeedanceUiResolution(modelKey, body.resolution);
    const pricing = getVideoPricingSummary({
      provider: "seedance",
      duration: body.duration,
      seedanceModelKey: modelKey,
    });
    chargedPoints = pricing.points;

    await reserveModelPoints({
      member,
      points: pricing.points,
      title: modelKey === "seedance-pro" ? "Seedance 2.0 视频生成" : "Seedance 2 mini 视频生成",
      note: `Seedance 视频计费 ${pricing.billedSeconds}s x ${pricing.ratePerSecond} 积分/秒`,
    });
    charged = true;

    const referenceImages = Array.isArray(body.referenceImages)
      ? body.referenceImages
          .map((item) => ({
            url: (item?.url || "").trim(),
            role: item?.role,
            label: (item?.label || "").trim() || undefined,
          }))
          .filter((item) => !!item.url)
      : undefined;

    const result = await submitSeedanceVideo({
      modelKey,
      mode: body.mode,
      prompt: body.prompt.trim(),
      duration: body.duration,
      resolution,
      videoAspectRatio: body.videoAspectRatio?.trim(),
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      referenceImages,
      referenceVideoUrl: body.referenceVideoUrl?.trim(),
      referenceAudioUrl: body.referenceAudioUrl?.trim(),
      generateAudio: body.generateAudio === true,
      cameraScript: body.cameraScript?.trim(),
    });

    if (result.error) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "Seedance 视频生成退款",
        note: "Seedance 视频任务提交失败，已退回积分",
      }).catch(() => undefined);
      charged = false;
      return NextResponse.json({ ok: false, error: toSeedanceUserError(result.error), result: result.raw }, { status: 400 });
    }

    if (!result.taskId) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "Seedance 视频生成退款",
        note: "Seedance 视频任务未成功提交，已退回积分",
      }).catch(() => undefined);
      charged = false;
      return NextResponse.json(
        { ok: false, error: "Seedance 未返回 task_id", result: result.raw },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      status: "processing",
      provider: "seedance",
      modelKey,
      taskId: result.taskId,
      billing: {
        chargedPoints: pricing.points,
        billedSeconds: pricing.billedSeconds,
        ratePerSecond: pricing.ratePerSecond,
      },
      result: result.raw,
    });
  } catch (error) {
    if (error instanceof InsufficientPointsError) {
      return createInsufficientPointsResponse(error);
    }

    if (charged && chargedPoints > 0) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "Seedance 视频生成退款",
        note: "Seedance 视频生成失败，已退回积分",
      }).catch(() => undefined);
    }

    const message = error instanceof Error ? error.message : "调用 Seedance 视频接口失败";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
