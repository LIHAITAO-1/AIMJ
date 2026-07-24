import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJson } from "@/lib/deepseek";
import { CHARACTER_FULL_BODY_PROMPT, SCENE_IMAGE_PROMPT } from "@/lib/promptTemplates";
import { submitJimengImage2Image, submitJimengText2Image } from "@/lib/jimeng-image";
import { IMAGE_GENERATION_POINTS } from "@/lib/model-pricing";
import { requireSignedInMember } from "@/lib/server/access";
import { createInsufficientPointsResponse, refundModelPoints, reserveModelPoints } from "@/lib/server/model-billing";
import { InsufficientPointsError } from "@/lib/server/members";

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
  referenceImageUrls?: string[];
  referenceImageItems?: Array<{ url: string; label?: string }>;
  useImageToImage?: boolean;
};

type PromptResp = { prompt: string };

function sanitizeStylePromptForScene(stylePrompt?: string) {
  const raw = (stylePrompt || "").trim();
  if (!raw) return "";
  return raw
    .replace(/(人物全身|全身人物|角色居中|单人|人像|人物|角色)/g, "")
    .replace(/\b(full body|single character|character centered|character|person|people)\b/gi, "")
    .replace(/,+/g, ",")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^,+|,+$/g, "");
}

export async function POST(req: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  let charged = false;

  try {
    const body = (await req.json()) as Req;
    const kind = body.kind;
    const name = (body.name || "").trim();
    const description = (body.description || "").trim();
    if (!name && !description) {
      return NextResponse.json({ error: "缺少描述信息" }, { status: 400 });
    }

    const styleForScene = sanitizeStylePromptForScene(body.stylePrompt);
    const stylePrefixForCharacterOrShot = body.stylePrompt?.trim() ? `style constraint: ${body.stylePrompt.trim()}; ` : "";
    const stylePrefixForScene = styleForScene ? `style constraint: ${styleForScene}; ` : "";
    const isShotImageToImage = kind === "shot" && body.useImageToImage === true;
    const visibleCharacters = (body.characterNames || []).filter(Boolean);
    const basePrompt =
      kind === "character"
        ? `${stylePrefixForCharacterOrShot}${CHARACTER_FULL_BODY_PROMPT}. hard constraints: full-body front-facing portrait, standing pose, aspect ratio 1:1. character name: ${name}; age: ${body.ageGroup || "未知"}; gender: ${
            body.gender || "未知"
          }; appearance: ${description}; backstory: ${body.backstory || ""}`
        : kind === "scene"
          ? `${stylePrefixForScene}${SCENE_IMAGE_PROMPT}. scene name: ${name}; scene description: ${description}; hard constraints: aspect ratio 1:1, absolutely no people, no character, no human silhouette, no portrait, no face, no body part.`
          : isShotImageToImage
            ? `${stylePrefixForCharacterOrShot}cinematic frame composition. shot type: ${body.shotType || "关键帧"}; camera: ${
                body.cameraNote || "cinematic fixed shot"
              }; visible characters: ${visibleCharacters.join(", ") || "none"}; motion intent: ${description}. hard constraints: strictly follow the referenced images for scene and characters, keep identity consistency, no extra unrelated people${
                visibleCharacters.length ? `, and all listed visible characters must appear: ${visibleCharacters.join(", ")}` : ""
              }.`
            : `${stylePrefixForCharacterOrShot}${SCENE_IMAGE_PROMPT}. shot type: ${body.shotType || "关键帧"}; scene name: ${
                body.sceneName || name
              }; related characters: ${(body.characterNames || []).join(", ")}; camera: ${
                body.cameraNote || "cinematic fixed shot"
              }; detailed shot description: ${description}`;

    const prompt = isShotImageToImage
      ? basePrompt.trim().slice(0, 1200)
      : (
          await deepseekChatJson<PromptResp>(
            [
              {
                role: "system",
                content:
                  "你是文生图提示词优化助手。请把用户输入整理为简洁、可直接用于图像生成的英文 prompt。只返回 JSON：{ prompt: string }。",
              },
              { role: "user", content: basePrompt },
            ],
            { prompt: basePrompt },
          )
        ).prompt?.trim().slice(0, 1200) || basePrompt.trim().slice(0, 1200);

    const isSquare = kind === "character" || kind === "scene";
    const width = isSquare ? 1024 : 1280;
    const height = isSquare ? 1024 : 720;
    const refItems = Array.isArray(body.referenceImageItems) ? body.referenceImageItems : [];
    const normalizedRefItems = refItems.filter((item) => {
      const url = (item.url || "").trim();
      return /^https?:\/\//.test(url) || url.startsWith("data:image/");
    });
    const normalizedRefUrls = (Array.isArray(body.referenceImageUrls) ? body.referenceImageUrls : []).filter((item) => {
      const url = (item || "").trim();
      return /^https?:\/\//.test(url) || url.startsWith("data:image/");
    });
    const canUseImageToImage =
      kind === "shot" &&
      body.useImageToImage === true &&
      (normalizedRefItems.length > 0 || normalizedRefUrls.length > 0);
    const i2iGuide =
      canUseImageToImage && normalizedRefItems.length
        ? ` multi-reference image order is fixed: ${normalizedRefItems
            .map((item, index) => `image${index + 1}=${item.label || `@参考${index + 1}`}`)
            .join("; ")}. use ALL reference images: scene/background references define environment; character references define exact identity/appearance. do not drop any character.`
        : "";

    await reserveModelPoints({
      member,
      points: IMAGE_GENERATION_POINTS,
      title: canUseImageToImage ? "图生图生成" : "文生图生成",
      note: `${canUseImageToImage ? "图生图" : "文生图"}扣费 ${IMAGE_GENERATION_POINTS} 积分`,
    });
    charged = true;

    const result = canUseImageToImage
      ? await submitJimengImage2Image({
          prompt: `${prompt}${i2iGuide}`.trim(),
          width,
          height,
          referenceImageUrls: normalizedRefItems.length ? normalizedRefItems.map((item) => item.url) : normalizedRefUrls,
          seed: Date.now(),
        })
      : await submitJimengText2Image({
          prompt,
          width,
          height,
          seed: Date.now(),
        });

    if (result.imageUrl) {
      return NextResponse.json({
        imageUrl: result.imageUrl,
        prompt,
        provider: "deepseek+jimeng",
        billing: { chargedPoints: IMAGE_GENERATION_POINTS },
        raw: result.raw,
      });
    }

    if (result.taskId) {
      return NextResponse.json({
        status: "processing",
        taskId: result.taskId,
        pollKind: canUseImageToImage ? "i2i" : "t2i",
        prompt,
        provider: "deepseek+jimeng",
        billing: { chargedPoints: IMAGE_GENERATION_POINTS },
        raw: result.raw,
      });
    }

    const rawText = JSON.stringify(result.raw || {});
    const snippet = rawText.slice(0, 600);
    throw new Error(
      `即梦已响应但未解析到图片地址或 task_id。请检查：${canUseImageToImage ? "JIMENG_REQ_KEY_IMG2IMG（图生图）" : "JIMENG_REQ_KEY_TEXT2IMG（文生图）"} 是否正确、Action/Version 是否匹配当前能力。raw=${snippet}`,
    );
  } catch (error) {
    if (error instanceof InsufficientPointsError) {
      return createInsufficientPointsResponse(error);
    }

    if (charged) {
      await refundModelPoints({
        memberId: member.id,
        points: IMAGE_GENERATION_POINTS,
        title: "图像生成退款",
        note: "图像生成未成功提交，已退回积分",
      }).catch(() => undefined);
    }

    const message = error instanceof Error ? error.message : "生成失败";
    return NextResponse.json(
      {
        error: message,
        need:
          message.includes("JIMENG_REQ_KEY_TEXT2IMG") ||
          message.includes("JIMENG_REQ_KEY_IMG2IMG") ||
          message.includes("Missing environment variable")
            ? [
                "VOLC_ACCESS_KEY_ID",
                "VOLC_SECRET_ACCESS_KEY",
                "JIMENG_REQ_KEY_TEXT2IMG",
                "JIMENG_REQ_KEY_IMG2IMG",
                "JIMENG_ACTION_SUBMIT",
                "JIMENG_VERSION_SUBMIT",
                "JIMENG_ACTION_GET_RESULT",
                "JIMENG_VERSION_GET_RESULT",
              ]
            : undefined,
      },
      { status: 500 },
    );
  }
}
