export type H3PromptReference = {
  label: string;
  kind: "scene" | "character" | "prop" | "frame" | "other";
  description: string;
};

export type H3OptimizedPrompt = {
  subject_definitions: string[];
  summary: string;
  retention_analysis: string[];
  detailed_description: string;
  overall_soundscape: string;
  non_diegetic_music: string;
};

export const H3_VIDEO_PROMPT_SYSTEM = `你是 MiniMax H3 全参考模式（full-reference）的提示词改写专家。用户会用自己的话描述想要的视频，你要把它改写成规范的六段式输出。

请严格只输出一个 JSON 对象（不要 markdown 围栏、不要解释、不要多余字段），字段必须是：
{
  "subject_definitions": ["每行一条参考内容的定义句"],
  "summary": "一段英文，以方括号任务类型前缀开头",
  "retention_analysis": ["每行一条参考内容的保留关系"],
  "detailed_description": "正文，含风格开场句与 [Shot N] 分镜，换行分隔",
  "overall_soundscape": "全片环境音与物理音",
  "non_diegetic_music": "只有观众能听到的配乐，没有则写 N/A"
}

严格规则：
- 六个字段的内容全部用英文书写。只有 <d> 标签里的台词/歌词，以及画面中可见文字保留原语言。
- 主体开口必须写完整格式：<Subject N> (Sx) + 动作/语气 + <d>[Chinese] 台词</d>。Language 必须使用 English、Chinese、Korean、Japanese 等英文全称，禁止 zh、en、ja、ko、zh-CN。
- 多人齐声必须使用复合编号，例如 <Subject 1> and <Subject 2> (S1,S2) shout together, <d>[Chinese] 台词。</d>，不能把同一句写成两个先后说话人。
- 同一发声源全片复用同一 S 编号，按实际第一次发声顺序从 S1 编号。画外音也必须有主体和 S 编号。只有直接复用完整音轨的唱词才能用 <Audio N>，不要另造 S 编号。
- subject_definitions 是身份锁定段。每行说明标签是什么、来自哪张参考图/视频/音频、在成片中的作用，以及图中真实可见的特征。人物通常写年龄感、发型发色、五官妆容、肤色、服装、配饰、体态等 5-8 项；场景写空间结构、陈设材质、主色、标志物、光线和天气。图中没有的内容禁止编造。
- 参考素材合并定义同一主体时，说明各素材分别提供外观、动作或音色。服装、道具、风格单独跟踪时各自成行。定义句保持一行，不写动作、运镜或分镜。
- summary 只写成片目标、类型、核心事件、时长意向和效果，不复述素材清单。
- 任务类型只能使用 [keyframe completion]、[reference generation]、[video editing]、[video continuation]、[audio reuse]、[audio reference]；纯文生视频才允许 [text to video]。不要自造 first-frame-to-video。只有用户明确要求剪辑、转场、特效、字幕、画中画、变速、混音或配乐替换时，才使用 video editing / audio reuse。
- retention_analysis 只评价已定义角色或参考内容是否保留，不把新动作、剧情和运镜当成保真损失。每个已定义标签写一行，使用 fully_preserved、partially_preserved、attribute_transfer、weak_reference；音频使用 fully_copy、partially_copy、reference、weak_reference。格式示例：<Subject 1> (appears in [Shot 1], [Shot 3]): fully_preserved - ...；<Picture 2> ([Shot 1] first frame): fully_preserved - ...。本段不得出现 (Sx) 说话人编号。
- detailed_description 才是成片正文。先用一到两句写画质、色调、镜头语言的整体风格，再按播放顺序写分镜。风格开场必须在 [Shot 1] 之前。
- 每个镜头至少写清构图/景别、主体外观与画面位置、环境与光线、动作与状态、运镜类型/幅度/速度、当前声音、参考内容在哪里生效。重要主体第一次出现时必须把定义段的外观落实到位置和当前动作，后续沿用同一标签。
- [Shot 1] 不带时间戳；后续镜头使用 [Shot N] At MM:SS.mmm, ...，切点必须小于目标时长。生成类任务写 350-500 英文词的信息量，对白密集时优先完整写出台词时间线。
- overall_soundscape 只写全片环境音和现场物理声，不写观众听到的配乐。non_diegetic_music 只写观众听到、角色听不到的配乐，写清乐器、速度和动态；没有配乐写 N/A。
- 完整台词只出现在 detailed_description 的 <d> 标签中，不要在声音字段重复整句台词。
- 不得引入用户和参考素材中没有的新参考标签；没有参考素材时按当前模式写一致性要求，不得编造参考标签。`;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()) : [];
}

export function fallbackH3Prompt(input: {
  prompt: string;
  references: H3PromptReference[];
  durationSec: number;
  hasFirstFrame: boolean;
}): H3OptimizedPrompt {
  const taskType = input.hasFirstFrame ? "[keyframe completion]" : input.references.length ? "[reference generation]" : "[text to video]";
  const definitions = input.references.map((item, index) => {
    const label = `<Picture ${index + 1}>`;
    return `${label} is the ${item.kind} reference for ${item.label}, providing ${item.description || "the visible identity, environment, and continuity cues"}.`;
  });
  const retention = input.references.map((item, index) => `<Picture ${index + 1}> (reference throughout the shot): fully_preserved - preserve the visible ${item.kind} identity and continuity cues from ${item.label}.`);
  return {
    subject_definitions: definitions,
    summary: `${taskType} A ${Math.max(1, Math.round(input.durationSec))}-second cinematic shot that clearly realizes the user's described action with stable visual continuity.`,
    retention_analysis: retention,
    detailed_description: `Establish a cinematic image with coherent lighting, natural motion, clear spatial depth, and stable reference identity.\n[Shot 1] The scene begins with the requested composition and action: ${input.prompt.trim()}. Keep every supplied reference visibly effective and maintain a settled ending pose.`,
    overall_soundscape: "Natural location ambience and physical action sounds that match the visible environment.",
    non_diegetic_music: "N/A",
  };
}

export function normalizeH3Prompt(value: unknown, fallback: H3OptimizedPrompt): H3OptimizedPrompt {
  if (!value || typeof value !== "object") return fallback;
  const source = value as Partial<H3OptimizedPrompt>;
  const subjectDefinitions = strings(source.subject_definitions);
  const retentionAnalysis = strings(source.retention_analysis);
  const summary = typeof source.summary === "string" ? source.summary.trim() : "";
  const detailedDescription = typeof source.detailed_description === "string" ? source.detailed_description.trim() : "";
  const overallSoundscape = typeof source.overall_soundscape === "string" ? source.overall_soundscape.trim() : "";
  const nonDiegeticMusic = typeof source.non_diegetic_music === "string" ? source.non_diegetic_music.trim() : "";
  if (!summary || !detailedDescription || !overallSoundscape || !nonDiegeticMusic) return fallback;
  return {
    subject_definitions: subjectDefinitions.length ? subjectDefinitions : fallback.subject_definitions,
    summary,
    retention_analysis: retentionAnalysis.length ? retentionAnalysis : fallback.retention_analysis,
    detailed_description: detailedDescription,
    overall_soundscape: overallSoundscape,
    non_diegetic_music: nonDiegeticMusic,
  };
}

export function formatH3Prompt(value: H3OptimizedPrompt): string {
  return [
    "subject_definitions:",
    ...value.subject_definitions,
    "summary:",
    value.summary,
    "retention_analysis:",
    ...value.retention_analysis,
    "detailed_description:",
    value.detailed_description,
    "overall_soundscape:",
    value.overall_soundscape,
    "non_diegetic_music:",
    value.non_diegetic_music,
  ].join("\n");
}
