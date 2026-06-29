import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJsonDetailed } from "@/lib/deepseek";
import { splitScriptToEpisodes } from "@/lib/episodeSplit";
import { SCRIPT_GENERATION_POINTS } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";

type Req = {
  sourceText?: string;
  title?: string;
  genre?: string;
  targetEpisodeCount?: number;
};

type Resp = {
  script: string;
};

function fallbackScriptFromSource(sourceText: string, title?: string): string {
  const episodes = splitScriptToEpisodes(sourceText);
  const chunks = episodes.length ? episodes : [{ title: "第1集", content: sourceText }];

  return chunks
    .map((episode, episodeIndex) => {
      const paragraphs = episode.content
        .replace(/\r\n/g, "\n")
        .split(/\n+/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 8);
      const storyLines = paragraphs.length ? paragraphs : [episode.content.trim().slice(0, 500)];
      const scenes = storyLines
        .map((line, idx) => {
          const sceneNo = idx + 1;
          return [
            `【场景${sceneNo}】`,
            "（根据原文片段改编，时间与地点待细化）",
            `旁白：${line.slice(0, 180)}`,
            "角色A：这件事不能再拖了。",
            "角色B：我知道，但真相还没有浮出水面。",
          ].join("\n");
        })
        .join("\n\n");

      const episodeTitle = episode.title || `第${episodeIndex + 1}集`;
      return `${episodeTitle}${title ? `（${title}）` : ""}\n\n${scenes}`;
    })
    .join("\n\n");
}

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

    const fallback: Resp = {
      script: fallbackScriptFromSource(sourceText, title),
    };

    if (hasDeepseekConfigured) {
      await reserveModelPoints({
        member,
        points: SCRIPT_GENERATION_POINTS,
        title: "DeepSeek剧本生成",
        note: `剧本生成扣费 ${SCRIPT_GENERATION_POINTS} 积分`,
      });
      charged = true;
    }

    const result = await deepseekChatJsonDetailed<Resp>(
      [
        {
          role: "system",
          content:
            "你是专业短剧编剧。请把用户输入的小说、故事梗概或章节内容改编为可制作的短剧剧本。必须只返回JSON对象：{ script: string }。剧本需包含明确分集标题（如第1集）、场景标题（如【场景一】）、旁白、角色对白、动作和情绪提示。保留原故事核心冲突和人物关系，不要加入与原文无关的支线。语言简洁，适合后续自动分集和分镜。",
        },
        {
          role: "user",
          content: `项目标题：${title || "未命名"}\n类型：${genre || "通用"}\n${
            targetEpisodeCount ? `期望集数：${targetEpisodeCount}\n` : ""
          }\n请根据以下输入生成剧本：\n${sourceText}`,
        },
      ],
      fallback,
    );

    const script = (result.data.script || "").trim();
    const finalScript = script || fallback.script;
    const usedDeepseek = result.usedModel && finalScript !== fallback.script;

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
