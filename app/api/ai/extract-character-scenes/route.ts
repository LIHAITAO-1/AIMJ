import { NextRequest, NextResponse } from "next/server";
import { extractCharactersAndScenes } from "@/lib/aiExtract";
import { extractScriptSceneAssetNames, parseAutoScript } from "@/lib/auto-storyboard";
import { languageModelChatJson } from "@/lib/language-model";
import { normalizeLanguageModel } from "@/lib/language-model-types";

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

type PropOut = {
  name: string;
  description: string;
};

type ExtractResp = {
  characters: CharacterOut[];
  scenes: SceneOut[];
  props: PropOut[];
};

function normalizedSceneKey(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function sceneNamesReferToSameAsset(assetName: string, scriptName: string) {
  const assetKey = normalizedSceneKey(assetName);
  const scriptKey = normalizedSceneKey(scriptName);
  if (!assetKey || !scriptKey) return false;
  if (assetKey === scriptKey) return true;
  return (assetKey.length >= 3 && assetKey.includes(scriptKey))
    || (scriptKey.length >= 3 && scriptKey.includes(assetKey));
}

function mergeScenesWithScriptAssets(
  script: string,
  detectedScenes: SceneOut[],
  fallbackScenes: SceneOut[],
): SceneOut[] {
  const scriptSceneNames = extractScriptSceneAssetNames(script);
  if (!scriptSceneNames.length) return detectedScenes.length ? detectedScenes : fallbackScenes;

  const candidates = detectedScenes.length ? detectedScenes : fallbackScenes;
  const usedIndexes = new Set<number>();
  const canonicalScenes = scriptSceneNames.map((name) => {
    const matchIndex = candidates.findIndex((scene, index) =>
      !usedIndexes.has(index) && sceneNamesReferToSameAsset(scene.name, name));
    const match = matchIndex >= 0 ? candidates[matchIndex] : undefined;
    if (matchIndex >= 0) usedIndexes.add(matchIndex);
    return {
      // 场次标题名称不可由模型替换，避免后续分镜按名称找不到地点资产。
      name,
      description: match?.description || `剧本场次地点“${name}”的稳定环境资产，请补充空间结构、材质和光线。`,
    };
  });
  return [...canonicalScenes, ...candidates.filter((_, index) => !usedIndexes.has(index))];
}

function extractStructuredEntities(script: string): ExtractResp | null {
  const parsed = parseAutoScript(script);
  if (parsed.formatMode !== "strict" || parsed.issues.length || !parsed.scenes.length) return null;

  const characterNames = Array.from(new Set(parsed.scenes.flatMap((scene) => scene.characterNames)));
  const sceneNames = extractScriptSceneAssetNames(script);
  if (!characterNames.length || !sceneNames.length) return null;

  const fallbackProps = extractCharactersAndScenes(script).props;
  return {
    // 规整剧本已经把出场人物和地点写成字段，无需再次让模型猜测实体。
    characters: characterNames.map((name) => ({
      name,
      ageGroup: "成年",
      gender: "其他",
      description: `${name}：以剧本中的身份、服装、发型和气质线索建立稳定角色设定；纯色背景，不加入环境元素。`,
      backstory: `依据规整剧本中 ${name} 的出场场次、动作和台词补充人物动机。`,
    })),
    scenes: sceneNames.map((name) => ({
      name,
      description: `${name}：作为稳定地点主资产，建立可复用的空间结构、建筑或室内布局、材质、光线与氛围；不出现人物。`,
    })),
    props: fallbackProps.map((prop) => ({ name: prop.name, description: prop.description })),
  };
}

function normalizeCharacterDescription(text: string) {
  const src = (text || "").trim();
  if (!src) return "角色外观与服装特征待补充，纯色背景。";
  const cleaned = src
    // 尽量去掉“中年女性/青年男性/男孩/女孩”等人口属性词，避免与年龄性别选项重复。
    .replace(/(婴儿|幼儿|儿童|青少年|青年|成年|中年|年长者|老年)\s*(男性|女性|男|女)/g, "")
    .replace(/(男性|女性|男|女)\s*(婴儿|幼儿|儿童|青少年|青年|成年|中年|年长者|老年)/g, "")
    .replace(/(男孩|女孩|少年|少女|青年男子|青年女子|中年男性|中年女性|老年男性|老年女性)/g, "")
    .replace(/\s+/g, " ")
    .replace(/，{2,}/g, "，")
    .replace(/^，|，$/g, "")
    .replace(/适合文生图/g, "")
    .trim();
  return /纯色背景|纯背景|单色背景/.test(cleaned)
    ? cleaned
    : `${cleaned}。背景：纯色背景，无环境元素。`;
}

function normalizeSceneDescription(text: string) {
  const src = (text || "").trim();
  if (!src) return "场景环境信息待补充，不出现人物。";
  const cleaned = src
    .replace(/(人物|角色|行人|路人|人群|男女老少|主角|配角|肖像|半身|全身)/g, "主体元素")
    .replace(/(出现人物|有人物|可见人物|有人)/g, "不出现人物")
    .replace(/适合文生图/g, "");
  return /不出现人物|无人|无人物/.test(cleaned) ? cleaned : `${cleaned}。要求：不出现人物。`;
}

async function enrichStructuredEntities(
  script: string,
  entities: ExtractResp,
  languageModel: unknown,
  signal: AbortSignal,
): Promise<{ data: ExtractResp; usedModel: boolean; model: string }> {
  // 规整剧本中的角色名和地点名由解析器冻结；模型只补充具体描述，不能新增、删除或改名。
  const fallback = {
    characters: entities.characters.map((item) => ({ ...item })),
    scenes: entities.scenes.map((item) => ({ ...item })),
    props: entities.props.map((item) => ({ ...item })),
  } satisfies ExtractResp;
  const lockedCharacters = entities.characters.map((item) => item.name);
  const lockedScenes = entities.scenes.map((item) => item.name);
  const result = await languageModelChatJson<Partial<ExtractResp>>(
    languageModel,
    [
      {
        role: "system",
        content:
          "你是短剧角色与场景设定补全助手。剧本中的角色名和场景名已经由代码锁定，你只能为锁定清单补充具体、可用于文生图的描述，不能新增、删除、合并、改名或调换顺序。必须输出JSON对象：{ characters: [{name, ageGroup, gender, description, backstory}], scenes: [{name, description}] }。角色description只写角色本身的可视化特征：年龄感、脸部特征、发型、服装、体态、气质和时代线索；不要写环境、镜头或空泛模板句。角色backstory根据剧本中的身份、行为和台词写具体经历与动机，不要编造会改变剧情的事实。场景description只写地点主资产：空间结构、建筑或室内布局、材质、光线、天气和时代氛围；严禁出现人物。剧本没有明确说明的地方可以做不改变剧情的合理视觉补足，但不要用“请补充”“依据剧本补充”“建立稳定设定”等模板句。每条description和backstory尽量具体，80~260字。",
      },
      {
        role: "user",
        content: `锁定的角色清单：${JSON.stringify(lockedCharacters)}\n锁定的场景清单：${JSON.stringify(lockedScenes)}\n\n请基于以下规整剧本补全设定：\n${script}`,
      },
    ],
    fallback,
    { operation: "补全角色与场景描述", signal },
  );

  const validAgeGroups = new Set<CharacterOut["ageGroup"]>(["婴儿", "幼儿", "儿童", "青少年", "青年", "成年", "中年", "年长者", "老年"]);
  const validGenders = new Set<CharacterOut["gender"]>(["男", "女", "其他"]);
  const returnedCharacters = Array.isArray(result.data.characters) ? result.data.characters : [];
  const returnedScenes = Array.isArray(result.data.scenes) ? result.data.scenes : [];
  const characterByName = new Map(returnedCharacters.map((item) => [String(item?.name || "").trim(), item]));
  const sceneByName = new Map(returnedScenes.map((item) => [String(item?.name || "").trim(), item]));

  return {
    data: {
      characters: entities.characters.map((item) => {
        const generated = characterByName.get(item.name);
        const ageGroup = typeof generated?.ageGroup === "string" && validAgeGroups.has(generated.ageGroup as CharacterOut["ageGroup"])
          ? generated.ageGroup as CharacterOut["ageGroup"]
          : item.ageGroup;
        const gender = typeof generated?.gender === "string" && validGenders.has(generated.gender as CharacterOut["gender"])
          ? generated.gender as CharacterOut["gender"]
          : item.gender;
        return {
          ...item,
          ageGroup,
          gender,
          description: normalizeCharacterDescription(typeof generated?.description === "string" ? generated.description : item.description),
          backstory: typeof generated?.backstory === "string" && generated.backstory.trim() ? generated.backstory.trim() : item.backstory,
        };
      }),
      scenes: entities.scenes.map((item) => {
        const generated = sceneByName.get(item.name);
        return {
          ...item,
          description: normalizeSceneDescription(typeof generated?.description === "string" ? generated.description : item.description),
        };
      }),
      props: entities.props,
    },
    usedModel: result.usedModel,
    model: result.model,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { script?: string; languageModel?: unknown };
    const script = (body.script || "").trim();
    if (!script) {
      return NextResponse.json({ error: "剧本为空" }, { status: 400 });
    }

    const languageModel = normalizeLanguageModel(body.languageModel);
    const structuredEntities = extractStructuredEntities(script);
    if (structuredEntities) {
      const enriched = await enrichStructuredEntities(script, structuredEntities, languageModel, req.signal);
      return NextResponse.json({
        ...enriched.data,
        provider: enriched.usedModel ? enriched.model : "parser",
        languageModel,
      });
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
      scenes: mergeScenesWithScriptAssets(
        script,
        [],
        fallbackBase.scenes.map((s) => ({ name: s.name, description: s.description })),
      ),
      props: fallbackBase.props.map((prop) => ({
        name: prop.name,
        description: prop.description,
      })),
    };

    const result = await languageModelChatJson<ExtractResp>(
      languageModel,
      [
        {
          role: "system",
          content:
            "你是短剧解析助手。根据剧本提取角色、场景和需要保持连续性的固定道具。必须输出JSON对象：{ characters: [{name, ageGroup, gender, description, backstory}], scenes: [{name, description}], props: [{name, description}] }。ageGroup只能是[婴儿,幼儿,儿童,青少年,青年,成年,中年,年长者,老年]之一；gender只能是[男,女,其他]之一。\n角色description要求：只描述人物本身视觉特征，并结合上下文推断时代背景（如古代/近代/现代/未来），必须覆盖服装样式、发型、头饰（如有）、面部特征、身材体态、年龄感、气质关键词，适合文生图；明确为纯色背景，不写环境。\n角色backstory要求：结合剧情补充身份经历与动机，不要写镜头术语。\n场景description要求：只描述场景本身并结合时代背景，覆盖环境类型、建筑/室内结构、地貌特征（如有）、自然环境、动植物（如有）、光照信息、天气信息（如有）、材质与氛围关键词；严禁出现人物或人物动作描述。\nprops只提取会反复出现、需要固定外观或影响动作连续性的关键物件，不要把普通背景杂物全部列入；每条道具description描述材质、颜色、尺寸、状态、显著细节和连续性要求，适合直接作为图片和视频参考提示词。每条建议80~260字。不要输出任何额外文本。",
        },
        {
          role: "user",
          content: `请提取以下剧本：\n${script}`,
        },
      ],
      fallback,
      { operation: "角色与场景识别", signal: req.signal },
    );

    const characters = Array.isArray(result.data.characters)
      ? result.data.characters
          .filter((x) => x?.name)
          .map((x) => ({ ...x, description: normalizeCharacterDescription(x.description || "") }))
      : [];
    const detectedScenes = Array.isArray(result.data.scenes)
      ? result.data.scenes
          .filter((x) => x?.name)
          .map((x) => ({ ...x, description: normalizeSceneDescription(x.description || "") }))
      : [];
    const scenes = mergeScenesWithScriptAssets(script, detectedScenes, fallback.scenes)
    const props = Array.isArray(result.data.props)
      ? result.data.props
          .filter((x) => x?.name)
          .map((x) => ({
            name: String(x.name).trim(),
            description: String(x.description || `${x.name}，保持材质、颜色、尺寸和状态前后一致。`).trim(),
          }))
      : [];

    return NextResponse.json({
      characters: characters.length ? characters : fallback.characters.map((x) => ({ ...x, description: normalizeCharacterDescription(x.description || "") })),
      scenes: scenes.length ? scenes : fallback.scenes.map((x) => ({ ...x, description: normalizeSceneDescription(x.description || "") })),
      props: props.length ? props : fallback.props,
      provider: result.usedModel ? result.model : "fallback",
      languageModel,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "提取失败" },
      { status: 500 }
    );
  }
}
