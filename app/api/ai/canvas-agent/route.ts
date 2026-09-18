import { NextRequest, NextResponse } from "next/server";
import { languageModelChatJson } from "@/lib/language-model";
import { getPool } from "@/lib/server/members";
import { getSessionUserId } from "@/lib/server/session";
import { listCanvasAssistantMessages, saveCanvasAssistantMessage } from "@/lib/server/canvas-assistant";

export const dynamic = "force-dynamic";

type AgentAction = { type: "add_text" | "update_node" | "generate_frame" | "generate_video"; nodeId?: string; frameType?: "startFrame" | "endFrame"; text?: string; summary?: string };

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get("projectId") || "";
    const episodeId = req.nextUrl.searchParams.get("episodeId") || "";
    if (!projectId || !episodeId) return NextResponse.json({ messages: [] });
    const messages = await listCanvasAssistantMessages(getPool(), getSessionUserId() || "anonymous", projectId, episodeId);
    return NextResponse.json({ messages });
  } catch {
    return NextResponse.json({ messages: [] });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { message?: string; history?: Array<{ role: string; content: string }>; context?: unknown; languageModel?: string; projectId?: string; episodeId?: string; scopeKey?: string };
    const message = String(body.message || "").trim();
    if (!message) return NextResponse.json({ error: "请输入想修改或生成的内容" }, { status: 400 });
    const fallback = { answer: "我已读取当前镜头上下文。请告诉我需要修改的提示词、节点或素材。", actions: [] as AgentAction[] };
    const memberId = getSessionUserId() || "anonymous";
    let persistedHistory = body.history || [];
    if (body.projectId && body.episodeId) {
      try {
        const stored = await listCanvasAssistantMessages(getPool(), memberId, body.projectId, body.episodeId);
        persistedHistory = stored.slice(-20).map((item) => ({ role: item.role, content: item.content }));
        await saveCanvasAssistantMessage(getPool(), memberId, body.projectId, body.episodeId, { role: "user", content: message, scopeKey: body.scopeKey });
      } catch { /* 远程数据库不可用时继续使用本地历史记录 */ }
    }
    const result = await languageModelChatJson<{ answer?: string; actions?: AgentAction[] }>(
      body.languageModel,
      [
        {
          role: "system",
          content: "你是‘镜界工作台’的镜头导演助手。只返回 JSON：{answer:string,actions:[{type:'add_text'|'update_node'|'generate_frame'|'generate_video',nodeId?:string,frameType?:'startFrame'|'endFrame',text?:string,summary?:string}]}。只能引用当前上下文中真实存在的 nodeId；修改提示词时使用 update_node；生成图片或视频必须返回对应动作，由前端请求用户确认后执行。回答要明确指出修改的是哪个镜头或节点，不要声称尚未执行的操作已经完成。",
        },
        {
          role: "user",
          content: `当前画布上下文：${JSON.stringify(body.context || {}).slice(0, 100000)}\n最近对话：${JSON.stringify(persistedHistory).slice(0, 30000)}\n用户请求：${message}`,
        },
      ],
      fallback,
      { operation: "镜界 Agent", signal: req.signal },
    );
    const validNodeIds = new Set(Array.isArray((body.context as { nodes?: Array<{ id?: string }> } | undefined)?.nodes) ? (body.context as { nodes: Array<{ id?: string }> }).nodes.map((node) => node.id).filter(Boolean) : []);
    const actions = (Array.isArray(result.data.actions) ? result.data.actions : []).filter((action) => !action.nodeId || validNodeIds.has(action.nodeId)).slice(0, 8);
    const answer = String(result.data.answer || fallback.answer).slice(0, 10000);
    if (body.projectId && body.episodeId) {
      try { await saveCanvasAssistantMessage(getPool(), memberId, body.projectId, body.episodeId, { role: "assistant", content: answer, scopeKey: body.scopeKey }); } catch { /* 历史记录保存失败时不阻塞助手响应 */ }
    }
    return NextResponse.json({ answer, actions, provider: result.usedModel ? result.model : "fallback" });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "镜界 Agent 请求失败" }, { status: 500 });
  }
}
