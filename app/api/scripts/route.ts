import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/server/members";
import { deleteScriptProject, listScriptProjects, saveScriptProject } from "@/lib/server/scripts";

export const dynamic = "force-dynamic";

export async function GET() {
  try { return NextResponse.json({ projects: await listScriptProjects(getPool(), null) }); }
  catch (error) { console.error("List script projects failed:", error); return NextResponse.json({ error: "加载剧本失败，请检查数据库配置" }, { status: 500 }); }
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (!body || typeof body !== "object" || !Array.isArray(body.files) || !Array.isArray(body.episodes)) return NextResponse.json({ error: "剧本数据格式不正确" }, { status: 400 });
  try { const project = await saveScriptProject(getPool(), null, { title: String(body.title || "公共剧本库"), files: body.files, episodes: body.episodes }); return NextResponse.json({ project }); }
  catch (error) { console.error("Save script project failed:", error); return NextResponse.json({ error: "保存剧本失败，请稍后重试" }, { status: 500 }); }
}

export async function DELETE(request: NextRequest) {
  const projectId = request.nextUrl.searchParams.get("id") || "";
  if (!projectId) return NextResponse.json({ error: "缺少剧本 ID" }, { status: 400 });
  try {
    // 公共剧本库删除会影响所有访客，前端会先要求用户确认。
    await deleteScriptProject(getPool(), null, projectId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "SCRIPT_PROJECT_NOT_FOUND") return NextResponse.json({ error: "剧本不存在" }, { status: 404 });
    console.error("Delete public script project failed:", error);
    return NextResponse.json({ error: "删除剧本失败" }, { status: 500 });
  }
}
