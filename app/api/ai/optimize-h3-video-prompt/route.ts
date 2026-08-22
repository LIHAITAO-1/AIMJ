import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJsonDetailed } from "@/lib/deepseek";
import {
  fallbackH3Prompt,
  formatH3Prompt,
  H3_VIDEO_PROMPT_SYSTEM,
  normalizeH3Prompt,
  type H3PromptReference,
  type H3OptimizedPrompt,
} from "@/lib/h3-video-prompt";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    prompt?: string;
    durationSec?: number;
    hasFirstFrame?: boolean;
    references?: unknown;
  };
  const prompt = body.prompt?.trim() || "";
  if (!prompt) return NextResponse.json({ ok: false, error: "缺少视频提示词" }, { status: 400 });
  if (prompt.length > 24_000) return NextResponse.json({ ok: false, error: "视频提示词过长" }, { status: 413 });

  const references: H3PromptReference[] = Array.isArray(body.references)
    ? body.references.slice(0, 9).flatMap((item): H3PromptReference[] => {
        if (!item || typeof item !== "object") return [];
        const source = item as Record<string, unknown>;
        const label = String(source.label || "参考内容").trim();
        const kind = source.kind === "scene" || source.kind === "character" || source.kind === "prop" || source.kind === "frame" ? source.kind : "other";
        const description = String(source.description || "").trim().slice(0, 3000);
        return [{ label, kind, description }];
      })
    : [];
  const fallback = fallbackH3Prompt({
    prompt,
    references,
    durationSec: Number(body.durationSec) || 5,
    hasFirstFrame: body.hasFirstFrame === true,
  });

  const referenceText = references.length
    ? references.map((item, index) => `<Picture ${index + 1}> ${item.kind} reference, label: ${item.label}; visible information supplied by the application: ${item.description || "not supplied"}`).join("\n")
    : "No reference images are supplied.";
  const userMessage = `Rewrite the following H3 full-reference video request. Do not invent visual details that are absent from the supplied reference descriptions. Preserve all user dialogue exactly inside <d> tags and use the required English language name.\n\nWorkflow context: ${body.hasFirstFrame === true ? "a previous-shot end frame is the strict first frame" : "no previous-shot end frame"}; target duration: ${Number(body.durationSec) || 5} seconds.\n\nReference descriptions:\n${referenceText}\n\nUser video request:\n${prompt}`;

  try {
    const result = await deepseekChatJsonDetailed<H3OptimizedPrompt>(
      [
        { role: "system", content: H3_VIDEO_PROMPT_SYSTEM },
        { role: "user", content: userMessage },
      ],
      fallback,
    );
    const optimized = normalizeH3Prompt(result.data, fallback);
    return NextResponse.json({ ok: true, optimized, prompt: formatH3Prompt(optimized), provider: result.usedModel ? "deepseek" : "fallback" });
  } catch (error) {
    // 优化服务暂时不可用时返回可用的六段式兜底结果，不阻断视频任务提交。
    return NextResponse.json({ ok: true, optimized: fallback, prompt: formatH3Prompt(fallback), provider: "fallback", warning: error instanceof Error ? error.message : "提示词优化失败" });
  }
}
