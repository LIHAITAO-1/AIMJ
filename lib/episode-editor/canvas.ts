import type { Character, Scene, Shot } from "@/lib/types";
import type { ShotAssetState } from "@/lib/episode-editor/helpers";

export type CanvasMode = "shot" | "scene";
export type CanvasNodeKind = "text" | "image" | "video" | "image-generate" | "video-generate" | "audio-generate" | "output";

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
};

export type CanvasEdge = { id: string; source: string; target: string };
export type CanvasDocument = { version: 1; mode: CanvasMode; scopeId: string; nodes: CanvasNode[]; edges: CanvasEdge[]; updatedAt: string };

export const CANVAS_NODE_WIDTH = 220;
export const CANVAS_NODE_HEIGHT = 150;

export function canvasNodeBounds(node: CanvasNode) {
  return { left: node.x, top: node.y, right: node.x + CANVAS_NODE_WIDTH, bottom: node.y + CANVAS_NODE_HEIGHT };
}

export function canvasBoundsOverlap(a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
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
