import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJson } from "@/lib/deepseek";
import { CHARACTER_FULL_BODY_PROMPT, SCENE_IMAGE_PROMPT } from "@/lib/promptTemplates";
import { callJimengText2Image } from "@/lib/jimeng-image";

type Req = {
  kind: "character" | "scene" | "shot";
  name: string;
  description: string;
  stylePrompt?: string;
  ageGroup?: string;
  gender?: string;
  backstory?: string;
  cameraNote?: string;
  shotType?: string;
  sceneName?: string;
  characterNames?: string[];
};

type PromptResp = { prompt: string };

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Req;
    const kind = body.kind;
    const name = (body.name || "").trim();
    const description = (body.description || "").trim();
    if (!name && !description) {
      return NextResponse.json({ error: "缺少描述信息" }, { status: 400 });
    }

    const stylePrefix = body.stylePrompt?.trim() ? `style constraint: ${body.stylePrompt?.trim()}; ` : "";
    const basePrompt =
      kind === "character"
        ? `${stylePrefix}${CHARACTER_FULL_BODY_PROMPT}. character name: ${name}; age: ${body.ageGroup || "未知"}; gender: ${
            body.gender || "未知"
          }; appearance: ${description}; backstory: ${body.backstory || ""}`
        : kind === "scene"
          ? `${stylePrefix}${SCENE_IMAGE_PROMPT}. scene name: ${name}; scene description: ${description}`
          : `${stylePrefix}${SCENE_IMAGE_PROMPT}. shot type: ${body.shotType || "关键帧"}; scene name: ${
              body.sceneName || name
            }; related characters: ${(body.characterNames || []).join(", ")}; camera: ${
              body.cameraNote || "cinematic fixed shot"
            }; detailed shot description: ${description}`;

    const optimized = await deepseekChatJson<PromptResp>(
      [
        {
          role: "system",
          content:
            "你是文生图提示词优化助手。请把用户输入整理为简洁、可直接用于图像生成的英文prompt。只返回JSON：{ prompt: string }。",
        },
        { role: "user", content: basePrompt },
      ],
      { prompt: basePrompt }
    );

    const prompt = (optimized.prompt || basePrompt).trim().slice(0, 1200);
    const width = 1280;
    const height = 720;
    const result = await callJimengText2Image({
      prompt,
      width,
      height,
      seed: Date.now(),
    });
    if (!result.imageUrl) {
      const rawText = JSON.stringify(result.raw || {});
      const snippet = rawText.slice(0, 600);
      throw new Error(
        `即梦返回成功但未解析到图片地址。请检查：JIMENG_REQ_KEY_TEXT2IMG 是否正确、Action/Version 是否可用于文生图、账号是否已开通即梦文生图权限。raw=${snippet}`
      );
    }

    return NextResponse.json({
      imageUrl: result.imageUrl,
      prompt,
      provider: "deepseek+jimeng",
      raw: result.raw,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "生成失败";
    return NextResponse.json(
      {
        error: message,
        need:
          message.includes("JIMENG_REQ_KEY_TEXT2IMG") || message.includes("Missing environment variable")
            ? ["VOLC_ACCESS_KEY_ID", "VOLC_SECRET_ACCESS_KEY", "JIMENG_REQ_KEY_TEXT2IMG", "JIMENG_ACTION_SUBMIT", "JIMENG_VERSION_SUBMIT", "JIMENG_ACTION_GET_RESULT", "JIMENG_VERSION_GET_RESULT"]
            : undefined,
      },
      { status: 500 }
    );
  }
}

