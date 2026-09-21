import type { Character, Scene, Shot } from "@/lib/types";
import type { ShotAssetState } from "@/lib/episode-editor/helpers";

export type CanvasMode = "shot" | "scene";
export type CanvasNodeKind = "text" | "image" | "video" | "image-generate" | "video-generate" | "audio-generate" | "output" | "comment" | "reroute";
export type CanvasGenerationCategory = "image" | "video" | "audio";
export type CanvasGenerationMode =
  | "text-to-image"
  | "image-to-image"
  | "multi-image"
  | "style-transfer"
  | "text-to-video"
  | "first-last"
  | "reference-to-video"
  | "video-to-video"
  | "text-to-audio"
  | "video-to-audio";
export type CanvasPortDirection = "input" | "output";
export type CanvasPortType = "text" | "image" | "video" | "audio" | "execution" | "any";
export type CanvasPortChannel = "data" | "execution";
export type CanvasPort = {
  id: string;
  label: string;
  direction: CanvasPortDirection;
  type: CanvasPortType;
  channel: CanvasPortChannel;
  top: number;
  multiple?: boolean;
};
export type CanvasGenerationParameters = {
  aspectRatio: string;
  resolution: string;
  model: string;
  duration: number;
};
export type CanvasNodeStatus = "idle" | "waiting" | "running" | "success" | "failed" | "missing-input" | "stale" | "needs-regeneration";

export type CanvasNode = {
  id: string;
  kind: CanvasNodeKind;
  title: string;
  x: number;
  y: number;
  text?: string;
  url?: string;
  shotId?: string;
  frameType?: "keyframe" | "startFrame" | "endFrame";
  toolMode?: string;
  generationMode?: CanvasGenerationMode;
  generationParameters?: CanvasGenerationParameters;
  status?: CanvasNodeStatus;
  statusMessage?: string;
  taskId?: string;
  progress?: number;
  width?: number;
  height?: number;
  color?: string;
};

export type CanvasEdge = { id: string; source: string; target: string; sourcePort?: string; targetPort?: string; channel?: CanvasPortChannel };
export type CanvasDocument = { version: 1; mode: CanvasMode; scopeId: string; nodes: CanvasNode[]; edges: CanvasEdge[]; updatedAt: string };

const GENERATION_MODES: Record<CanvasGenerationCategory, CanvasGenerationMode[]> = {
  image: ["text-to-image", "image-to-image", "multi-image", "style-transfer"],
  video: ["text-to-video", "first-last", "reference-to-video", "video-to-video"],
  audio: ["text-to-audio", "video-to-audio"],
};

export const CANVAS_GENERATION_MODE_LABELS: Record<CanvasGenerationMode, string> = {
  "text-to-image": "文生图",
  "image-to-image": "单图生图",
  "multi-image": "多图生图",
  "style-transfer": "风格转绘",
  "text-to-video": "文生视频",
  "first-last": "首尾帧生视频",
  "reference-to-video": "多参考生视频",
  "video-to-video": "视频生视频",
  "text-to-audio": "文生音频",
  "video-to-audio": "视频生音频",
};

export function generationModesForCategory(category: CanvasGenerationCategory): CanvasGenerationMode[] {
  return GENERATION_MODES[category];
}

export function generationCategoryForNode(node: CanvasNode): CanvasGenerationCategory | null {
  if (node.kind === "image-generate") return "image";
  if (node.kind === "video-generate") return "video";
  if (node.kind === "audio-generate") return "audio";
  return null;
}

export function defaultCanvasGenerationParameters(mode: CanvasGenerationMode): CanvasGenerationParameters {
  const isVideo = ["text-to-video", "first-last", "reference-to-video", "video-to-video"].includes(mode);
  return {
    aspectRatio: "16:9",
    resolution: "768p",
    model: isVideo ? "h3" : mode === "text-to-audio" || mode === "video-to-audio" ? "tts" : "jimeng",
    duration: 5,
  };
}

function inputPort(id: string, label: string, type: CanvasPortType, top: number, multiple = false, channel: CanvasPortChannel = "data"): CanvasPort {
  return { id, label, type, top, direction: "input", multiple, channel };
}

function outputPort(id: string, label: string, type: CanvasPortType = "any", top = 50, channel: CanvasPortChannel = "data"): CanvasPort {
  return { id, label, type, top, direction: "output", channel };
}

export function canvasNodePorts(node: CanvasNode): CanvasPort[] {
  if (node.kind === "text") return [inputPort("input", "文本输入", "text", 50), outputPort("output", "文本输出", "text")];
  if (node.kind === "image") return [inputPort("input", "图片输入", "image", 50), outputPort("output", "图片输出", "image")];
  if (node.kind === "video") return [inputPort("input", "视频输入", "video", 50), outputPort("output", "视频输出", "video")];
  if (node.kind === "output") return [inputPort("input", "结果输入", "any", 50)];
  if (node.kind === "comment") return [];
  if (node.kind === "reroute") return [inputPort("input", "输入", "any", 50), outputPort("output", "输出", "any")];

  const mode = node.generationMode || (node.toolMode as CanvasGenerationMode | undefined) || (node.frameType ? "text-to-image" : undefined);
  if (node.kind === "image-generate") {
    if (mode === "image-to-image" || mode === "multi-image" || mode === "style-transfer") {
      return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("prompt", "文本", "text", 28), inputPort("reference-image", "参考图片", "image", 58, true), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "图片", "image", 50)];
    }
    return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("prompt", "文本", "text", 50), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "图片", "image")];
  }
  if (node.kind === "video-generate") {
    if (mode === "first-last") {
      return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("start-frame", "首帧", "image", 24), inputPort("end-frame", "尾帧", "image", 48), inputPort("prompt", "文本", "text", 72), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "视频", "video")];
    }
    if (mode === "reference-to-video") {
      return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("reference-image", "参考图片", "image", 24, true), inputPort("reference-video", "参考视频", "video", 48, true), inputPort("prompt", "文本", "text", 72), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "视频", "video")];
    }
    if (mode === "video-to-video") {
      return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("source-video", "输入视频", "video", 30), inputPort("prompt", "文本", "text", 72), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "视频", "video")];
    }
    return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("prompt", "文本", "text", 50), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "视频", "video")];
  }
  if (mode === "video-to-audio") return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("source-video", "输入视频", "video", 30), inputPort("prompt", "文本", "text", 72), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "音频", "audio")];
  return [inputPort("exec-in", "执行", "execution", 8, false, "execution"), inputPort("prompt", "文本", "text", 50), outputPort("exec-out", "完成", "execution", 8, "execution"), outputPort("output", "音频", "audio")];
}

export function canvasNodePort(node: CanvasNode, id: string, direction?: CanvasPortDirection): CanvasPort | undefined {
  const ports = canvasNodePorts(node).filter((port) => !direction || port.direction === direction);
  if (id === "input" || id === "output") return ports[0];
  return ports.find((port) => port.id === id);
}

export function canvasPortTypesCanConnect(source: CanvasPortType, target: CanvasPortType): boolean {
  return source === "any" || target === "any" || source === target;
}

export function validateCanvasConnection(source: CanvasNode, sourcePortId: string, target: CanvasNode, targetPortId: string): string | null {
  if (source.id === target.id) return "不能把节点连接到自身";
  const sourcePort = canvasNodePort(source, sourcePortId, "output");
  const targetPort = canvasNodePort(target, targetPortId, "input");
  if (!sourcePort || !targetPort) return "连接点方向不正确";
  if (sourcePort.channel !== targetPort.channel) return "执行线只能连接执行点，数据线只能连接数据点";
  if (!canvasPortTypesCanConnect(sourcePort.type, targetPort.type)) return `${sourcePort.label}不能连接到${targetPort.label}`;
  return null;
}

export function canvasStorageKey(projectId: string, episodeId: string, mode: CanvasMode, scopeId: string) {
  return `aimj_canvas:${projectId}:${episodeId}:${mode}:${scopeId}`;
}

export function makeCanvasDocument(mode: CanvasMode, scopeId: string, shot: Shot, scene: Scene | undefined, characters: Character[], asset: ShotAssetState, relatedShots: Shot[] = []): CanvasDocument {
  const now = new Date().toISOString();
  const nodes: CanvasNode[] = [
    { id: "source-shot", kind: "text", title: "镜头剧情", x: 40, y: 80, text: shot.scriptLine, shotId: shot.id },
    { id: "source-scene", kind: "image", title: scene?.name || "场景参考", x: 40, y: 330, url: scene?.imageUrl, shotId: shot.id },
    { id: "source-characters", kind: "text", title: "出场角色", x: 40, y: 560, text: characters.map((item) => item.name).join("、") || "空镜头", shotId: shot.id },
    { id: "prompt-start", kind: "text", title: "首帧提示词", x: 430, y: 80, text: asset.startFramePrompt, shotId: shot.id, frameType: "startFrame" },
    { id: "prompt-end", kind: "text", title: "尾帧提示词", x: 430, y: 330, text: asset.endFramePrompt, shotId: shot.id, frameType: "endFrame" },
    { id: "generate-start", kind: "image-generate", title: "生成首帧", x: 800, y: 80, shotId: shot.id, frameType: "startFrame" },
    { id: "generate-end", kind: "image-generate", title: "生成尾帧", x: 800, y: 330, shotId: shot.id, frameType: "endFrame" },
    { id: "generate-video", kind: "video-generate", title: "首尾帧生成视频", x: 1160, y: 205, text: asset.videoPrompt, shotId: shot.id },
    { id: "output", kind: "output", title: "镜头结果", x: 1500, y: 205, url: shot.videoFragmentUrl, shotId: shot.id },
  ];
  if (mode === "scene") {
    relatedShots.filter((item) => item.id !== shot.id).forEach((item, index) => {
      nodes.push({ id: `scene-shot-${item.id}`, kind: "text", title: `场景镜头 ${item.order + 1}`, x: 40, y: 760 + (index % 4) * 150, text: item.scriptLine, shotId: item.id });
    });
  }
  const edges: CanvasEdge[] = [
    { id: "edge-start", source: "source-shot", target: "prompt-start" },
    { id: "edge-end", source: "source-shot", target: "prompt-end" },
    { id: "edge-start-generate", source: "prompt-start", target: "generate-start" },
    { id: "edge-end-generate", source: "prompt-end", target: "generate-end" },
    { id: "edge-video", source: "generate-start", target: "generate-video" },
    { id: "edge-video-end", source: "generate-end", target: "generate-video" },
    { id: "edge-output", source: "generate-video", target: "output" },
  ];
  return { version: 1, mode, scopeId, nodes, edges, updatedAt: now };
}
