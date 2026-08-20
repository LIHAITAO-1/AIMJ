import { NextRequest, NextResponse } from "next/server";
import { isZealmanConfigured, submitZealmanImageWorkflow, type ZealmanImageWorkflowMode } from "@/lib/minimax-h3-zealman";

export const dynamic = "force-dynamic";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1000) : "图片工作流提交失败";
}

export async function POST(request: NextRequest) {
  if (!isZealmanConfigured()) {
    return NextResponse.json({ ok: false, error: "尚未配置图片工作流服务器" }, { status: 503 });
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const mode = body.mode === "character-sheet" || body.mode === "text2image" ? body.mode as ZealmanImageWorkflowMode : null;
  const prompt = String(body.prompt || "").trim();
  const referenceImageUrl = typeof body.referenceImageUrl === "string" ? body.referenceImageUrl.trim() : "";
  if (!mode || !prompt) {
    return NextResponse.json({ ok: false, error: "缺少图片工作流模式或提示词" }, { status: 400 });
  }
  if (prompt.length > 6000) {
    return NextResponse.json({ ok: false, error: "图片提示词过长" }, { status: 413 });
  }
  if (mode === "character-sheet" && !referenceImageUrl) {
    return NextResponse.json({ ok: false, error: "角色四视图需要先上传参考图" }, { status: 400 });
  }
  if (referenceImageUrl.length > 30_000_000) {
    return NextResponse.json({ ok: false, error: "参考图片数据过大" }, { status: 413 });
  }

  try {
    const result = await submitZealmanImageWorkflow({ mode, prompt, referenceImageUrl: referenceImageUrl || undefined });
    if (!result.taskId) throw new Error(result.error || "图片工作流未返回任务 ID");
    return NextResponse.json({ ok: true, status: "queued", taskId: result.taskId, mode });
  } catch (error) {
    console.error("Auto image workflow submit failed:", error);
    return NextResponse.json({ ok: false, error: errorMessage(error) }, { status: 502 });
  }
}
