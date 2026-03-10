import { NextRequest, NextResponse } from "next/server";
import { splitScriptToEpisodes } from "@/lib/episodeSplit";
import { deepseekChatJson } from "@/lib/deepseek";

type EpisodeOut = { title: string; content: string };
type SplitResp = { episodes: EpisodeOut[] };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { script?: string };
    const script = (body.script || "").trim();
    if (!script) {
      return NextResponse.json({ error: "剧本为空" }, { status: 400 });
    }

    const fallback: SplitResp = {
      episodes: splitScriptToEpisodes(script).map((x) => ({
        title: x.title,
        content: x.content,
      })),
    };

    const result = await deepseekChatJson<SplitResp>(
      [
        {
          role: "system",
          content:
            "你是短剧分集助手。请仅依据剧本中现有的集数/章节标记进行切分（如第1集、第1章、EP01等），不要按时长或节奏重切。必须返回JSON对象：{ episodes: [{ title, content }] }。content必须是原文连续片段，严禁改写、扩写、删减。",
        },
        {
          role: "user",
          content: `请拆分以下剧本：\n${script}`,
        },
      ],
      fallback
    );

    const episodes = Array.isArray(result.episodes) ? result.episodes.filter((x) => x?.content?.trim()) : [];
    return NextResponse.json({
      episodes: episodes.length ? episodes : fallback.episodes,
      provider: episodes.length ? "deepseek" : "fallback",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "分集失败" },
      { status: 500 }
    );
  }
}

