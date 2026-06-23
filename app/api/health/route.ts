import { NextResponse } from "next/server";
import { APP_NAME } from "@/lib/brand";
import { isRemoteDatabaseConfigured } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: APP_NAME,
      timestamp: new Date().toISOString(),
      remoteDatabaseConfigured: isRemoteDatabaseConfigured(),
    },
    { status: 200 },
  );
}
