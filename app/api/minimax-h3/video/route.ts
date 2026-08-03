import { NextRequest, NextResponse } from "next/server";
import {
  submitMiniMaxH3Video,
  type MiniMaxH3VideoMode,
} from "@/lib/minimax-h3";
import { getVideoPricingSummary } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";

interface ReqBody {
  mode: MiniMaxH3VideoMode;
  prompt: string;
  duration?: number;
  resolution?: string;
  videoAspectRatio?: string;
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
    if (!body?.mode) return NextResponse.json({ ok: false, error: "缺少 mode 参数" }, { status: 400 });
    if (!body?.prompt?.trim()) return NextResponse.json({ ok: false, error: "缺少 prompt 参数" }, { status: 400 });

    const pricing = getVideoPricingSummary({ provider: "minimax-h3", duration: body.duration });
    chargedPoints = pricing.points;
    await reserveModelPoints({
      member,
      points: pricing.points,
      title: "MiniMax H3 本地视频生成",
      note: `MiniMax H3 计费 ${pricing.billedSeconds}s x ${pricing.ratePerSecond} 积分/秒`,
    });
    charged = true;

    const result = await submitMiniMaxH3Video({
      mode: body.mode,
      prompt: body.prompt.trim(),
      duration: body.duration,
      resolution: body.resolution,
      videoAspectRatio: body.videoAspectRatio?.trim(),
      imageUrl: body.imageUrl?.trim(),
      startImageUrl: body.startImageUrl?.trim(),
      endImageUrl: body.endImageUrl?.trim(),
      cameraScript: body.cameraScript?.trim(),
    });
    if (result.error || !result.taskId) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "MiniMax H3 生成退款",
        note: "H3 任务提交失败，已退回积分",
      }).catch(() => undefined);
      charged = false;
      return NextResponse.json({ ok: false, error: result.error || "H3 未返回任务 ID", result: result.raw }, { status: 502 });
    }

    return NextResponse.json({
      ok: true,
      status: "processing",
      provider: "minimax-h3",
      taskId: result.taskId,
      billing: {
        chargedPoints: pricing.points,
        billedSeconds: pricing.billedSeconds,
        ratePerSecond: pricing.ratePerSecond,
      },
      result: result.raw,
    });
  } catch (error) {
    if (error instanceof InsufficientPointsError) return createInsufficientPointsResponse(error);
    if (charged && chargedPoints > 0) {
      await refundModelPoints({
        memberId: member.id,
        points: chargedPoints,
        title: "MiniMax H3 生成退款",
        note: "H3 生成调用失败，已退回积分",
      }).catch(() => undefined);
    }
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "H3 调用失败" }, { status: 500 });
  }
}
