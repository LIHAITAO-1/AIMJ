import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJson } from "@/lib/deepseek";
import { STORYBOARD_PROMPT_RULES } from "@/lib/promptTemplates";

type Req = {
  script: string;
  sceneNames: string[];
  sceneCatalog?: Array<{ name: string; description?: string }>;
  characterNames: string[];
  stylePrompt?: string;
};

type ShotOut = {
  scriptLine: string;
  cameraNote: string;
  durationSec: number;
  storyDescription?: string;
  sceneName: string;
  characterNames: string[];
  shotType?: string;
  angle?: string;
  movement?: string;
  lens?: string;
  visualDescription?: string;
  actionDescription?: string;
  sfx?: string;
  bgm?: string;
  dialogue?: string;
  imagePrompt?: string;
  videoPrompt?: string;
};

type Resp = { shots: ShotOut[] };

function fallbackShots(script: string, sceneNames: string[], characterNames: string[], stylePrompt?: string): ShotOut[] {
  const lines = script
    .split(/\n+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 20);
  const source = lines.length ? lines : ["镜头1：根据剧本自动生成分镜"];
  return source.map((line, i) => ({
    scriptLine: line.slice(0, 200),
    cameraNote: ["中景固定镜头", "特写推近", "跟拍摇镜"][i % 3],
    durationSec: 5,
    storyDescription: `该镜头围绕“${line.slice(0, 36)}”展开，明确情绪目标与叙事推进点，保证与前后镜头剧情连续。`,
    sceneName: sceneNames[i % Math.max(1, sceneNames.length)] || "",
    characterNames: characterNames.slice(0, 2),
    shotType: ["关键帧", "首帧", "尾帧"][i % 3],
    angle: ["平视", "低角度", "高角度"][i % 3],
    movement: ["静止", "推近", "跟拍"][i % 3],
    lens: ["远景", "中景", "近景"][i % 3],
    visualDescription: `画面围绕“${line.slice(0, 20)}”展开，强调前中后景层次、主体位置、环境光线变化与关键道具，确保镜头语言清晰并可直接用于关键帧生成。`,
    actionDescription: "角色动作与情绪逐步推进，明确起始动作、中段变化和收束状态，与下一个镜头动作方向连续衔接。",
    sfx: "环境氛围音",
    bgm: "低强度情绪音乐",
    dialogue: "",
    imagePrompt: `${stylePrompt ? `${stylePrompt}, ` : ""}cinematic frame, detailed environment, ${line.slice(0, 50)}`,
    videoPrompt: `${stylePrompt ? `${stylePrompt}, ` : ""}cinematic video shot, smooth camera movement, ${line.slice(0, 50)}`,
  }));
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Req;
    const script = (body.script || "").trim();
    if (!script) return NextResponse.json({ error: "剧本为空" }, { status: 400 });

    const sceneNames = Array.isArray(body.sceneNames) ? body.sceneNames : [];
    const sceneCatalog = Array.isArray(body.sceneCatalog) ? body.sceneCatalog : [];
    const characterNames = Array.isArray(body.characterNames) ? body.characterNames : [];
    const stylePrompt = (body.stylePrompt || "").trim();

    const fallback: Resp = {
      shots: fallbackShots(script, sceneNames, characterNames, stylePrompt),
    };

    const result = await deepseekChatJson<Resp>(
      [
        {
          role: "system",
          content: `你是短剧分镜导演助手。请严格按JSON输出：{ shots: [{ scriptLine, cameraNote, durationSec, storyDescription, sceneName, characterNames, shotType, angle, movement, lens, visualDescription, actionDescription, sfx, bgm, dialogue, imagePrompt, videoPrompt }] }。\n${STORYBOARD_PROMPT_RULES}\n每个镜头都要详细：storyDescription建议80~180字（说明该镜头剧情推进与情绪目标）；visualDescription与actionDescription建议120~260字，必须包含构图层次、主体位置、光照信息、关键道具、动作阶段；imagePrompt与videoPrompt要可直接用于文生图/文生视频。保持镜头之间时序连贯与动作连续。durationSec 只能填 5 或 10（即梦视频 3.0 常见档位；更短也按 5 秒计费），默认优先 5 以节省成本，仅当单镜必须更长一镜到底时用 10。sceneName必须严格从可用场景中选择，并根据场景描述匹配最准确场景。characterNames 只填写该镜头画面里“明确出场/可见/正在动作”的角色，禁止把仅在上下文提及但未出场的角色写入。不要输出任何额外文本。${stylePrompt ? `\n全局风格约束：${stylePrompt}` : ""}`,
        },
        {
          role: "user",
          content: `剧本：\n${script}\n\n可用角色：${characterNames.join("、") || "无"}\n可用场景：${
            sceneNames.join("、") || "无"
          }\n场景详情：\n${sceneCatalog.map((s) => `- ${s.name}：${s.description || "无描述"}`).join("\n") || "无"}\n全局风格提示词：${stylePrompt || "无"}`,
        },
      ],
      fallback
    );

    const shots = Array.isArray(result.shots)
      ? result.shots.filter((s) => s?.scriptLine?.trim())
      : [];
    return NextResponse.json({
      shots: shots.length ? shots : fallback.shots,
      provider: shots.length ? "deepseek" : "fallback",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "分镜生成失败" },
      { status: 500 }
    );
  }
}

