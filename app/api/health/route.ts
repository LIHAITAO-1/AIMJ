import { NextResponse } from "next/server";
import { isRemoteDatabaseConfigured } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: "aimj-manju",
      timestamp: new Date().toISOString(),
      remoteDatabaseConfigured: isRemoteDatabaseConfigured(),
    },
    { status: 200 },
  );
}
