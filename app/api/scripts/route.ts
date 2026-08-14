import { NextRequest, NextResponse } from "next/server";
import { requireSignedInMember } from "@/lib/server/access";
import { getPool } from "@/lib/server/members";
import { deleteScriptProject, listScriptProjects, saveScriptProject } from "@/lib/server/scripts";

export const dynamic = "force-dynamic";

export async function GET() {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  try { return NextResponse.json({ projects: await listScriptProjects(getPool(), member.id) }); }
  catch (error) { console.error("List script projects failed:", error); return NextResponse.json({ error: "加载剧本失败，请检查数据库配置" }, { status: 500 }); }
}

export async function PUT(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const body = await request.json().catch(() => ({}));
  if (!body || typeof body !== "object" || !Array.isArray(body.files) || !Array.isArray(body.episodes)) return NextResponse.json({ error: "剧本数据格式不正确" }, { status: 400 });
  try { const project = await saveScriptProject(getPool(), member.id, { id: typeof body.id === "string" ? body.id : undefined, title: String(body.title || "未命名剧本"), files: body.files, episodes: body.episodes }); return NextResponse.json({ project }); }
  catch (error) { console.error("Save script project failed:", error); return NextResponse.json({ error: "保存剧本失败，请稍后重试" }, { status: 500 }); }
}

export async function DELETE(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  const projectId = request.nextUrl.searchParams.get("id") || "";
  if (!projectId) return NextResponse.json({ error: "缺少剧本 ID" }, { status: 400 });
  try { await deleteScriptProject(getPool(), member.id, projectId); return NextResponse.json({ ok: true }); }
  catch (error) { if (error instanceof Error && error.message === "SCRIPT_PROJECT_NOT_FOUND") return NextResponse.json({ error: "剧本不存在" }, { status: 404 }); console.error("Delete script project failed:", error); return NextResponse.json({ error: "删除剧本失败" }, { status: 500 }); }
}
