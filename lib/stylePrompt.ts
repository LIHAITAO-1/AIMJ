const PROMPTS_BY_CATEGORY: Record<string, string[]> = {
  "3D动画": [
    "3D动画、方块世界、体素风，人物居中正面，全身，同风格背景，画幅9:16，无文字无水印",
    "3D动画，仙侠古风角色，全身站姿，电影级光影，同风格背景，9:16",
    "3D动画，工具工坊场景，角色全身，材质清晰，9:16",
    "3D动画，Q版角色手办，柔和灯光，9:16",
    "3D动画，黏土质感角色，干净背景，9:16",
    "3D动画，现代展厅角色，空间透视，9:16",
    "3D动画，少年冒险角色，明快配色，9:16",
    "3D动画，低模风角色与浮空台，9:16",
  ],
  "动漫风格": Array(8).fill("动漫风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
  "可爱Q版": Array(8).fill("Q版可爱风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
  "插画艺术": Array(8).fill("插画艺术风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
  "都市言情": Array(8).fill("都市言情风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
  "写实风格": Array(8).fill("写实风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
};

export function getStylePromptByPresetId(presetId?: string, explicitPrompt?: string): string {
  if (explicitPrompt?.trim()) return explicitPrompt.trim();
  if (!presetId) return "";
  const [category, indexToken] = presetId.split("-");
  const idx = Number(indexToken) - 1;
  const list = PROMPTS_BY_CATEGORY[category] || [];
  if (Number.isNaN(idx) || idx < 0 || idx >= list.length) return "";
  return list[idx] || "";
}
