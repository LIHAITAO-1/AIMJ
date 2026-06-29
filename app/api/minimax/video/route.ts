import { NextRequest, NextResponse } from "next/server";
import {
  coerceMiniMaxUiResolution,
  submitMiniMaxVideo,
  type MiniMaxVideoMode,
  type MiniMaxUiResolution,
} from "@/lib/minimax-video";
import { getVideoPricingSummary } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";

interface ReqBody {
  mode: MiniMaxVideoMode;
  prompt: string;
  duration?: number;
  resolution?: MiniMaxUiResolution;
  imageUrl?: string;
  startImageUrl?: string;
  endImageUrl?: string;
  cameraScript?: string;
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

    const resolution = coerceMiniMaxUiResolution(body.resolution);
    const pricing = getVideoPricingSummary({
      provider: "minimax",
      duration: body.duration,
    });
    chargedPoints = pricing.points;

    await reserveModelPoints({
      member,
      points: pricing.points,
      title: "MiniMax 视频生成",
      note: `MiniMax 视频计费 ${pricing.billedSeconds}s x ${pricing.ratePerSecond} 积分/秒`,
    });
    charged = true;

    const result = await submitMiniMaxVideo({
      mode: body.mode,
      prompt: body.prompt.trim(),
      duration: body.duration,
      resolution,
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      cameraScript: body.cameraScript?.trim(),
    });

    if (result.error) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "MiniMax 视频生成退款",
        note: "MiniMax 视频任务提交失败，已退回积分",
      }).catch(() => undefined);
      charged = false;
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }

    if (!result.taskId) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "MiniMax 视频生成退款",
        note: "MiniMax 视频任务未成功提交，已退回积分",
      }).catch(() => undefined);
      charged = false;
      return NextResponse.json(
        { ok: false, error: "MiniMax 未返回 task_id", result: result.raw },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      status: "processing",
      taskId: result.taskId,
      provider: "minimax",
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
        title: "MiniMax 视频生成退款",
        note: "MiniMax 视频生成失败，已退回积分",
      }).catch(() => undefined);
    }

    const message = error instanceof Error ? error.message : "调用 MiniMax 视频接口失败";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
