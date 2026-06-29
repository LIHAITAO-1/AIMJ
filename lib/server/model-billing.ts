import { NextResponse } from "next/server";
import type { MemberProfile } from "@/lib/types";
import { formatPoints } from "@/lib/recharge";
import { InsufficientPointsError, refundMemberPoints, spendMemberPoints } from "@/lib/server/members";

export function createInsufficientPointsResponse(error: InsufficientPointsError) {
  return NextResponse.json(
    {
      error: `积分不足：当前余额 ${formatPoints(error.balance)}，本次需要 ${formatPoints(error.required)} 积分，请先充值。`,
      code: "INSUFFICIENT_POINTS",
      requiredPoints: error.required,
      currentBalance: error.balance,
    },
    { status: 402 },
  );
}

export async function reserveModelPoints(input: {
  member: MemberProfile;
  points: number;
  title: string;
  note?: string;
}) {
  const updatedMember = await spendMemberPoints({
    memberId: input.member.id,
    points: input.points,
    title: input.title,
    note: input.note,
  });
  return {
    chargedPoints: input.points,
    balanceAfter: updatedMember.pointsBalance,
    member: updatedMember,
  };
}

export async function refundModelPoints(input: {
  memberId: string;
  points: number;
  title: string;
  note?: string;
}) {
  return refundMemberPoints({
    memberId: input.memberId,
    points: input.points,
    title: input.title,
    note: input.note,
  });
}
