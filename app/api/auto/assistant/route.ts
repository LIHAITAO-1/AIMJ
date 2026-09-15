import { NextRequest, NextResponse } from "next/server";
import { deleteAssistantMessages, listAssistantMessages, normalizeAssistantResponse, saveAssistantMessage } from "@/lib/server/auto-assistant";
import type { AssistantAttachment } from "@/lib/auto-assistant";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

function responseText(data: any) {
  if (typeof data.output_text === "string") return data.output_text;
  return data.output?.flatMap((item: any) => item.content || []).map((part: any) => part.text || "").join("") || data.choices?.[0]?.message?.content || "";
}

function extractJson(text: string) {
  // Responses API 可能带代码围栏或补充说明，只截取最外层 JSON。
  const start = text.search(/[\[{]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

// 从尚未闭合的 JSON 中安全提取 answer 字段，供 SSE 增量显示使用。
function extractStreamingAnswer(text: string): string {
  const match = /"answer"\s*:\s*"/.exec(text);
  if (!match) return "";
  let result = "";
  let escaped = false;
  for (let index = match.index + match[0].length; index < text.length; index += 1) {
    const character = text[index];
    if (!escaped) {
      if (character === '"') break;
      if (character === "\\") { escaped = true; continue; }
      result += character;
      continue;
    }
    escaped = false;
    const escapedCharacters: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
    if (character === "u") {
      const code = text.slice(index + 1, index + 5);
      if (!/^[\da-fA-F]{4}$/.test(code)) break;
      result += String.fromCharCode(Number.parseInt(code, 16));
      index += 4;
    } else result += escapedCharacters[character] ?? character;
  }
  return result;
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function sseEvent(type: string, data: unknown) {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

function streamHeaders() {
  return { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" };
}

export async function GET(req: NextRequest) {
  try {
    const workspaceKey = req.nextUrl.searchParams.get("workspaceKey") || "";
    const projectId = req.nextUrl.searchParams.get("projectId") || "";
    if (!projectId) return NextResponse.json({ error: "缺少项目 ID" }, { status: 400 });
    return NextResponse.json({ ok: true, messages: await listAssistantMessages(getPool(), workspaceKey, projectId) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "读取对话失败" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { workspaceKey?: string; projectId?: string; message?: string; attachments?: AssistantAttachment[]; project?: Record<string, unknown> };
    const workspaceKey = body.workspaceKey || "";
    const projectId = body.projectId || "";
    const message = String(body.message || "").trim();
    if (!workspaceKey || !projectId || !message) return NextResponse.json({ error: "缺少对话参数" }, { status: 400 });
    const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 4) : [];
    await saveAssistantMessage(getPool(), workspaceKey, projectId, { role: "user", content: message, attachments });
    const history = (await listAssistantMessages(getPool(), workspaceKey, projectId)).slice(-20);
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(sseEvent("error", { message: "AI 助手需要配置 OPENAI_API_KEY（支持视觉输入的模型）" }))); controller.close(); } });
      return new Response(stream, { status: 200, headers: streamHeaders() });
    }
    const system = `你是 AIMJ Auto 剧本工作台助手。你只能返回 JSON：{"answer": string, "commands": [{"id": string, "name": one of the allowed commands, "risk": "none"|"confirm", "args": object, "summary": string}]}。先回答用户问题，再在确有必要时提出命令。只有命令实际执行成功后才能说“已完成”；待确认命令只能说“等待确认”。普通字段编辑 risk=none；删除、整段重写、分析覆盖、任何图片/视频生成、批量操作、下载和取消任务 risk=confirm。命令必须引用当前项目中真实存在的资源 id（创建命令除外），update_character/update_scene/update_prop 的 args 必须包含 id 或准确 name 以及要修改的字段，update_shot 必须包含真实 shot id。允许命令：set_title,set_script,update_character,update_scene,update_prop,update_shot,set_config,create_character,create_scene,create_prop,delete_character,delete_scene,delete_prop,delete_project,analyze_script,generate_character_image,generate_character_sheet,generate_scene_image,generate_prop_image,generate_all_character_images,generate_all_character_sheets,generate_all_scene_images,generate_all_prop_images,generate_shot_video,generate_all_videos,regenerate_all_videos,cancel_all_videos,download_image,download_all_videos,switch_tab。不要编造不存在的字段或资源。`;
    // 项目快照用于定位当前问题，近期历史用于保持连续对话，完整历史仍保存在数据库。
    const content: any[] = [{ type: "input_text", text: `当前项目数据：\n${JSON.stringify(body.project || {}).slice(0, 180000)}\n\n最近对话：\n${history.map((item) => `${item.role}: ${item.content}`).join("\n")}\n\n用户：${message}` }];
    for (const attachment of attachments) content.push({ type: "input_image", image_url: attachment.url, detail: "auto" });
    const upstream = await fetch(`${(process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "")}/responses`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ model: process.env.OPENAI_MODEL?.trim() || "gpt-5.6-luna", input: [{ role: "system", content: system }, { role: "user", content }], text: { format: { type: "json_object" } }, reasoning: { effort: process.env.OPENAI_REASONING_EFFORT?.trim() || "high", summary: "auto" }, stream: true }), signal: req.signal });
    if (!upstream.ok) { const detail = (await upstream.text()).replace(/\s+/g, " ").trim().slice(0, 500); throw new Error(`OpenAI HTTP ${upstream.status}${detail ? `：${detail}` : ""}`); }
    if (!upstream.body) throw new Error("OpenAI 未返回流式响应");
    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder(); const reader = upstream.body!.getReader(); const decoder = new TextDecoder();
        const fallbackPhases = ["正在读取当前剧本", "正在定位相关场次或资产", "正在检查角色、场景和分镜关系", "正在生成回答或操作建议", "正在准备执行结果"];
        let phaseIndex = 0; let fallbackTimer: ReturnType<typeof setInterval> | undefined; let buffer = ""; let output = ""; let thinking = ""; let streamedAnswer = ""; let hasModelSummary = false; let closed = false;
        const send = (type: string, data: unknown) => { if (!closed) controller.enqueue(encoder.encode(sseEvent(type, data))); };
        const close = () => { if (!closed) { closed = true; controller.close(); } };
        const appendThinking = (text: string, separator = "\n") => { if (text) thinking = `${thinking}${thinking ? separator : ""}${text}`; };
        const emitAnswerDelta = (answer: string) => {
          if (!answer.startsWith(streamedAnswer)) return;
          const delta = answer.slice(streamedAnswer.length);
          if (!delta) return;
          streamedAnswer = answer;
          send("answer_delta", { text: delta });
        };
        try {
          send("thinking_start", { text: "AI 正在分析当前剧本" });
          const sendFallbackPhase = () => { const phase = fallbackPhases[phaseIndex++]; if (phase && !hasModelSummary) { appendThinking(phase); send("thinking_delta", { text: phase, append: "line" }); } };
          sendFallbackPhase();
          fallbackTimer = setInterval(() => { if (phaseIndex < fallbackPhases.length) sendFallbackPhase(); }, 900);
          while (true) {
            const result = await reader.read(); if (result.done) break; buffer += decoder.decode(result.value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() || "";
            for (const frame of frames) {
              const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith("data:")); if (!dataLine) continue;
              const raw = dataLine.slice(5).trim(); if (!raw || raw === "[DONE]") continue; let event: any; try { event = JSON.parse(raw); } catch { continue; }
              const type = String(event.type || ""); const delta = typeof event.delta === "string" ? event.delta : "";
              if (type.includes("reasoning_summary_text.delta") || type.includes("reasoning_summary.delta")) { if (delta) { if (!hasModelSummary) { thinking = ""; send("thinking_start", { text: "AI 正在整理思考摘要" }); } hasModelSummary = true; appendThinking(delta, ""); send("thinking_delta", { text: delta, append: "text" }); } }
              else if (type === "response.output_text.delta") {
                output += delta;
                emitAnswerDelta(extractStreamingAnswer(output));
              }
              else if (type === "response.completed" && event.response) output = responseText(event.response) || output;
            }
          }
          if (buffer.trim()) { const dataLine = buffer.split(/\r?\n/).find((line) => line.startsWith("data:")); if (dataLine) { try { const event = JSON.parse(dataLine.slice(5).trim()); if (event.type === "response.completed" && event.response) output = responseText(event.response) || output; } catch { /* 忽略流末尾不完整帧。 */ } } }
          if (!output) throw new Error("OpenAI 未返回有效回答");
          if (fallbackTimer) clearInterval(fallbackTimer);
          const summary = thinking || "已完成当前剧本与相关资源的分析。";
          send("thinking_done", { text: summary });
          const parsed = normalizeAssistantResponse(JSON.parse(extractJson(output)));
          if (parsed.answer.startsWith(streamedAnswer)) {
            emitAnswerDelta(parsed.answer);
          } else if (!streamedAnswer) {
            // 兼容某些网关仅在 completed 事件返回完整结果：仍保持打字式输出体验。
            for (const character of Array.from(parsed.answer)) {
              streamedAnswer += character;
              send("answer_delta", { text: character });
              await wait(12);
            }
          } else {
            streamedAnswer = parsed.answer;
            send("answer_reset", { answer: parsed.answer });
          }
          const assistant = await saveAssistantMessage(getPool(), workspaceKey, projectId, { role: "assistant", content: parsed.answer, thinkingSummary: summary, attachments: [], commands: parsed.commands });
          send("answer", { answer: parsed.answer, message: assistant }); send("commands", { commands: parsed.commands }); close();
        } catch (error) { if (fallbackTimer) clearInterval(fallbackTimer); send("error", { message: error instanceof Error ? error.message : "AI 助手请求失败" }); close(); }
        finally { reader.releaseLock(); }
      },
      cancel() { upstream.body?.cancel().catch(() => undefined); },
    });
    return new Response(stream, { status: 200, headers: streamHeaders() });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "AI 助手请求失败" }, { status: 500 }); }
}

export async function DELETE(req: NextRequest) {
  try {
    const workspaceKey = req.nextUrl.searchParams.get("workspaceKey") || ""; const projectId = req.nextUrl.searchParams.get("projectId") || "";
    if (!projectId) return NextResponse.json({ error: "缺少项目 ID" }, { status: 400 });
    await deleteAssistantMessages(getPool(), workspaceKey, projectId); return NextResponse.json({ ok: true });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "删除对话失败" }, { status: 500 }); }
}
