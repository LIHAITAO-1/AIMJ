import { NextRequest, NextResponse } from "next/server";
import {
  coerceJimengVideoResolution,
  extractVolcBizError,
  JimengVideoMode,
  JimengVideoResolution,
  submitJimengVideo,
} from "@/lib/jimeng";
import { getVideoPricingSummary, parseJimengAllowedDurations } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";

interface ReqBody {
  mode: JimengVideoMode;
  prompt: string;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
  duration?: number;
  resolution?: JimengVideoResolution;
  videoAspectRatio?: string;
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

    const resolution = coerceJimengVideoResolution(body.resolution);
    const pricing = getVideoPricingSummary({
      provider: "jimeng",
      duration: body.duration,
      jimengAllowedDurations: parseJimengAllowedDurations(process.env.JIMENG_VIDEO_DURATION_ALLOWED),
    });
    chargedPoints = pricing.points;

    await reserveModelPoints({
      member,
      points: pricing.points,
      title: "即梦视频生成",
      note: `即梦视频计费 ${pricing.billedSeconds}s x ${pricing.ratePerSecond} 积分/秒`,
    });
    charged = true;

    const result = await submitJimengVideo({
      mode: body.mode,
      prompt: body.prompt.trim(),
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      cameraScript: body.cameraScript?.trim(),
      duration: body.duration,
      resolution,
      videoAspectRatio: body.videoAspectRatio?.trim(),
    });

    if (result.error) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "即梦视频生成退款",
        note: "即梦视频任务提交失败，已退回积分",
      }).catch(() => undefined);
      charged = false;
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }

    const billing = {
      chargedPoints: pricing.points,
      billedSeconds: pricing.billedSeconds,
      ratePerSecond: pricing.ratePerSecond,
    };

    if (result.videoUrl) {
      return NextResponse.json({
        ok: true,
        status: "ready",
        provider: "jimeng",
        videoUrl: result.videoUrl,
        billing,
        result: result.raw,
      });
    }

    if (!result.taskId) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "即梦视频生成退款",
        note: "即梦视频任务未成功提交，已退回积分",
      }).catch(() => undefined);
      charged = false;

      const hint = extractVolcBizError(result.raw);
      return NextResponse.json(
        {
          ok: false,
          error: hint || "已提交任务但未解析到 task_id，请检查即梦视频接口返回",
          result: result.raw,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      status: "processing",
      provider: "jimeng",
      taskId: result.taskId,
      mode: body.mode,
      resolution,
      billing,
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
        title: "即梦视频生成退款",
        note: "即梦视频生成失败，已退回积分",
      }).catch(() => undefined);
    }

    const message = error instanceof Error ? error.message : "调用即梦视频接口失败";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
