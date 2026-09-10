import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJsonDetailed } from "@/lib/deepseek";
import { SCRIPT_GENERATION_POINTS } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";
import {
  createStructuredDramaFallback,
  normalizeStructuredDrama,
  renderStructuredDrama,
  type StructuredShortDrama,
} from "@/lib/structured-short-drama";

type Req = {
  sourceText?: string;
  title?: string;
  genre?: string;
  targetEpisodeCount?: number;
};

export async function POST(req: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const hasDeepseekConfigured = Boolean(process.env.DEEPSEEK_API_KEY?.trim());
  let charged = false;

  try {
    const body = (await req.json()) as Req;
    const sourceText = (body.sourceText || "").trim();
    if (!sourceText) {
      return NextResponse.json({ error: "输入内容为空" }, { status: 400 });
    }

    const title = (body.title || "").trim();
    const genre = (body.genre || "通用").trim();
    const targetEpisodeCount =
      typeof body.targetEpisodeCount === "number" && Number.isFinite(body.targetEpisodeCount)
        ? Math.max(1, Math.min(20, Math.round(Number(body.targetEpisodeCount))))
        : undefined;

    const fallback = createStructuredDramaFallback(sourceText, title);

    if (hasDeepseekConfigured) {
      await reserveModelPoints({
        member,
        points: SCRIPT_GENERATION_POINTS,
        title: "DeepSeek剧本生成",
        note: `剧本生成扣费 ${SCRIPT_GENERATION_POINTS} 积分`,
      });
      charged = true;
    }

    const result = await deepseekChatJsonDetailed<StructuredShortDrama>(
      [
        {
          role: "system",
          content:
            "你是红果短剧编剧。将输入的小说、故事梗概或章节改编成可拍摄短剧。只返回 JSON，不返回 Markdown、解释或 script 字符串。JSON 结构必须是 { episodes: [{ title, scenes: [{ timeOfDay, interior, location, characters, beats }] }] }；timeOfDay 只能是“日”或“夜”，interior 只能是“内”或“外”，characters 为人物名数组，beats 为 [{ actions: string[], dialogues: [{ character, direction, text, voiceOver }] }]。\n\n改写规则：开场几秒出现冲突、异常、羞辱、危险、秘密或强反差；尽快交代人物关系、当下矛盾和关键问题；每个场景有明确目的；反派主动施压，主角在关键点做选择或反击；每集结尾必须用一个可见动作或一句冲击性台词形成硬钩子。保留人物关系、核心事件和因果，不增加无关世界观。\n\nactions 中每个字符串只能写一个主要、可拍摄的动作或镜头画面，不能写抽象心理、环境闲聊、多个连续动作或导演无法执行的说明。用眼神、距离、手部动作、停顿、表情和物体状态表达情绪。dialogues 台词短、直接、有潜台词；direction 只写可表演的动作、表情、情绪和语气；旁白、内心、画外音写 voiceOver: true。字段不知道时保留空数组或空字符串，不能编造人物、地点或关键事实。",
        },
        {
          role: "user",
          content: `项目标题：${title || "未命名"}\n类型：${genre || "通用"}\n${
            targetEpisodeCount ? `期望集数：${targetEpisodeCount}\n` : ""
          }\n请根据以下输入生成剧本：\n${sourceText}`,
        },
      ],
      fallback,
      { operation: "规整短剧剧本生成" },
    );

    // 格式由代码渲染；模型只提供内容字段，缺失字段使用同位置的本地骨架补齐。
    const normalized = normalizeStructuredDrama(result.data, fallback);
    const finalScript = renderStructuredDrama(normalized.data);
    const usedDeepseek = result.usedModel && normalized.usedGeneratedContent;

    if (charged && !usedDeepseek) {
      await refundModelPoints({
        memberId: member.id,
        points: SCRIPT_GENERATION_POINTS,
        title: "DeepSeek剧本生成退款",
        note: "本次未成功命中DeepSeek，已退回积分",
      });
      charged = false;
    }

    return NextResponse.json({
      script: finalScript,
      structuredScript: normalized.data,
      provider: usedDeepseek ? "deepseek" : "fallback",
      billing: {
        chargedPoints: usedDeepseek ? SCRIPT_GENERATION_POINTS : 0,
      },
    });
  } catch (error) {
    if (error instanceof InsufficientPointsError) {
      return createInsufficientPointsResponse(error);
    }

    if (charged) {
      await refundModelPoints({
        memberId: member.id,
        points: SCRIPT_GENERATION_POINTS,
        title: "DeepSeek剧本生成退款",
        note: "剧本生成失败，已退回积分",
      }).catch(() => undefined);
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "剧本生成失败" },
      { status: 500 },
    );
  }
}
