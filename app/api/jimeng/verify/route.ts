import { NextResponse } from "next/server";
import { verifyJimengConnectivity } from "@/lib/jimeng";

export async function POST() {
  try {
    const result = await verifyJimengConnectivity();
    const ok = Object.values(result).every((x) => x.ok);
    return NextResponse.json({ ok, result });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "连通性测试失败",
      },
      { status: 500 }
    );
  }
}
