import { NextRequest, NextResponse } from "next/server";
import { deepseekChatJson } from "@/lib/deepseek";
import { extractCharactersAndScenes } from "@/lib/aiExtract";

type CharacterOut = {
  name: string;
  ageGroup:
    | "婴儿"
    | "幼儿"
    | "儿童"
    | "青少年"
    | "青年"
    | "成年"
    | "中年"
    | "年长者"
    | "老年";
  gender: "男" | "女" | "其他";
  description: string;
  backstory: string;
};

type SceneOut = {
  name: string;
  description: string;
};

type ExtractResp = {
  characters: CharacterOut[];
  scenes: SceneOut[];
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { script?: string };
    const script = (body.script || "").trim();
    if (!script) {
      return NextResponse.json({ error: "剧本为空" }, { status: 400 });
    }

    const fallbackBase = extractCharactersAndScenes(script);
    const fallback: ExtractResp = {
      characters: fallbackBase.characters.map((c) => ({
        name: c.name,
        ageGroup: (c.ageGroup as CharacterOut["ageGroup"]) || "青年",
        gender: (c.gender as CharacterOut["gender"]) || "其他",
        description: c.description || "",
        backstory: c.backstory || "",
      })),
      scenes: fallbackBase.scenes.map((s) => ({
        name: s.name,
        description: s.description,
      })),
    };

    const result = await deepseekChatJson<ExtractResp>(
      [
        {
          role: "system",
          content:
            "你是短剧解析助手。根据剧本提取角色与场景。必须输出JSON对象：{ characters: [{name, ageGroup, gender, description, backstory}], scenes: [{name, description}] }。ageGroup只能是[婴儿,幼儿,儿童,青少年,青年,成年,中年,年长者,老年]之一；gender只能是[男,女,其他]之一。description与backstory必须详细，适合后续文生图与分镜使用：角色description至少包含外貌、服饰、气质、身份特征、常见动作习惯；场景description至少包含空间结构、时间天气、主光源与色温、材质细节、前中后景布局、氛围关键词。每条建议80~220字。不要输出任何额外文本。",
        },
        {
          role: "user",
          content: `请提取以下剧本：\n${script}`,
        },
      ],
      fallback
    );

    const characters = Array.isArray(result.characters) ? result.characters.filter((x) => x?.name) : [];
    const scenes = Array.isArray(result.scenes) ? result.scenes.filter((x) => x?.name) : [];

    return NextResponse.json({
      characters: characters.length ? characters : fallback.characters,
      scenes: scenes.length ? scenes : fallback.scenes,
      provider: characters.length || scenes.length ? "deepseek" : "fallback",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "提取失败" },
      { status: 500 }
    );
  }
}

