import { NextResponse } from "next/server";
import { releaseZealmanMemory } from "@/lib/minimax-h3-zealman";

// H3 视频批次结束后由前端显式调用，避免每个视频完成后重复卸载并重新加载模型。
export async function POST() {
  try {
    await releaseZealmanMemory();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "H3 模型显存释放失败",
      },
      { status: 502 },
    );
  }
}
