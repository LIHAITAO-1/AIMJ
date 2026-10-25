import { NextRequest, NextResponse } from "next/server";
import { safeWorkerJson, workerFetch } from "@/lib/server/blender-worker";
import { requireSignedInMember } from "@/lib/server/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: NextRequest, context: { params: { taskId: string } }) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const taskId = context.params.taskId;
  if (!/^[a-f0-9]{32}$/.test(taskId)) return NextResponse.json({ ok: false, error: "无效的白模任务 ID" }, { status: 400 });
  try {
    const response = await workerFetch(`/jobs/${taskId}`);
    const data = await safeWorkerJson(response);
    if (!response.ok || data.ok !== true) return NextResponse.json({ ok: false, error: String(data.detail || data.error || "白模状态查询失败") }, { status: response.status || 502 });
    const files = data.status === "ready" ? ["whiteblock-video.mp4", "model.glb", "model.obj", "model.stl", "scene.blend"].map(name => ({ name, url: `/api/auto/whiteblock/file?taskId=${taskId}&name=${encodeURIComponent(name)}${name.endsWith(".mp4") ? "&inline=1" : ""}` })) : [];
    return NextResponse.json({ ok: true, status: data.status, progress: data.progress, error: data.error, files });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "白模状态查询失败" }, { status: 502 });
  }
}
