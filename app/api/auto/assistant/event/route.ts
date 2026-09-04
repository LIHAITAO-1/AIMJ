import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/server/members";
import { saveAssistantMessage } from "@/lib/server/auto-assistant";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { workspaceKey?: string; projectId?: string; event?: "approved" | "cancelled" | "undone"; summary?: string };
    if (!body.workspaceKey || !body.projectId || !body.event) return NextResponse.json({ error: "缺少操作事件参数" }, { status: 400 });
    const labels = { approved: "已确认执行", cancelled: "已取消操作", undone: "已撤销最近一次修改" };
    const message = await saveAssistantMessage(getPool(), body.workspaceKey, body.projectId, {
      role: "system", content: `${labels[body.event]}：${String(body.summary || "助手操作")}`,
      attachments: [],
    });
    return NextResponse.json({ ok: true, message });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "记录助手操作失败" }, { status: 500 });
  }
}
