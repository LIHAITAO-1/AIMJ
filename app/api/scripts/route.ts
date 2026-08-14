import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/server/members";
import { listScriptProjects, saveScriptProject } from "@/lib/server/scripts";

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
  return NextResponse.json({ error: "公共剧本库不支持删除操作" }, { status: 405 });
}
