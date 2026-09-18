import { NextRequest, NextResponse } from "next/server";
import { languageModelChatJson } from "@/lib/language-model";

type InputShot = { shotId: string; base: string };
type PromptItem = { shotId: string; startFramePrompt: string; endFramePrompt: string; videoPrompt: string; actionPrompt: string };

function fallbackPrompt(item: InputShot): PromptItem {
  const base = item.base.trim();
  return {
    shotId: item.shotId,
    startFramePrompt: `${base}\n首帧：动作开始前的稳定姿态，交代人物位置、空间关系和初始情绪。`,
    endFramePrompt: `${base}\n尾帧：动作完成后的收束姿态，保留人物身份、场景结构和视线方向，为下一镜头衔接。`,
    videoPrompt: `${base}\n保持角色身份、服装和场景连续，动作自然连贯，镜头运动克制。`,
    actionPrompt: "动作从起始姿态自然推进到收束姿态，保持视线和空间关系连续。",
  };
}
export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { shots?: InputShot[]; stylePrompt?: string; languageModel?: string };
    const shots = Array.isArray(body.shots)
      ? body.shots.filter((item) => item && typeof item.shotId === "string" && typeof item.base === "string").slice(0, 100)
      : [];
    if (!shots.length) return NextResponse.json({ error: "缺少待生成提示词的镜头" }, { status: 400 });
    const fallback = { version: "canvas-v1", prompts: shots.map(fallbackPrompt) };
    const result = await languageModelChatJson<{ prompts?: PromptItem[] }>(
      body.languageModel,
      [
        {
          role: "system",
          content: `你是短剧镜头提示词导演。只返回 JSON：{"prompts":[{"shotId":string,"startFramePrompt":string,"endFramePrompt":string,"videoPrompt":string,"actionPrompt":string}]}。必须原样保留每个 shotId；首帧描述动作开始状态，尾帧描述动作结束状态，二者要能被视频模型连续连接；videoPrompt 只描述连续运动；不得引入输入中没有的角色、场景或道具。${body.stylePrompt ? `全局风格：${body.stylePrompt}` : ""}`,
        },
        { role: "user", content: shots.map((item) => `shotId=${item.shotId}\n${item.base}`).join("\n\n") },
      ],
      fallback,
      { operation: "镜界提示词生成", signal: req.signal },
    );
    const allowed = new Map(shots.map((item) => [item.shotId, item]));
    const prompts = (Array.isArray(result.data.prompts) ? result.data.prompts : []).flatMap((item) => {
      if (!item || !allowed.has(item.shotId)) return [];
      const fallbackItem = fallbackPrompt(allowed.get(item.shotId)!);
      return [{
        shotId: item.shotId,
        startFramePrompt: String(item.startFramePrompt || fallbackItem.startFramePrompt).slice(0, 4000),
        endFramePrompt: String(item.endFramePrompt || fallbackItem.endFramePrompt).slice(0, 4000),
        videoPrompt: String(item.videoPrompt || fallbackItem.videoPrompt).slice(0, 4000),
        actionPrompt: String(item.actionPrompt || fallbackItem.actionPrompt).slice(0, 2000),
      } satisfies PromptItem];
    });
    const byId = new Map(prompts.map((item) => [item.shotId, item]));
    return NextResponse.json({ version: "canvas-v1", provider: result.usedModel ? result.model : "fallback", prompts: shots.map((item) => byId.get(item.shotId) || fallbackPrompt(item)) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "镜界提示词生成失败" }, { status: 500 });
  }
}
