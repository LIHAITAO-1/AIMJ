export const STEPS = ["剧本", "角色", "场景", "分镜", "制作", "作品"] as const;
export const STEP_KEYS = ["script", "characters", "scenes", "storyboard", "production", "works"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

export const STEP_META: Record<StepKey, { title: string; description: string }> = {
  script: { title: "剧本整理", description: "先确认本集剧本内容，后面的角色、场景和分镜都会围绕这份文本展开。" },
  characters: { title: "角色设定", description: "为本集涉及的角色补齐形象与设定，方便后续关键帧和视频生成保持一致。" },
  scenes: { title: "场景设定", description: "整理本集场景素材，让分镜和镜头生成始终落在统一空间里。" },
  storyboard: { title: "分镜拆解", description: "把剧本拆成具体镜头，并提前确认时长、角色和场景关联。" },
  production: { title: "镜头制作", description: "围绕单个镜头生成关键帧、参考图和视频片段，再组合成完整作品。" },
  works: { title: "作品输出", description: "查看已生成的成片，下载、复核或继续调整制作结果。" },
};

export const AGE_OPTIONS = ["婴儿", "幼儿", "儿童", "青少年", "青年", "成年", "中年", "年长者", "老年"] as const;
export const GENDER_OPTIONS = ["男", "女", "其他"] as const;
export const LENS_OPTIONS = ["特写", "中景", "远景", "超远景", "主观视角", "过肩"] as const;
export const MOVEMENT_OPTIONS = ["静止", "平移", "俯仰", "缩放", "跟踪", "环绕", "摇臂", "手持"] as const;
export const ANGLE_OPTIONS = ["俯视", "仰视", "平视", "侧面", "背面", "鸟瞰", "虫视"] as const;

export type CharacterDraft = {
  id?: string;
  name: string;
  ageGroup: string;
  gender: string;
  description: string;
  backstory: string;
  imageUrl?: string;
};

export type SceneDraft = {
  id?: string;
  name: string;
  description: string;
  imageUrl?: string;
};

export type FrameReferenceItem = {
  label: string;
  url: string;
  source: "scene" | "character";
  characterId?: string;
  characterName?: string;
  sceneName?: string;
};
