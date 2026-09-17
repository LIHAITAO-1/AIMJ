import type { AutoDLQuality, H3Quality, H3WorkflowProfile, ScriptFontSize } from "@/lib/auto-studio/types";

export const IMAGE_STYLE_PRESETS = [
  { value: "cinematic-realistic", label: "电影写实", prompt: "电影级写实风格，真实人物与真实材质，电影布光，细腻皮肤纹理，统一的视觉连续性" },
  { value: "pixel-art", label: "像素风", prompt: "精致像素艺术风格，清晰像素边缘，复古游戏色彩，统一像素比例" },
  { value: "miyazaki-anime", label: "宫崎骏动漫风", prompt: "温暖手绘动画风格，柔和自然光，细腻背景，富有想象力的日式动画质感" },
  { value: "ink-wash", label: "国风水墨", prompt: "中国水墨画风格，留白构图，墨色层次，东方审美，简洁而有意境" },
  { value: "3d-animation", label: "3D动画", prompt: "高质量3D动画风格，立体建模，柔和材质，清晰轮廓，统一角色比例" },
  { value: "comic-illustration", label: "漫画插画", prompt: "精致漫画插画风格，清晰线稿，丰富色彩，戏剧化构图，统一角色设定" },
] as const;

export const DEFAULT_IMAGE_STYLE = IMAGE_STYLE_PRESETS[0].value;
export const DEFAULT_H3_QUALITY: H3Quality = "high";
export const DEFAULT_H3_WORKFLOW_PROFILE: H3WorkflowProfile = "standard";
export const DEFAULT_AUTO_DL_QUALITY: AutoDLQuality = "768p";
export const DEFAULT_SCRIPT_FONT_SIZE: ScriptFontSize = 14;

export function stylePromptFor(value?: string): string {
  return IMAGE_STYLE_PRESETS.find((item) => item.value === value)?.prompt || IMAGE_STYLE_PRESETS[0].prompt;
}
