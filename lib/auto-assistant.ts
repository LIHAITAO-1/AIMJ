export type AssistantRisk = "none" | "confirm";

export type AssistantCommand = {
  id: string;
  name: string;
  risk: AssistantRisk;
  args: Record<string, unknown>;
  summary: string;
};

export type AssistantAttachment = {
  url: string;
  mimeType: string;
  name?: string;
};

export type AssistantMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  // 仅保存可向用户展示的阶段进度或模型摘要，不保存隐藏推理过程。
  thinkingSummary?: string;
  attachments: AssistantAttachment[];
  commands?: AssistantCommand[];
  createdAt: string;
};

export type AssistantResponse = {
  answer: string;
  commands: AssistantCommand[];
};

export const ASSISTANT_COMMANDS = [
  "set_title", "set_script", "update_character", "update_scene", "update_prop",
  "update_shot", "set_config", "create_character", "create_scene", "create_prop",
  "delete_character", "delete_scene", "delete_prop", "delete_project",
  "analyze_script", "generate_character_image", "generate_character_sheet",
  "generate_scene_image", "generate_prop_image", "generate_all_character_images",
  "generate_all_character_sheets", "generate_all_scene_images", "generate_all_prop_images",
  "generate_shot_video", "generate_all_videos", "regenerate_all_videos",
  "cancel_all_videos", "download_image", "download_all_videos", "switch_tab",
] as const;

export type AssistantCommandName = (typeof ASSISTANT_COMMANDS)[number];

export function isAssistantCommandName(value: unknown): value is AssistantCommandName {
  // 只允许注册过的命令进入前端执行层，避免模型返回任意函数或字段。
  return typeof value === "string" && (ASSISTANT_COMMANDS as readonly string[]).includes(value);
}

export function assistantContext(project: Record<string, unknown>) {
  // 上下文保留项目核心内容和配置，媒体任务等大字段由具体命令按需处理。
  return JSON.stringify({
    title: project.title,
    script: String(project.script || "").slice(0, 120000),
    characters: project.characters,
    scenes: project.scenes,
    props: project.props,
    shots: project.shots,
    config: {
      model: project.model, languageModel: project.languageModel, ratio: project.ratio,
      autoDownload: project.autoDownload, inheritPreviousShot: project.inheritPreviousShot,
      audioProcessingEnabled: project.audioProcessingEnabled, visualMode: project.visualMode,
      h3Quality: project.h3Quality, autoDLQuality: project.autoDLQuality,
      scriptFontSize: project.scriptFontSize,
    },
  });
}
