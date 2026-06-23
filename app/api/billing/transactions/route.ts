import { NextResponse } from "next/server";
import { requireSignedInMember } from "@/lib/server/access";
import { listPointTransactionsForMember } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const transactions = await listPointTransactionsForMember(member.id);
  return NextResponse.json({ transactions });
}
