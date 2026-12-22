import { NextRequest, NextResponse } from "next/server";
import { deleteAutoProject, listAutoProjects, saveAutoProject } from "@/lib/server/auto-projects";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

function errorResponse(error: unknown, fallback: string) {
  const code = error instanceof Error ? error.message : "";
  if (code === "AUTO_BATCH_CONFLICT") return NextResponse.json({ ok: false, error: "项目正在后台生成或已有新结果，请刷新后再编辑。" }, { status: 409 });
  const status = code === "INVALID_WORKSPACE_KEY" || code === "INVALID_AUTO_PROJECT" || code === "INVALID_AUTO_PROJECT_ID" ? 400
    : code === "AUTO_PROJECT_ACCESS_DENIED" ? 403
      : code === "AUTO_PROJECT_TOO_LARGE" ? 413 : 500;
  const message = code === "AUTO_PROJECT_TOO_LARGE" ? "剧本项目数据过大，请减少图片或分镜数量后重试。" : fallback;
  return NextResponse.json({ ok: false, error: message }, { status });
}

export async function GET(request: NextRequest) {
  const workspaceKey = request.nextUrl.searchParams.get("workspaceKey") || "";
  try {
    return NextResponse.json({ ok: true, projects: await listAutoProjects(getPool(), workspaceKey) });
  } catch (error) {
    console.error("Load Auto projects failed:", error);
    return errorResponse(error, "加载 Auto 剧本失败，请检查数据库配置。");
  }
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (!body || typeof body !== "object" || typeof body.workspaceKey !== "string" || !body.project) {
    return NextResponse.json({ ok: false, error: "Auto 项目数据格式不正确。" }, { status: 400 });
  }
  try {
    const project = await saveAutoProject(getPool(), body.workspaceKey, body.project);
    return NextResponse.json({ ok: true, project });
  } catch (error) {
    console.error("Save Auto project failed:", error);
    return errorResponse(error, "保存 Auto 剧本失败，请稍后重试。");
  }
}

export async function DELETE(request: NextRequest) {
  const workspaceKey = request.nextUrl.searchParams.get("workspaceKey") || "";
  const projectId = request.nextUrl.searchParams.get("projectId") || "";
  if (!projectId) return NextResponse.json({ ok: false, error: "缺少项目 ID。" }, { status: 400 });
  try {
    await deleteAutoProject(getPool(), workspaceKey, projectId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete Auto project failed:", error);
    return errorResponse(error, "删除 Auto 剧本失败，请稍后重试。");
  }
}
