"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUp, Box } from "lucide-react";
import { fetchGeneratedImageWithJimengPoll } from "@/lib/fetch-generated-image";
import { type Character, type Prop, type Scene, type Shot, type StudioProject } from "@/lib/auto-studio/normalization";
import { videoFailurePatch, replaceVideo, videoSubmitEndpoint, waitForVideo, VIDEO_POLL_WINDOW } from "@/lib/auto-studio/tasks/video";
import { isReferenceVideoNode } from "@/lib/auto-studio/canvas-media";
import { executeCanvas, planCanvas } from "@/lib/auto-studio/canvas-runner";
import { batchActive, sceneStatePrompt } from "@/lib/auto-studio/storyboard";
import { canvasVideoRequest, canvasVideoSettings } from "@/lib/auto-studio/canvas-video";
import { cachedAutoProject, cacheAutoProject, mergeAutoProjects, saveAutoProject } from "@/lib/auto-studio/projects";
import { parseVideoApiResponse, videoErrorMessage } from "@/lib/auto-studio/normalization";
import { browserAutoWorkspaceKey, isAutoWorkspaceKey } from "@/lib/auto-studio/workspace";
import { createId } from "@/lib/id";
import { CANVAS_GENERATION_MODE_LABELS, canvasNodePort, canvasNodePorts, canvasPortTypesCanConnect, defaultCanvasGenerationParameters, generationCategoryForNode, generationModesForCategory, type CanvasDocument, type CanvasGenerationMode, type CanvasNode, type CanvasNodeKind, type CanvasMode, type CanvasPortDirection, validateCanvasConnection } from "@/lib/episode-editor/canvas";
import { canvasBoundsOverlap, canvasNodeBounds, normalizeViewportRect, viewportRectToWorld, viewportToWorld, worldToViewport, zoomPanAtViewportPoint } from "@/lib/episode-editor/canvas-viewport";
import { readFileAsCloudUrl, uploadDataUrlToCloud } from "@/lib/episode-editor/helpers";
import { CanvasToolRail, type CanvasNodePosition, type CanvasToolMenu, type CanvasToolSpec } from "@/components/episode-editor/CanvasToolRail";

type AutoCanvasShot = Shot & {
  actionPrompt?: string;
  startFrameUrl?: string;
  endFrameUrl?: string;
  promptGeneratedAt?: string;
};

type Message = { id: string; role: "user" | "assistant"; content: string; createdAt: string };
type Action = { type: "add_text" | "update_node" | "generate_frame" | "generate_video" | "generate_audio"; nodeId?: string; frameType?: "startFrame" | "endFrame"; text?: string; summary?: string };
type NodeDragState = { startX: number; startY: number; nodes: Record<string, { x: number; y: number }> };
type ConnectionDragState = { nodeId: string; portId: string; direction: CanvasPortDirection; sourceId: string; sourcePortId: string; currentX: number; currentY: number; moved: boolean };
type MarqueeState = { startX: number; startY: number; currentX: number; currentY: number; baseIds: string[]; mode: "replace" | "add" | "toggle" };
type NodeMetric = { width: number; height: number; bounds: { left: number; top: number; right: number; bottom: number } };
const DirectorDeskEmbed = dynamic(() => import("@/components/director-desk/DirectorDeskEmbed"), { ssr: false });

function shotPrompt(shot: AutoCanvasShot): string {
  return shot.videoPrompt ?? shot.prompt ?? shot.story ?? "请根据当前镜头补充画面内容";
}

function generationToolSpec(category: "image" | "video" | "audio", mode: CanvasGenerationMode): CanvasToolSpec {
  return {
    label: CANVAS_GENERATION_MODE_LABELS[mode],
    kind: `${category}-generate` as CanvasNodeKind,
    toolMode: mode,
    generationMode: mode,
  };
}

function resultNodeId(shotId: string) {
  return `shot-result-${shotId}`;
}

function makeResultNode(shot: AutoCanvasShot, index: number, shotNumber = shot.shotIndex || index + 1): CanvasNode {
  return { id: resultNodeId(shot.id), kind: "output", title: `场次${shot.sceneNo} 镜头${shotNumber}结果`, x: 1500, y: 205 + index * 220, url: shot.videoUrl, shotId: shot.id };
}

function sceneNodeId(shotId: string, role: string) {
  return `scene-${role}-${shotId}`;
}

function sceneScopeId(shot: AutoCanvasShot) {
  return `scene-no:${shot.sceneNo}`;
}

function makeSceneShotGroup(shot: AutoCanvasShot, index: number, firstY: number, characters: Character[], props: Prop[]) {
  const shotNumber = index + 1;
  const y = firstY + index * 620;
  const storyId = `scene-shot-${shot.id}`;
  const startPromptId = sceneNodeId(shot.id, "start-prompt");
  const endPromptId = sceneNodeId(shot.id, "end-prompt");
  const videoPromptId = sceneNodeId(shot.id, "video-prompt");
  const cameraId = sceneNodeId(shot.id, "camera");
  const detailsId = sceneNodeId(shot.id, "details");
  const subshotsId = sceneNodeId(shot.id, "subshots");
  const startNodeId = sceneNodeId(shot.id, "generate-start");
  const endNodeId = sceneNodeId(shot.id, "generate-end");
  const videoNodeId = sceneNodeId(shot.id, "generate-video");
  const resultId = resultNodeId(shot.id);
  const base = shot.story || shot.prompt || shotPrompt(shot);
  const characterNames = shot.characterIds.map((id) => characters.find((item) => item.id === id)?.name).filter(Boolean);
  const propNames = shot.propIds.map((id) => props.find((item) => item.id === id)?.name).filter(Boolean);
  const details = [`\u573a\u6b21\uff1a${shot.sceneNo}  ${shot.time}`, `\u65f6\u957f\uff1a${shot.duration}\u79d2`, `\u89d2\u8272\uff1a${characterNames.join("\u3001") || "\u672a\u6307\u5b9a"}`, `\u9053\u5177\uff1a${propNames.join("\u3001") || "\u672a\u6307\u5b9a"}`].join("\n");
  const subshots = (shot.subshots || []).map((item) => [`${item.index}. ${item.startSec}s-${item.endSec}s ${item.shotType}`, item.camera, item.visual, item.action, item.dialogue, item.sfx].filter(Boolean).join("\n")).join("\n\n");
  const dialogues = (shot.dialogueSegments || []).map((item) => `${item.startSec}s-${item.endSec}s ${item.characterName}: ${item.text}`).join("\n") || "\u65e0\u5bf9\u767d\u5185\u5bb9";
  const nodes: CanvasNode[] = [
    { id: storyId, kind: "text", title: `\u955c\u5934${shotNumber} \u811a\u672c\u5185\u5bb9`, x: 40, y, text: base, shotId: shot.id },
    { id: startPromptId, kind: "text", title: `\u955c\u5934${shotNumber} \u9996\u5e27\u63d0\u793a\u8bcd`, x: 300, y, text: shot.startFramePrompt || base, shotId: shot.id },
    { id: startNodeId, kind: "image-generate", title: `\u955c\u5934${shotNumber} \u9996\u5e27\u56fe\u7247`, x: 560, y, url: shot.startFrameUrl, shotId: shot.id, frameType: "startFrame", toolMode: "text-to-image", generationMode: "text-to-image", generationParameters: defaultCanvasGenerationParameters("text-to-image") },
    { id: endPromptId, kind: "text", title: `\u955c\u5934${shotNumber} \u5c3e\u5e27\u63d0\u793a\u8bcd`, x: 300, y: y + 250, text: shot.endFramePrompt || base, shotId: shot.id },
    { id: endNodeId, kind: "image-generate", title: `\u955c\u5934${shotNumber} \u5c3e\u5e27\u56fe\u7247`, x: 560, y: y + 250, url: shot.endFrameUrl || shot.lastFrameUrl, shotId: shot.id, frameType: "endFrame", toolMode: "text-to-image", generationMode: "text-to-image", generationParameters: defaultCanvasGenerationParameters("text-to-image") },
    { id: videoPromptId, kind: "text", title: `\u955c\u5934${shotNumber} \u89c6\u9891\u63d0\u793a\u8bcd`, x: 820, y, text: shotPrompt(shot), shotId: shot.id },
    { id: cameraId, kind: "text", title: `\u955c\u5934${shotNumber} \u955c\u5934\u8bed\u8a00`, x: 820, y: y + 250, text: shot.camera || "", shotId: shot.id },
    { id: detailsId, kind: "text", title: `\u955c\u5934${shotNumber} \u62cd\u6444\u4fe1\u606f`, x: 40, y: y + 250, text: details, shotId: shot.id },
    { id: subshotsId, kind: "text", title: `\u955c\u5934${shotNumber} \u5b50\u955c\u5934\u5185\u5bb9`, x: 40, y: y + 440, text: subshots || "\u65e0\u5b50\u955c\u5934\u62c6\u89e3\u5185\u5bb9", shotId: shot.id },
    { id: sceneNodeId(shot.id, "dialogues"), kind: "text", title: `\u955c\u5934${shotNumber} \u53f0\u8bcd\u4e0e\u5bf9\u767d`, x: 820, y: y + 440, text: dialogues, shotId: shot.id },
    { id: videoNodeId, kind: "video-generate", title: `\u955c\u5934${shotNumber} \u751f\u6210\u89c6\u9891`, x: 1080, y: y + 125, text: shotPrompt(shot), shotId: shot.id, toolMode: "first-last", generationMode: "first-last", generationParameters: { ...defaultCanvasGenerationParameters("first-last"), duration: Math.min(15, Math.max(1, shot.duration || 5)) } },
    { ...makeResultNode(shot, index, shotNumber), x: 1380, y: y + 125, id: resultId },
  ];
  const edges: CanvasDocument["edges"] = [
    { id: `scene-edge-start-prompt-${shot.id}`, source: startPromptId, target: startNodeId, sourcePort: "output", targetPort: "prompt" },
    { id: `scene-edge-end-prompt-${shot.id}`, source: endPromptId, target: endNodeId, sourcePort: "output", targetPort: "prompt" },
    { id: `scene-edge-video-prompt-${shot.id}`, source: videoPromptId, target: videoNodeId, sourcePort: "output", targetPort: "prompt" },
    { id: `scene-edge-start-video-${shot.id}`, source: startNodeId, target: videoNodeId, sourcePort: "output", targetPort: "start-frame" },
    { id: `scene-edge-end-video-${shot.id}`, source: endNodeId, target: videoNodeId, sourcePort: "output", targetPort: "end-frame" },
    { id: `scene-edge-result-${shot.id}`, source: videoNodeId, target: resultId, sourcePort: "output", targetPort: "input" },
  ];
  return { nodes, edges };
}

function makeSceneDocument(shot: AutoCanvasShot, scene: Scene | undefined, characters: Character[], props: Prop[], relatedShots: AutoCanvasShot[]): CanvasDocument {
  const orderedShots = relatedShots.slice().sort((left, right) => left.number - right.number);
  const firstY = 560 + characters.length * 190;
  const nodes: CanvasNode[] = [
    { id: "source-scene", kind: "image", title: scene?.name || "\u573a\u666f\u53c2\u8003", x: 40, y: 80, url: scene?.image, shotId: shot.id },
    ...characters.map((character, index): CanvasNode => ({ id: `source-character-${character.id}`, kind: "image", title: character.name, x: 40, y: 280 + index * 190, url: character.image || character.referenceImage, shotId: shot.id, toolMode: "character-reference" })),
  ];
  const edges: CanvasDocument["edges"] = [];
  orderedShots.forEach((item, index) => {
    const group = makeSceneShotGroup(item, index, firstY, characters, props);
    nodes.push(...group.nodes);
    edges.push(...group.edges);
  });
  return { version: 1, mode: "scene", scopeId: sceneScopeId(shot), nodes, edges, updatedAt: new Date().toISOString() };
}

function makeDocument(shot: AutoCanvasShot, scene: Scene | undefined, characters: Character[], shotNumber: number): CanvasDocument {
  const base = shotPrompt(shot);
  const nodes: CanvasNode[] = [
    { id: "source-shot", kind: "text", title: "文本提示词", x: 40, y: 80, text: base, shotId: shot.id },
    { id: "source-scene", kind: "image", title: scene?.name || "场景参考", x: 40, y: 330, url: scene?.image, shotId: shot.id },
    { id: "generate-start", kind: "image-generate", title: "生成首帧图片", x: 430, y: 80, url: shot.startFrameUrl, shotId: shot.id, frameType: "startFrame", toolMode: "text-to-image", generationMode: "text-to-image", generationParameters: defaultCanvasGenerationParameters("text-to-image") },
    { id: "generate-end", kind: "image-generate", title: "生成尾帧图片", x: 430, y: 330, url: shot.endFrameUrl, shotId: shot.id, frameType: "endFrame", toolMode: "text-to-image", generationMode: "text-to-image", generationParameters: defaultCanvasGenerationParameters("text-to-image") },
    { id: "generate-video", kind: "video-generate", title: "首尾帧生成视频", x: 800, y: 205, text: base, shotId: shot.id, toolMode: "first-last", generationMode: "first-last", generationParameters: { ...defaultCanvasGenerationParameters("first-last"), duration: Math.min(15, Math.max(4, shot.duration || 5)) } },
  ];
  characters.forEach((character, index) => nodes.push({ id: `source-character-${character.id}`, kind: "image", title: character.name, x: 40, y: 560 + index * 170, url: character.image || character.referenceImage, shotId: shot.id, toolMode: "character-reference" }));
  nodes.push(makeResultNode(shot, 0, shotNumber));
  return {
    version: 1,
    mode: "shot",
    scopeId: shot.id,
    nodes,
    edges: [
      { id: "edge-start-prompt", source: "source-shot", target: "generate-start", sourcePort: "output", targetPort: "prompt" },
      { id: "edge-end-prompt", source: "source-shot", target: "generate-end", sourcePort: "output", targetPort: "prompt" },
      { id: "edge-start-video", source: "generate-start", target: "generate-video", sourcePort: "output", targetPort: "start-frame" },
      { id: "edge-end-video", source: "generate-end", target: "generate-video", sourcePort: "output", targetPort: "end-frame" },
      { id: "edge-video-prompt", source: "source-shot", target: "generate-video", sourcePort: "output", targetPort: "prompt" },
      { id: "edge-output", source: "generate-video", target: resultNodeId(shot.id), sourcePort: "output", targetPort: "input" },
    ],
    updatedAt: new Date().toISOString(),
  };
}

function storageKey(projectId: string, mode: CanvasMode, scopeId: string) {
  return `aimj_auto_canvas:${projectId}:${mode}:${scopeId}`;
}

function normalizeStoredCanvasDocument(stored: CanvasDocument, resultShots: AutoCanvasShot[], targetShotId?: string, scene?: Scene, sceneCharacters: Character[] = [], sceneProps: Prop[] = [], shotNumbers: Map<string, number> = new Map()): CanvasDocument {
  const nodes = stored.nodes.map((node) => {
    if (node.kind === "image-generate" && !node.generationMode) return { ...node, generationMode: "text-to-image" as const, generationParameters: defaultCanvasGenerationParameters("text-to-image") };
    if (node.kind === "video-generate" && !node.generationMode) {
      const mode: CanvasGenerationMode = node.toolMode === "reference-to-video" ? "reference-to-video" : node.title.includes("\u6587\u751f") ? "text-to-video" : "first-last";
      return { ...node, generationMode: mode, generationParameters: defaultCanvasGenerationParameters(mode) };
    }
    if (node.kind === "audio-generate" && !node.generationMode) return { ...node, generationMode: (node.toolMode as CanvasGenerationMode) || "text-to-audio", generationParameters: defaultCanvasGenerationParameters((node.toolMode as CanvasGenerationMode) || "text-to-audio") };
    return node;
  });
  const storedResultNodes = nodes.filter((node) => node.kind === "output");
  const fallbackResultShot = resultShots.find((shot) => shot.id === targetShotId) || resultShots[0];
  const usedResultIds = new Set<string>();
  const resultNodes = resultShots.map((shot, index) => {
    const existing = storedResultNodes.find((node) => !usedResultIds.has(node.id) && node.shotId === shot.id) || (!usedResultIds.size && fallbackResultShot?.id === shot.id ? storedResultNodes.find((node) => !node.shotId && !usedResultIds.has(node.id)) : undefined);
    if (existing) usedResultIds.add(existing.id);
    const shotNumber = shotNumbers.get(shot.id) || shot.shotIndex || index + 1;
    return existing ? { ...existing, title: `场次${shot.sceneNo} 镜头${shotNumber}结果`, shotId: shot.id, url: shot.videoUrl || existing.url, x: existing.x, y: existing.y } : makeResultNode(shot, index, shotNumber);
  });
  let normalizedNodes = [...nodes.filter((node) => node.kind !== "output"), ...resultNodes];
  let sourceEdges = stored.edges;

  if (stored.mode === "scene") {
    const legacyIds = new Map<string, string>();
    normalizedNodes = normalizedNodes.map((node) => {
      if (!node.shotId) return node;
      const roles: Record<string, string> = { "source-shot": `scene-shot-${node.shotId}`, "generate-start": sceneNodeId(node.shotId, "generate-start"), "generate-end": sceneNodeId(node.shotId, "generate-end"), "generate-video": sceneNodeId(node.shotId, "generate-video") };
      const nextId = roles[node.id];
      if (!nextId) return node;
      legacyIds.set(node.id, nextId);
      const shot = resultShots.find((item) => item.id === node.shotId);
      return { ...node, id: nextId, ...(node.id === "source-shot" && shot ? { text: shot.story || shot.prompt || node.text } : {}) };
    });

    const scopedShotIds = new Set(resultShots.map((shot) => shot.id));
    const defaultSceneRoles = ["start-prompt", "end-prompt", "video-prompt", "camera", "details", "subshots", "dialogues", "generate-start", "generate-end", "generate-video"];
    normalizedNodes = normalizedNodes.filter((node) => {
      if (!node.shotId || scopedShotIds.has(node.shotId)) return true;
      if (node.id === `scene-shot-${node.shotId}`) return false;
      return !defaultSceneRoles.some((role) => node.id === sceneNodeId(node.shotId as string, role));
    });

    const activeShot = resultShots.find((shot) => shot.id === targetShotId) || fallbackResultShot;
    if (activeShot) {
      const template = makeSceneDocument(activeShot, scene, sceneCharacters, sceneProps, resultShots);
      const legacyLayout = legacyIds.size > 0;
      const storedById = new Map(normalizedNodes.map((node) => [node.id, node]));
      const templateIds = new Set(template.nodes.map((node) => node.id));
      // 仅补新分镜；不要在重开场景时复活用户删除的节点和连线。
      const oldShotIds = new Set(stored.nodes.filter((node) => node.id.startsWith("scene-") || node.kind === "output").map((node) => node.shotId));
      const sceneNodes = template.nodes.filter((node) => legacyLayout || storedById.has(node.id) || !oldShotIds.has(node.shotId)).map((node) => {
        const existing = storedById.get(node.id);
        if (!existing) return node;
        return legacyLayout ? { ...node, ...existing, x: node.x, y: node.y } : { ...node, ...existing };
      });
      const extraNodes = normalizedNodes.filter((node) => !templateIds.has(node.id));
      normalizedNodes = [...sceneNodes, ...extraNodes];
      const legacyDefaultEdges = new Set(["edge-start-prompt", "edge-end-prompt", "edge-start-video", "edge-end-video", "edge-video-prompt", "edge-output"]);
      const customEdges = stored.edges.filter((edge) => !legacyDefaultEdges.has(edge.id)).map((edge) => ({ ...edge, source: legacyIds.get(edge.source) || edge.source, target: legacyIds.get(edge.target) || edge.target }));
      const newEdges = template.edges.filter((edge) => legacyLayout || !oldShotIds.has(template.nodes.find((node) => node.id === edge.target)?.shotId));
      const newIds = new Set(newEdges.map((edge) => edge.id));
      sourceEdges = [...newEdges, ...customEdges.filter((edge) => !newIds.has(edge.id))];
    }
  }

  const nodesById = new Map(normalizedNodes.map((node) => [node.id, node]));
  const edges = sourceEdges.map((edge) => {
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    let targetPort = edge.targetPort;
    if (!targetPort && target?.id.includes("generate-video")) {
      targetPort = source?.id.includes("generate-start") ? "start-frame" : source?.id.includes("generate-end") ? "end-frame" : "prompt";
    }
    if (!targetPort && target) targetPort = canvasNodePorts(target).find((port) => port.direction === "input")?.id || "input";
    const sourcePort = edge.sourcePort || "output";
    const normalizedTargetPort = targetPort || "input";
    if (!source || !target || !canvasNodePort(source, sourcePort, "output") || !canvasNodePort(target, normalizedTargetPort, "input")) return null;
    return { ...edge, sourcePort, targetPort: normalizedTargetPort, channel: "data" as const };
  }).filter((edge): edge is NonNullable<typeof edge> => Boolean(edge));
  return { ...stored, nodes: normalizedNodes, edges };
}

export default function AutoCanvasWorkspace({ projectId, workspaceKey: initialWorkspaceKey, initialShotId, initialMode }: { projectId: string; workspaceKey: string; initialShotId: string; initialMode: CanvasMode }) {
  const router = useRouter();
  const [workspaceKey, setWorkspaceKey] = useState("");
  const [project, setProject] = useState<StudioProject | null>(null);
  const [targetShotId, setTargetShotId] = useState(initialShotId);
  const [mode, setMode] = useState<CanvasMode>(initialMode);
  const [document, setDocument] = useState<CanvasDocument | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState("");
  const [zoom, setZoom] = useState(0.82);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<NodeDragState | null>(null);
  const [activeToolMenu, setActiveToolMenu] = useState<CanvasToolMenu>(null);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [connectingFrom, setConnectingFrom] = useState<{ nodeId: string; portId: string; direction: CanvasPortDirection } | null>(null);
  const [connectionDrag, setConnectionDrag] = useState<ConnectionDragState | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; canvasX: number; canvasY: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [openGenerationSubmenu, setOpenGenerationSubmenu] = useState<"video" | "image" | "audio" | null>(null);

  useLayoutEffect(() => {
    const menu = contextMenuRef.current;
    if (!menu || !contextMenu) return;

    const bounds = menu.getBoundingClientRect();
    const margin = 8;
    const maxX = Math.max(margin, window.innerWidth - bounds.width - margin);
    const maxY = Math.max(margin, window.innerHeight - bounds.height - margin);
    const x = Math.min(Math.max(contextMenu.x, margin), maxX);
    const y = Math.min(Math.max(contextMenu.y, margin), maxY);

    if (x !== contextMenu.x || y !== contextMenu.y) {
      setContextMenu((current) => current ? { ...current, x, y } : current);
    }
  }, [contextMenu?.x, contextMenu?.y]);
  const [nodeMetrics, setNodeMetrics] = useState<Record<string, NodeMetric>>({});
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const [panning, setPanning] = useState<{ clientX: number; clientY: number; originX: number; originY: number } | null>(null);
  const [pendingConnection, setPendingConnection] = useState<{ nodeId: string; portId: string; direction: CanvasPortDirection } | null>(null);
  const [directorDeskOpen, setDirectorDeskOpen] = useState(false);
  const centeredCanvasKey = useRef("");
  const panMovedRef = useRef(false);
  const connectionPointerRef = useRef(false);
  const nodeDragMovedRef = useRef(false);
  const documentRef = useRef<CanvasDocument | null>(null);
  const lastDocumentRef = useRef<CanvasDocument | null>(null);
  const historyPastRef = useRef<CanvasDocument[]>([]);
  const historyFutureRef = useRef<CanvasDocument[]>([]);
  const applyingHistoryRef = useRef(false);
  const dragStartDocumentRef = useRef<CanvasDocument | null>(null);
  const draggedDocumentsRef = useRef(new WeakSet<CanvasDocument>());
  const clipboardRef = useRef<CanvasNode[]>([]);
  const [ready, setReady] = useState(false);
  const [loadingError, setLoadingError] = useState("");
  const [running, setRunning] = useState(false);
  const [canPause, setCanPause] = useState(false);
  const activeJob = useRef<AbortController | null>(null);
  const dirtyProject = useRef<StudioProject | null>(null);
  const dirtyDocument = useRef<CanvasDocument | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const [saveError, setSaveError] = useState("");
  const [retryLoad, setRetryLoad] = useState(0);
  const canCache = useRef(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const shots = useMemo(() => (project?.shots || []) as AutoCanvasShot[], [project]);
  const scenes = project?.scenes || [];
  const characters = project?.characters || [];
  const shotNumberById = useMemo(() => {
    const counters = new Map<string, number>();
    const result = new Map<string, number>();
    shots.slice().sort((left, right) => left.number - right.number).forEach((shot) => {
      const nextNumber = (counters.get(shot.sceneNo) || 0) + 1;
      counters.set(shot.sceneNo, nextNumber);
      result.set(shot.id, nextNumber);
    });
    return result;
  }, [shots]);
  const targetShot = useMemo(() => shots.find((shot) => shot.id === targetShotId) || shots[0] || null, [shots, targetShotId]);
  const targetScene = scenes.find((scene) => scene.id === targetShot?.sceneId);
  const sceneNumbers = useMemo(() => Array.from(new Set(shots.map((shot) => shot.sceneNo).filter(Boolean))).sort((left, right) => left.localeCompare(right, undefined, { numeric: true })), [shots]);
  const shotsInSelectedScene = useMemo(() => shots.filter((shot) => shot.sceneNo === targetShot?.sceneNo).slice().sort((left, right) => left.number - right.number), [shots, targetShot?.sceneNo]);
  const scopedShots = mode === "scene" ? shotsInSelectedScene : targetShot ? [targetShot] : [];
  const selectionBounds = useMemo(() => {
    if (!document || !selectedNodeIds.length) return null;
    const selectedNodes = document.nodes.filter((node) => selectedNodeIds.includes(node.id));
    if (!selectedNodes.length) return null;
    const worldBounds = selectedNodes.reduce((bounds, node) => {
      const nodeBounds = measuredNodeBounds(node);
      return {
        left: Math.min(bounds.left, nodeBounds.left),
        top: Math.min(bounds.top, nodeBounds.top),
        right: Math.max(bounds.right, nodeBounds.right),
        bottom: Math.max(bounds.bottom, nodeBounds.bottom),
      };
    }, { left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: Number.NEGATIVE_INFINITY, bottom: Number.NEGATIVE_INFINITY });
    const topLeft = worldToViewport({ x: worldBounds.left, y: worldBounds.top }, pan, zoom);
    const bottomRight = worldToViewport({ x: worldBounds.right, y: worldBounds.bottom }, pan, zoom);
    const padding = 8;
    return { left: topLeft.x - padding, top: topLeft.y - padding, width: bottomRight.x - topLeft.x + padding * 2, height: bottomRight.y - topLeft.y + padding * 2 };
  }, [document, nodeMetrics, selectedNodeIds, pan, zoom]);

  useEffect(() => {
    documentRef.current = document;
    if (!document) return;
    const previous = lastDocumentRef.current;
    if (previous && previous !== document && previous.scopeId === document.scopeId && previous.mode === document.mode && !applyingHistoryRef.current && !draggedDocumentsRef.current.has(document)) {
      historyPastRef.current = [...historyPastRef.current.slice(-39), previous];
      historyFutureRef.current = [];
    }
    applyingHistoryRef.current = false;
    lastDocumentRef.current = document;
  }, [document]);

  useEffect(() => {
    const stage = canvasRef.current;
    if (!stage || !document) return;
    const startNode = connectionDrag ? document.nodes.find((node) => node.id === connectionDrag.nodeId) : undefined;
    const startPort = startNode && connectionDrag ? canvasNodePort(startNode, connectionDrag.portId, connectionDrag.direction) : null;
    stage.querySelectorAll<HTMLButtonElement>(".canvas-port").forEach((element) => {
      const node = document.nodes.find((item) => item.id === element.dataset.nodeId);
      const port = node ? canvasNodePort(node, element.dataset.portId || "", element.dataset.direction as CanvasPortDirection) : undefined;
      if (!node || !port) return;
      const connected = document.edges.some((edge) => (edge.source === node.id && (edge.sourcePort || "output") === port.id) || (edge.target === node.id && (edge.targetPort || "input") === port.id));
      const compatible = Boolean(startPort && port.direction !== connectionDrag?.direction && canvasPortTypesCanConnect(startPort.type, port.type));
      element.classList.toggle("is-connected", connected);
      element.classList.toggle("is-connecting", Boolean(startPort && node.id === connectionDrag?.nodeId && port.id === connectionDrag.portId));
      element.classList.toggle("is-connect-target", compatible);
      element.classList.toggle("is-connect-disabled", Boolean(startPort && !compatible && !(node.id === connectionDrag?.nodeId && port.id === connectionDrag.portId)));
    });
  }, [document, connectionDrag]);

  useEffect(() => {
    const stage = canvasRef.current;
    if (!stage || !document) return;
    const measureNodes = () => {
      const stageRect = stage.getBoundingClientRect();
      const next: Record<string, NodeMetric> = {};
      stage.querySelectorAll<HTMLElement>(".canvas-node").forEach((element) => {
        const nodeId = element.dataset.nodeId;
        if (!nodeId) return;
        const node = document.nodes.find((item) => item.id === nodeId);
        if (!node) return;
        const nodeRect = element.getBoundingClientRect();
        const contentRects = [nodeRect, ...Array.from(element.querySelectorAll<HTMLElement>(".canvas-port-label")).map((label) => label.getBoundingClientRect())];
        const left = Math.min(...contentRects.map((rect) => rect.left));
        const top = Math.min(...contentRects.map((rect) => rect.top));
        const right = Math.max(...contentRects.map((rect) => rect.right));
        const bottom = Math.max(...contentRects.map((rect) => rect.bottom));
        next[nodeId] = {
          width: nodeRect.width / zoom,
          height: nodeRect.height / zoom,
          bounds: {
            left: (left - stageRect.left - pan.x) / zoom,
            top: (top - stageRect.top - pan.y) / zoom,
            right: (right - stageRect.left - pan.x) / zoom,
            bottom: (bottom - stageRect.top - pan.y) / zoom,
          },
        };
      });
      setNodeMetrics((current) => {
        const currentText = JSON.stringify(current);
        const nextText = JSON.stringify(next);
        return currentText === nextText ? current : next;
      });
    };
    const frame = window.requestAnimationFrame(measureNodes);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureNodes) : null;
    stage.querySelectorAll<HTMLElement>(".canvas-node").forEach((element) => observer?.observe(element));
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [document, pan, zoom]);

  function measuredNodeBounds(node: CanvasNode) {
    return nodeMetrics[node.id]?.bounds || canvasNodeBounds(node);
  }

  function measuredNodeSize(node: CanvasNode) {
    const metric = nodeMetrics[node.id];
    return { width: metric?.width || node.width || 220, height: metric?.height || node.height || 150 };
  }

  useEffect(() => {
    const stage = canvasRef.current;
    if (!stage || !document) return;
    stage.querySelectorAll<SVGPathElement>(".canvas-edges > path:not(.canvas-connection-preview)").forEach((path, index) => {
      const edge = document.edges[index];
      if (!edge) return;
      const source = document.nodes.find((node) => node.id === edge.source);
      const target = document.nodes.find((node) => node.id === edge.target);
      if (!source || !target) return;
      const sourcePort = canvasNodePort(source, edge.sourcePort || "output", "output");
      const targetPort = canvasNodePort(target, edge.targetPort || "input", "input");
      if (!sourcePort || !targetPort) return;
      const sourceSize = measuredNodeSize(source);
      const targetSize = measuredNodeSize(target);
      const sourceY = source.y + (sourcePort.top / 100) * sourceSize.height;
      const targetY = target.y + (targetPort.top / 100) * targetSize.height;
      const sourceX = source.x + sourceSize.width;
      const targetX = target.x;
      path.setAttribute("d", `M ${sourceX} ${sourceY} C ${sourceX + 80} ${sourceY}, ${targetX - 80} ${targetY}, ${targetX} ${targetY}`);
    });
  }, [document, nodeMetrics, pan, zoom]);

  function selectedWorldBounds(ids: string[] = selectedNodeIds) {
    const nodes = document?.nodes.filter((node) => ids.includes(node.id)) || [];
    if (!nodes.length) return null;
    return nodes.reduce((bounds, node) => {
      const current = measuredNodeBounds(node);
      return { left: Math.min(bounds.left, current.left), top: Math.min(bounds.top, current.top), right: Math.max(bounds.right, current.right), bottom: Math.max(bounds.bottom, current.bottom) };
    }, { left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: Number.NEGATIVE_INFINITY, bottom: Number.NEGATIVE_INFINITY });
  }

  function focusNodes(ids: string[]) {
    const stage = canvasRef.current;
    const bounds = selectedWorldBounds(ids);
    if (!stage || !bounds) return;
    setPan({ x: stage.clientWidth / 2 - ((bounds.left + bounds.right) / 2) * zoom, y: stage.clientHeight / 2 - ((bounds.top + bounds.bottom) / 2) * zoom });
  }

  function showAllNodes() {
    const ids = document?.nodes.map((node) => node.id) || [];
    if (!ids.length) return;
    const stage = canvasRef.current;
    const bounds = selectedWorldBounds(ids);
    if (!stage || !bounds) return;
    const width = Math.max(1, bounds.right - bounds.left + 160);
    const height = Math.max(1, bounds.bottom - bounds.top + 160);
    const nextZoom = Math.max(0.35, Math.min(1.8, Math.min(stage.clientWidth / width, stage.clientHeight / height)));
    setZoom(nextZoom);
    setPan({ x: stage.clientWidth / 2 - ((bounds.left + bounds.right) / 2) * nextZoom, y: stage.clientHeight / 2 - ((bounds.top + bounds.bottom) / 2) * nextZoom });
  }

  function deleteSelectedNodes() {
    if (!selectedNodeIds.length) return;
    const ids = new Set(selectedNodeIds);
    setDocument((current) => current ? { ...current, nodes: current.nodes.filter((node) => !ids.has(node.id)), edges: current.edges.filter((edge) => !ids.has(edge.source) && !ids.has(edge.target)) } : current);
    setSelectedNodeIds([]);
    setSelectedNodeId("");
    setNotice(`已删除 ${ids.size} 个节点。`);
  }

  useEffect(() => {
    function handleCanvasKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "Escape") {
        setMarquee(null);
        setDragging(null);
        dragStartDocumentRef.current = null;
        nodeDragMovedRef.current = false;
        setPanning(null);
        setConnectionDrag(null);
        setConnectingFrom(null);
        setContextMenu(null);
        return;
      }
      if ((event.key === "a" || event.key === "A") && event.ctrlKey) {
        event.preventDefault();
        const ids = document?.nodes.map((node) => node.id) || [];
        setSelectedNodeIds(ids);
        setSelectedNodeId(ids[0] || "");
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelectedNodes();
        return;
      }
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        focusNodes(selectedNodeIds);
        return;
      }
      if (event.key === "a" || event.key === "A") {
        event.preventDefault();
        showAllNodes();
        return;
      }
      if (event.key === " " && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setContextMenu(null);
        setNotice("请使用左侧工具栏或右键菜单搜索并插入节点。");
        return;
      }
      if ((event.key === "c" || event.key === "C") && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        clipboardRef.current = document?.nodes.filter((node) => selectedNodeIds.includes(node.id)).map((node) => ({ ...node })) || [];
        setNotice(clipboardRef.current.length ? `已复制 ${clipboardRef.current.length} 个节点。` : "请先选择节点。");
        return;
      }
      if ((event.key === "v" || event.key === "V") && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        if (!clipboardRef.current.length) return;
        const copies = clipboardRef.current.map((node) => ({ ...node, shotId: targetShot?.id, frameType: undefined, taskId: undefined, id: createId(), x: node.x + 32, y: node.y + 32 }));
        const idSet = new Set(clipboardRef.current.map((node) => node.id));
        const idMap = new Map(clipboardRef.current.map((node, index) => [node.id, copies[index].id]));
        const copiedEdges = document?.edges.filter((edge) => idSet.has(edge.source) && idSet.has(edge.target)).map((edge) => ({ ...edge, id: createId(), source: idMap.get(edge.source) || edge.source, target: idMap.get(edge.target) || edge.target })) || [];
        setDocument((current) => current ? { ...current, nodes: [...current.nodes, ...copies], edges: [...current.edges, ...copiedEdges] } : current);
        setSelectedNodeIds(copies.map((node) => node.id));
        setSelectedNodeId(copies[0].id);
        return;
      }
      if ((event.key === "z" || event.key === "Z") && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        const previous = historyPastRef.current.pop();
        if (!previous || !document) return;
        historyFutureRef.current.push(document);
        applyHistoryEntry(previous);
        return;
      }
      if ((event.key === "y" || event.key === "Y") && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        const next = historyFutureRef.current.pop();
        if (!next || !document) return;
        historyPastRef.current.push(document);
        applyHistoryEntry(next);
      }
    }
    window.addEventListener("keydown", handleCanvasKeyDown);
    return () => window.removeEventListener("keydown", handleCanvasKeyDown);
  });

  useEffect(() => {
    const browserKey = browserAutoWorkspaceKey();
    const key = isAutoWorkspaceKey(initialWorkspaceKey) ? initialWorkspaceKey : browserKey;
    canCache.current = key === browserKey;
    const controller = new AbortController();
    let cancelled = false;
    setWorkspaceKey(key);
    setReady(false);
    setLoadingError("");
    const timer = window.setTimeout(() => controller.abort(), 8000);
    async function load() {
      const local = canCache.current ? cachedAutoProject(projectId) : null;
      let rows: unknown[] = [];
      try {
        const response = await fetch(`/api/auto/projects?workspaceKey=${encodeURIComponent(key)}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.projects)) throw new Error(data.error || "项目读取失败");
        rows = data.projects.filter((item: StudioProject) => item?.id === projectId);
      } catch (error) {
        if (cancelled) return;
        if (!local) { setLoadingError(controller.signal.aborted ? "载入项目超时" : videoErrorMessage(error)); return; }
        setNotice("服务器暂不可用，已打开本机草稿");
      } finally { window.clearTimeout(timer); }
      if (cancelled) return;
      const [value] = mergeAutoProjects(rows, local ? [local] : []);
      if (!value?.shots.length) {
        setLoadingError(value ? "这个项目还没有分镜，请先生成分镜。" : "找不到这个项目，请检查工作区或返回分镜。");
        return;
      }
      if (batchActive(value.videoBatch)) { setLoadingError("项目正在后台生成，请回到分镜查看进度"); return; }
      setProject(value);
      setTargetShotId(value.shots.some((item) => item.id === initialShotId) ? initialShotId : value.shots[0].id);
      setReady(true);
    }
    void load().catch((error) => { if (!cancelled) setLoadingError(videoErrorMessage(error, "无法读取项目")); });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
      activeJob.current?.abort();
    };
  }, [projectId, initialWorkspaceKey, initialShotId, retryLoad]);

  const scope = targetShot && (mode === "scene" ? sceneScopeId(targetShot) : targetShot.id);
  useLayoutEffect(() => {
    if (!project || !targetShot || !scope || !ready) return;
    historyPastRef.current = [];
    historyFutureRef.current = [];
    lastDocumentRef.current = null;
    setSelectedNodeId(""); setSelectedNodeIds([]);
    setContextMenu(null); setConnectionDrag(null); setConnectingFrom(null); setPendingConnection(null);
    setPendingAction(null); setMessages([]);
    const characterIds = new Set(scopedShots.flatMap((item) => item.characterIds));
    const cast = characters.filter((item) => characterIds.has(item.id));
    let restored: CanvasDocument | undefined;
    try {
      const raw = window.localStorage.getItem(storageKey(project.id, mode, scope));
      if (raw) {
        const parsed = JSON.parse(raw) as CanvasDocument;
        if (parsed.scopeId === scope && parsed.mode === mode) {
          restored = normalizeStoredCanvasDocument(parsed, scopedShots, targetShot.id, targetScene, cast, project.props, shotNumberById);
        }
      }
    } catch { setNotice("本机画布无法读取，已根据分镜重新建立画布"); }
    const next = restored || (mode === "scene" ? makeSceneDocument(targetShot, targetScene, cast, project.props, scopedShots)
      : makeDocument(targetShot, targetScene, cast, shotNumberById.get(targetShot.id) || 1));
    const byId = new Map(scopedShots.map((item) => [item.id, item]));
    next.nodes = next.nodes.map((node) => {
      const shot = byId.get(node.shotId || "");
      if (!shot) return node;
      if (!restored && node.kind === "video-generate") return { ...node, url: shot.videoUrl, generationParameters: canvasVideoSettings(project, shot.duration) };
      if (!restored && node.kind === "image-generate" && node.generationParameters) return { ...node, generationParameters: { ...node.generationParameters, aspectRatio: project.ratio } };
      if (node.kind === "video-generate" && (node.id === "generate-video" || node.id === `scene-generate-video-${shot.id}`) && shot.videoUrl) return { ...node, url: shot.videoUrl };
      if (node.frameType === "startFrame" && shot.startFrameUrl) return { ...node, url: shot.startFrameUrl };
      if (node.frameType === "endFrame" && shot.endFrameUrl) return { ...node, url: shot.endFrameUrl };
      if (node.id === "source-shot" || node.id === `scene-video-prompt-${shot.id}`) return { ...node, text: shotPrompt(shot) };
      if (node.id === `scene-start-prompt-${shot.id}` && shot.startFramePrompt) return { ...node, text: shot.startFramePrompt };
      if (node.id === `scene-end-prompt-${shot.id}` && shot.endFramePrompt) return { ...node, text: shot.endFramePrompt };
      return node;
    });
    setDocument(next);
    // Only switch documents when the scope changes; updating one node must not reload the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, scope, mode, ready]);

  function persistDocument() {
    const value = dirtyDocument.current;
    if (!value) return true;
    try {
      window.localStorage.setItem(storageKey(projectId, value.mode, value.scopeId), JSON.stringify({ ...value, updatedAt: new Date().toISOString() }));
      dirtyDocument.current = null;
      return true;
    } catch { setNotice("画布未保存，请检查浏览器存储空间"); return false; }
  }

  useLayoutEffect(() => {
    if (!document) return;
    dirtyDocument.current = document;
    const timer = window.setTimeout(persistDocument, 250);
    window.addEventListener("pagehide", persistDocument);
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide", persistDocument); };
  }, [document]);

  useLayoutEffect(() => () => { persistDocument(); }, [projectId, scope, mode]);

  useEffect(() => {
    if (!document || !canvasRef.current || centeredCanvasKey.current === `${document.mode}:${document.scopeId}`) return;
    const frame = window.requestAnimationFrame(() => {
      const stage = canvasRef.current;
      if (!stage || !document.nodes.length) return;
      const bounds = document.nodes.reduce((result, node) => {
        const nodeBounds = canvasNodeBounds(node);
        return { left: Math.min(result.left, nodeBounds.left), top: Math.min(result.top, nodeBounds.top), right: Math.max(result.right, nodeBounds.right), bottom: Math.max(result.bottom, nodeBounds.bottom) };
      }, { left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: Number.NEGATIVE_INFINITY, bottom: Number.NEGATIVE_INFINITY });
      setPan({ x: stage.clientWidth / 2 - ((bounds.left + bounds.right) / 2) * zoom, y: stage.clientHeight / 2 - ((bounds.top + bounds.bottom) / 2) * zoom });
      centeredCanvasKey.current = `${document.mode}:${document.scopeId}`;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [document?.mode, document?.scopeId, document?.nodes.length, zoom]);

  useEffect(() => {
    const handleModifiedWheel = (event: WheelEvent) => {
      const stage = canvasRef.current;
      const target = event.target instanceof Element ? event.target : null;
      const isOverCanvas = Boolean(stage && target && stage.contains(target));
      const isLocalScrollArea = Boolean(target?.closest("textarea, input, select, [contenteditable=\"true\"], .canvas-context-menu, .canvas-history-list"));
      const hasModifier = event.altKey || event.ctrlKey || event.metaKey;

      if (!hasModifier) {
        if (!isOverCanvas || isLocalScrollArea) return;

        event.preventDefault();
        event.stopPropagation();
      // 普通滚轮平移画布。按住修饰键时阻止浏览器页面缩放并仅缩放画布。
        setPan((current) => ({ x: current.x - event.deltaX, y: current.y - event.deltaY }));
        return;
      }

      // 按住修饰键时阻止浏览器页面缩放并仅在画布内缩放画布。
      event.preventDefault();
      event.stopPropagation();
      if (!stage || !isOverCanvas || isLocalScrollArea) return;

      const rect = stage.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const nextZoom = Math.max(0.35, Math.min(1.8, zoom * Math.pow(1.0015, -event.deltaY)));
      if (nextZoom === zoom) return;
      setPan((current) => zoomPanAtViewportPoint(point, current, zoom, nextZoom));
      setZoom(nextZoom);
    };

    window.document.addEventListener("wheel", handleModifiedWheel, { capture: true, passive: false });
    return () => window.document.removeEventListener("wheel", handleModifiedWheel, true);
  }, [zoom]);

  function flushProject(): Promise<boolean> {
    const draft = dirtyProject.current;
    if (!draft || !workspaceKey) return saving.current || Promise.resolve(true);
    dirtyProject.current = null;
    const local = canCache.current && cacheAutoProject(draft);
    const request = saveAutoProject(workspaceKey, draft).then(() => {
      setSaveError("");
      return true;
    }).catch((error) => {
      if (saving.current === request) {
        dirtyProject.current ??= draft;
        setSaveError(`${local ? "已保存在本机，服务器同步失败" : "未保存"}：${videoErrorMessage(error)}`);
      }
      return local;
    });
    saving.current = request;
    return request;
  }

  useEffect(() => {
    if (!project || !dirtyProject.current) return;
    const timer = window.setTimeout(() => void flushProject(), 650);
    return () => window.clearTimeout(timer);
  }, [project, workspaceKey]);

  useEffect(() => {
    if (!workspaceKey) return;
    const save = () => { void flushProject(); };
    window.addEventListener("pagehide", save);
    return () => { window.removeEventListener("pagehide", save); save(); };
  }, [workspaceKey]);

  async function backToStoryboard() {
    if (running || busy || !persistDocument() || !(await flushProject())) return;
    router.push(`/auto?workspace=${encodeURIComponent(workspaceKey)}&projectId=${encodeURIComponent(projectId)}&tab=storyboard`);
  }

  useEffect(() => {
    if (!project) return;
    void fetch(`/api/ai/canvas-agent?projectId=${encodeURIComponent(projectId)}&episodeId=auto`, { cache: "no-store" }).then((response) => response.json()).then((data) => { if (Array.isArray(data.messages)) setMessages(data.messages.map((item: Message) => ({ ...item, role: item.role === "user" ? "user" : "assistant" }))); }).catch(() => undefined);
  }, [projectId, project?.id]);

  useEffect(() => {
    if (!directorDeskOpen) return;

    const sendSession = () => {
      window.postMessage({ type: "storyai:director-desk-session", payload: { instanceId: `${projectId}:${targetShot?.id || ""}`, theme: "dark" } }, window.location.origin);
    };

    function handleDirectorDeskMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== window) return;
      const payload = event.data?.payload || {};
      if (event.data?.type === "storyai:director-desk-ready") {
        sendSession();
        return;
      }
      if (event.data?.type === "storyai:director-desk-close") {
        setDirectorDeskOpen(false);
        return;
      }
      if (event.data?.type !== "storyai:director-desk-captures-sent" || !Array.isArray(payload.captures)) return;

      void (async () => {
        if (!document || !targetShot) return;
        const referenceNodeId = document.nodes.find((node) => isReferenceVideoNode(node) && node.shotId === targetShot.id)?.id || createId();
        let bound = false;
        for (const capture of payload.captures.slice(0,9) as Array<{ dataUrl?: unknown; fileName?: unknown; blockingNote?: unknown }>) {
          const dataUrl = typeof capture.dataUrl === "string" ? capture.dataUrl.trim() : "";
          if (!dataUrl) continue;
          const fileName = typeof capture.fileName === "string" && capture.fileName.trim() ? capture.fileName.trim() : `director-desk-${createId()}.png`;
          const url = (await uploadDataUrlToCloud(dataUrl, fileName)) || dataUrl;
          if (documentRef.current?.scopeId !== document.scopeId || documentRef.current.mode !== document.mode) return;
          const note = typeof capture.blockingNote === "string" && capture.blockingNote.trim() ? capture.blockingNote.slice(0,1500) : fileName;
          if (!bound) {
            updateShot(targetShot.id, {directorFrame:{url,note}});
            bound = true;
          }
          const imageNodeId = createId();
          setDocument((current) => {
            if (!current || current.scopeId !== document.scopeId || current.mode !== document.mode) return current;
            const referenceNode = current.nodes.find((node) => node.id === referenceNodeId);
            const nextReferenceNode: CanvasNode = referenceNode || {
              id: referenceNodeId,
              kind: "video-generate",
              title: "参考生视频",
              x: 1160,
              y: 620,
              text: shotPrompt(targetShot),
              toolMode: "reference-to-video",
              generationMode: "reference-to-video",
              generationParameters: project ? canvasVideoSettings(project, targetShot.duration) : defaultCanvasGenerationParameters("reference-to-video"),
              shotId: targetShot.id,
            };
            const imageNode: CanvasNode = {
              id: imageNodeId,
              kind: "image",
              title: `导演台截图 · ${fileName.replace(/\.[^.]+$/, "")}`,
              x: 800,
              y: 620 + current.nodes.filter((node) => node.y >= 620).length * 18,
              url,
              text: note,
              toolMode: "director-desk-capture",
              shotId: targetShot.id,
            };
            const edgeExists = current.edges.some((edge) => edge.source === imageNodeId && edge.target === referenceNodeId);
            return {
              ...current,
              nodes: [...current.nodes, ...(referenceNode ? [] : [nextReferenceNode]), imageNode],
              edges: edgeExists ? current.edges : [...current.edges, { id: createId(), source: imageNodeId, target: referenceNodeId, sourcePort: "output", targetPort: "reference-image" }],
            };
          });
          setSelectedNodeId(imageNodeId);
          setSelectedNodeIds([imageNodeId]);
        }
        if (bound) setNotice("已将首个机位与站位绑定到当前分镜，截图已接入参考视频节点。可在分镜的版本 / 状态中解除。");
      })().catch(error => setNotice(videoErrorMessage(error, "导演台素材导入失败")));
    }

    window.addEventListener("message", handleDirectorDeskMessage);
    const sessionTimer = window.setTimeout(sendSession, 120);
    return () => {
      window.clearTimeout(sessionTimer);
      window.removeEventListener("message", handleDirectorDeskMessage);
    };
  }, [directorDeskOpen, document, projectId, targetShot]);

  const projectRef = useRef(project);
  projectRef.current = project;
  function updateShot(shotId: string, patch: Partial<AutoCanvasShot>) {
    const current = projectRef.current;
    if (!current || current.id !== projectId) return;
    const draft = { ...current, shots: current.shots.map((shot) => shot.id === shotId ? { ...shot, ...patch } : shot), updatedAt: new Date().toISOString() };
    dirtyProject.current = draft;
    projectRef.current = draft;
    if (canCache.current && patch.status) cacheAutoProject(draft);
    setProject(draft);
  }

  function updateNode(nodeId: string, patch: Partial<CanvasNode>) {
    if (running) return;
    const node = document?.nodes.find((item) => item.id === nodeId);
    setDocument((current) => {
      if (!current || current.mode !== document?.mode || current.scopeId !== document.scopeId) return current;
      const nodes = current.nodes.map((item) => item.id === nodeId ? { ...item, ...patch } : item);
      const edges = current.edges.filter((edge) => {
        const source = nodes.find((item) => item.id === edge.source);
        const target = nodes.find((item) => item.id === edge.target);
        return Boolean(source && target && canvasNodePort(source, edge.sourcePort || "output", "output") && canvasNodePort(target, edge.targetPort || "input", "input"));
      });
      return { ...current, nodes, edges };
    });
    if (node && typeof patch.text === "string") syncNodeText(node, patch.text);
  }

  function syncNodeText(node: CanvasNode, text: string) {
    if (!node.shotId) return;
    const nodeId = node.id;
    if (nodeId === "prompt-start" || nodeId.startsWith("scene-start-prompt-")) updateShot(node.shotId, { startFramePrompt: text });
    if (nodeId === "prompt-end" || nodeId.startsWith("scene-end-prompt-")) updateShot(node.shotId, { endFramePrompt: text });
    if (nodeId.startsWith("scene-video-prompt-") || nodeId === "video-prompt") updateShot(node.shotId, { prompt: text, videoPrompt: text });
    if (nodeId.startsWith("scene-camera-")) updateShot(node.shotId, { camera: text });
    if (nodeId.startsWith("scene-shot-")) updateShot(node.shotId, { story: text });
    if (nodeId === "source-shot") updateShot(node.shotId, { prompt: text, videoPrompt: text, startFramePrompt: undefined, endFramePrompt: undefined });
  }

  function applyHistoryEntry(entry: CanvasDocument) {
    if (!document || entry.scopeId !== document.scopeId || entry.mode !== document.mode) return;
    const currentNodes = new Map(document.nodes.map((node) => [node.id, node]));
    for (const node of entry.nodes) {
      if (node.kind === "text" && typeof node.text === "string" && node.text !== currentNodes.get(node.id)?.text) {
        syncNodeText(node, node.text);
      }
    }
    applyingHistoryRef.current = true;
    setDocument(entry);
  }

  function addNode(kind: CanvasNodeKind) {
    const title = kind === "text" ? "新的文本" : kind === "image" ? "上传图片" : kind === "video" ? "上传视频" : "新的节点";
    addToolNode({ label: title, kind, toolMode: kind });
  }

  function addToolNode(spec: CanvasToolSpec, position?: CanvasNodePosition) {
    if (!document || !targetShot) return;
    if (spec.kind === "output" && document.nodes.some((item) => item.kind === "output" && (mode === "scene" ? item.shotId === targetShot.id : true))) {
      setNotice(mode === "scene" ? "场景模式已列出当前场景的全部镜头结果。" : "单镜头模式只能保留一个镜头结果。");
      setContextMenu(null);
      return;
    }
    const generationMode = spec.generationMode || (spec.kind === "image-generate" || spec.kind === "video-generate" || spec.kind === "audio-generate" ? spec.toolMode as CanvasGenerationMode : undefined);
    const node: CanvasNode = { id: createId(), kind: spec.kind, title: spec.kind === "output" ? `镜头${targetShot.number}结果` : spec.label, toolMode: spec.toolMode, generationMode, generationParameters: generationMode ? (spec.kind === "video-generate" && project ? canvasVideoSettings(project, targetShot.duration) : defaultCanvasGenerationParameters(generationMode)) : undefined, x: position?.x ?? 320 + document.nodes.length * 18, y: position?.y ?? 100 + (document.nodes.length % 5) * 90, text: spec.kind === "text" ? "" : undefined, shotId: targetShot.id };
    const pending = pendingConnection;
    setDocument((current) => {
      if (!current) return current;
      let edges = current.edges;
      if (pending) {
        const connectedNode = current.nodes.find((item) => item.id === pending.nodeId);
        const connectedPort = connectedNode && canvasNodePort(connectedNode, pending.portId, pending.direction);
        const newPort = connectedPort && canvasNodePorts(node).find((item) => item.direction !== pending.direction && (item.type === connectedPort.type || item.type === "any" || connectedPort.type === "any"));
        if (connectedNode && connectedPort && newPort) {
          const source = pending.direction === "output" ? connectedNode : node;
          const target = pending.direction === "input" ? connectedNode : node;
          const sourcePort = pending.direction === "output" ? connectedPort : newPort;
          const targetPort = pending.direction === "input" ? connectedPort : newPort;
          edges = [...edges, { id: createId(), source: source.id, target: target.id, sourcePort: sourcePort.id, targetPort: targetPort.id, channel: "data" }];
        }
      }
      return { ...current, nodes: [...current.nodes, node], edges };
    });
    setPendingConnection(null);
    setSelectedNodeId(node.id);
    setSelectedNodeIds([node.id]);
    setContextMenu(null);
  }

  function selectNode(nodeId: string, event?: React.MouseEvent) {
    if (nodeDragMovedRef.current) {
      nodeDragMovedRef.current = false;
      return;
    }
    const modifier = Boolean(event?.ctrlKey || event?.metaKey);
    if (modifier) {
      const nextIds = selectedNodeIds.includes(nodeId) ? selectedNodeIds.filter((id) => id !== nodeId) : [...selectedNodeIds, nodeId];
      setSelectedNodeIds(nextIds);
      setSelectedNodeId(nextIds[0] || "");
      return;
    }
    if (event?.shiftKey) {
      const nextIds = selectedNodeIds.includes(nodeId) ? selectedNodeIds : [...selectedNodeIds, nodeId];
      setSelectedNodeIds(nextIds);
      setSelectedNodeId(nodeId);
      return;
    }
    setSelectedNodeId(nodeId);
    setSelectedNodeIds([nodeId]);
  }

  function removeEdge(edgeId: string) {
    setDocument((current) => current ? { ...current, edges: current.edges.filter((edge) => edge.id !== edgeId) } : current);
    setNotice("连线已删除。");
  }

  function connectNodes(sourceId: string, sourcePortId: string, targetId: string, targetPortId: string) {
    setDocument((current) => {
      if (!current) return current;
      const source = current.nodes.find((node) => node.id === sourceId);
      const target = current.nodes.find((node) => node.id === targetId);
      if (!source || !target) return current;
      const error = validateCanvasConnection(source, sourcePortId, target, targetPortId);
      if (error) { setNotice(error); return current; }
      const targetPort = canvasNodePort(target, targetPortId, "input");
      if (!targetPort?.multiple && current.edges.some((edge) => edge.target === targetId && (edge.targetPort || "input") === targetPortId)) {
        setNotice(`${targetPort?.label || "该输入点"}已经连接内容，请先删除原连线`);
        return current;
      }
      if (current.edges.some((edge) => edge.source === sourceId && edge.sourcePort === sourcePortId && edge.target === targetId && edge.targetPort === targetPortId)) return current;
      return { ...current, edges: [...current.edges, { id: createId(), source: sourceId, target: targetId, sourcePort: sourcePortId, targetPort: targetPortId, channel: canvasNodePort(source, sourcePortId, "output")?.channel }] };
    });
    setConnectingFrom(null);
  }

  function connectPortPair(first: { nodeId: string; portId: string; direction: CanvasPortDirection }, second: { nodeId: string; portId: string; direction: CanvasPortDirection }) {
    if (first.direction === second.direction) {
      setNotice("连线需要连接一个输入点和一个输出点。");
      return;
    }
    const output = first.direction === "output" ? first : second;
    const input = first.direction === "input" ? first : second;
    connectNodes(output.nodeId, output.portId, input.nodeId, input.portId);
  }

  function handlePortClick(nodeId: string, portId: string, direction: CanvasPortDirection) {
    if (connectionPointerRef.current) {
      connectionPointerRef.current = false;
      return;
    }
    setSelectedNodeId(nodeId);
    const current = { nodeId, portId, direction };
    if (connectingFrom) connectPortPair(connectingFrom, current);
    else setConnectingFrom(current);
  }


  function startDrag(event: PointerEvent<HTMLElement>, node: CanvasNode) {
    event.stopPropagation();
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, input, textarea, select, label, .canvas-port")) return;
    const point = canvasPoint(event);
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && selectedNodeIds.includes(node.id)) {
      const nextIds = selectedNodeIds.filter((id) => id !== node.id);
      setSelectedNodeIds(nextIds);
      setSelectedNodeId(nextIds[0] || "");
      return;
    }
    const selectedIds = event.shiftKey
      ? Array.from(new Set([...selectedNodeIds, node.id]))
      : selectedNodeIds.includes(node.id) ? selectedNodeIds : [node.id];
    const selectedNodes = document?.nodes.filter((item) => selectedIds.includes(item.id)) || [node];
    setSelectedNodeId(node.id);
    setSelectedNodeIds(selectedIds);
    nodeDragMovedRef.current = false;
    dragStartDocumentRef.current = document;
    setDragging({ startX: point.x, startY: point.y, nodes: Object.fromEntries(selectedNodes.map((item) => [item.id, { x: item.x, y: item.y }])) });
    canvasRef.current?.setPointerCapture(event.pointerId);
  }

  function canvasPoint(event: { clientX: number; clientY: number }) {
    const stage = canvasRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return viewportToWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top }, pan, zoom);
  }

  function distanceToCanvasEdge(point: { x: number; y: number }, edge: CanvasDocument["edges"][number]) {
    const source = document?.nodes.find((node) => node.id === edge.source);
    const target = document?.nodes.find((node) => node.id === edge.target);
    if (!source || !target) return Number.POSITIVE_INFINITY;
    const sourcePort = canvasNodePort(source, edge.sourcePort || "output", "output");
    const targetPort = canvasNodePort(target, edge.targetPort || "input", "input");
    const sourceSize = measuredNodeSize(source);
    const targetSize = measuredNodeSize(target);
    const start = { x: source.x + sourceSize.width, y: source.y + ((sourcePort?.top || 50) / 100) * sourceSize.height };
    const end = { x: target.x, y: target.y + ((targetPort?.top || 50) / 100) * targetSize.height };
    const controlStart = { x: start.x + 80, y: start.y };
    const controlEnd = { x: end.x - 80, y: end.y };
    let closest = Number.POSITIVE_INFINITY;
    let previous = start;
    for (let index = 1; index <= 32; index += 1) {
      const t = index / 32;
      const inverse = 1 - t;
      const current = {
        x: inverse ** 3 * start.x + 3 * inverse ** 2 * t * controlStart.x + 3 * inverse * t ** 2 * controlEnd.x + t ** 3 * end.x,
        y: inverse ** 3 * start.y + 3 * inverse ** 2 * t * controlStart.y + 3 * inverse * t ** 2 * controlEnd.y + t ** 3 * end.y,
      };
      const segmentX = current.x - previous.x;
      const segmentY = current.y - previous.y;
      const segmentLengthSquared = segmentX ** 2 + segmentY ** 2;
      const ratio = segmentLengthSquared ? Math.max(0, Math.min(1, ((point.x - previous.x) * segmentX + (point.y - previous.y) * segmentY) / segmentLengthSquared)) : 0;
      const nearestX = previous.x + ratio * segmentX;
      const nearestY = previous.y + ratio * segmentY;
      closest = Math.min(closest, Math.hypot(point.x - nearestX, point.y - nearestY));
      previous = current;
    }
    return closest;
  }

  function canvasEdgeAtPoint(point: { x: number; y: number }) {
    if (!document) return null;
    return document.edges.find((edge) => distanceToCanvasEdge(point, edge) <= 12 / zoom) || null;
  }

  function updateMarqueeSelection(selection: MarqueeState) {
    if (!document) return;
    const box = normalizeViewportRect({ left: selection.startX, top: selection.startY, right: selection.currentX, bottom: selection.currentY });
    const worldBox = viewportRectToWorld(box, pan, zoom);
    const hitIds = document.nodes.filter((node) => canvasBoundsOverlap(measuredNodeBounds(node), worldBox)).map((node) => node.id);
    const ids = selection.mode === "replace"
      ? hitIds
      : selection.mode === "add"
        ? Array.from(new Set([...selection.baseIds, ...hitIds]))
        : Array.from(new Set([...selection.baseIds.filter((id) => !hitIds.includes(id)), ...hitIds.filter((id) => !selection.baseIds.includes(id))]));
    setSelectedNodeIds(ids);
    setSelectedNodeId(ids[0] || "");
  }

  function startCanvasPointer(event: React.PointerEvent<HTMLDivElement>) {
    const stage = canvasRef.current;
    const target = event.target as HTMLElement;
    const port = target.closest<HTMLButtonElement>(".canvas-port");
    if (!stage) return;
    if (event.button === 0 && target.closest(".canvas-selection-bounds")) {
      const firstSelected = document?.nodes.find((node) => selectedNodeIds.includes(node.id));
      if (firstSelected) startDrag(event as unknown as PointerEvent<HTMLElement>, firstSelected);
      return;
    }
    if (event.button === 0 && !target.closest(".canvas-node, .canvas-tool-rail, .canvas-context-menu, button, input, select, textarea")) {
      const edge = canvasEdgeAtPoint(canvasPoint(event));
      if (edge) removeEdge(edge.id);
      if (edge) event.stopPropagation();
      if (edge) return;
    }
    if (port && event.button === 0) {
      const nodeId = port.dataset.nodeId;
      const portType = port.dataset.direction;
      const portId = port.dataset.portId || "output";
      if (!nodeId) return;
      event.preventDefault();
      const point = canvasPoint(event);
      setSelectedNodeId(nodeId);
      setSelectedNodeIds((current) => current.includes(nodeId) ? current : [nodeId]);
      connectionPointerRef.current = false;
      setConnectionDrag({ nodeId, portId, direction: portType === "input" ? "input" : "output", sourceId: nodeId, sourcePortId: portId, currentX: point.x, currentY: point.y, moved: false });
      stage.setPointerCapture(event.pointerId);
      return;
    }
    if (target.closest(".canvas-node, .canvas-tool-rail, .canvas-context-menu, .canvas-edge")) return;
    if (event.button === 2) {
      event.preventDefault();
      stage.setPointerCapture(event.pointerId);
      setContextMenu(null);
      panMovedRef.current = false;
      setPanning({ clientX: event.clientX, clientY: event.clientY, originX: pan.x, originY: pan.y });
      return;
    }
    if (event.button !== 0) return;
    setConnectingFrom(null);
    stage.setPointerCapture(event.pointerId);
    const rect = stage.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    setContextMenu(null);
    const mode = event.ctrlKey || event.metaKey ? "toggle" : event.shiftKey ? "add" : "replace";
    const baseIds = [...selectedNodeIds];
    if (mode === "replace") {
      setSelectedNodeIds([]);
      setSelectedNodeId("");
    }
    setMarquee({ startX: point.x, startY: point.y, currentX: point.x, currentY: point.y, baseIds, mode });
  }

  function moveCanvas(event: React.PointerEvent<HTMLDivElement>) {
    if (connectionDrag) {
      const point = canvasPoint(event);
      setConnectionDrag((current) => current ? { ...current, currentX: point.x, currentY: point.y, moved: current.moved || Math.hypot(point.x - current.currentX, point.y - current.currentY) > 2 } : current);
      return;
    }
    if (panning && canvasRef.current) {
      const nextX = panning.originX + event.clientX - panning.clientX;
      const nextY = panning.originY + event.clientY - panning.clientY;
      if (Math.abs(nextX - panning.originX) > 2 || Math.abs(nextY - panning.originY) > 2) panMovedRef.current = true;
      setPan({ x: nextX, y: nextY });
      return;
    }
    if (marquee) {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = { ...marquee, currentX: event.clientX - rect.left, currentY: event.clientY - rect.top };
      setMarquee(next);
      updateMarqueeSelection(next);
      return;
    }
    moveDrag(event);
  }

  function finishCanvasPointer(event?: React.PointerEvent<HTMLDivElement>) {
    // 画布使用 Pointer Capture，离开视口不能中断 UE 式拖拽。
    if (event?.type === "pointerleave") return;
    if (connectionDrag && event) {
      const target = window.document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".canvas-port");
      const targetId = target?.dataset.nodeId;
      const targetPortId = target?.dataset.portId || "input";
      const targetDirection = target?.dataset.direction === "output" ? "output" : "input";
      if (event.type === "pointercancel") {
        setConnectingFrom(null);
      } else if (targetId) {
        connectionPointerRef.current = true;
        if (targetId === connectionDrag.nodeId && targetPortId === connectionDrag.portId && !connectionDrag.moved) {
          const port = { nodeId: targetId, portId: targetPortId, direction: connectionDrag.direction };
          if (connectingFrom && connectingFrom.direction !== port.direction) connectPortPair(connectingFrom, port);
          else setConnectingFrom(connectingFrom?.nodeId === port.nodeId && connectingFrom.portId === port.portId ? null : port);
        } else {
          connectPortPair(
            { nodeId: connectionDrag.nodeId, portId: connectionDrag.portId, direction: connectionDrag.direction },
            { nodeId: targetId, portId: targetPortId, direction: targetDirection },
          );
        }
      } else if (connectionDrag.moved) {
        connectionPointerRef.current = true;
        setConnectingFrom(null);
        const rect = canvasRef.current?.getBoundingClientRect();
        if (rect) {
          const point = canvasPoint(event);
          setPendingConnection({ nodeId: connectionDrag.nodeId, portId: connectionDrag.portId, direction: connectionDrag.direction });
          setContextMenu({ x: event.clientX, y: event.clientY, canvasX: Math.max(20, point.x), canvasY: Math.max(20, point.y) });
        }
      } else {
        connectionPointerRef.current = true;
      }
      setConnectionDrag(null);
    }
    if (event && canvasRef.current?.hasPointerCapture(event.pointerId)) canvasRef.current.releasePointerCapture(event.pointerId);
    setDragging(null);
    dragStartDocumentRef.current = null;
    nodeDragMovedRef.current = false;
    setPanning(null);
    if (marquee) {
      const moved = Math.hypot(marquee.currentX - marquee.startX, marquee.currentY - marquee.startY) > 3;
      if (!moved && marquee.mode === "replace") {
        setSelectedNodeIds([]);
        setSelectedNodeId("");
      }
    }
    setMarquee(null);
  }

  function handleCanvasContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    if (panMovedRef.current) {
      panMovedRef.current = false;
      return;
    }
    const point = canvasPoint(event);
    setPendingConnection(null);
    setOpenGenerationSubmenu(null);
    setContextMenu({ x: event.clientX, y: event.clientY, canvasX: Math.max(20, point.x), canvasY: Math.max(20, point.y) });
    setPanning(null);
  }

  function moveDrag(event: { clientX: number; clientY: number }) {
    if (!dragging || !canvasRef.current || !document) return;
    const point = canvasPoint(event);
    const dx = point.x - dragging.startX;
    const dy = point.y - dragging.startY;
    if (Math.hypot(dx, dy) <= 3) return;

    if (!nodeDragMovedRef.current) {
      nodeDragMovedRef.current = true;
      // 拖拽只记录一次起点快照。移动过程中的每一帧不进入撤销栈。
      const startDocument = dragStartDocumentRef.current;
      if (startDocument) historyPastRef.current = [...historyPastRef.current.slice(-39), startDocument];
      historyFutureRef.current = [];
    }

    const nextDocument = {
      ...document,
      nodes: document.nodes.map((node) => {
        const origin = dragging.nodes[node.id];
        // 世界坐标不设置边界。节点可以自由移动到画布任意方向。
        return origin ? { ...node, x: origin.x + dx, y: origin.y + dy } : node;
      }),
    };
    draggedDocumentsRef.current.add(nextDocument);
    setDocument(nextDocument);
  }

  function connectionPath(nodeId: string, portId: string, targetX: number, targetY: number) {
    const node = document?.nodes.find((item) => item.id === nodeId);
    if (!node) return "";
    const direction = connectionDrag?.direction || "output";
    const port = canvasNodePort(node, portId, direction);
    const size = measuredNodeSize(node);
    const y = node.y + ((port?.top || 50) / 100) * size.height;
    const x = direction === "output" ? node.x + size.width : node.x;
    if (direction === "output") return `M ${x} ${y} C ${x + 80} ${y}, ${targetX - 80} ${targetY}, ${targetX} ${targetY}`;
    return `M ${targetX} ${targetY} C ${targetX + 80} ${targetY}, ${x - 80} ${y}, ${x} ${y}`;
  }

  async function runJob(action: (signal: AbortSignal) => Promise<unknown>) {
    if (activeJob.current) return;
    const controller = new AbortController();
    activeJob.current = controller;
    setRunning(true);
    try { await action(controller.signal); }
    catch (error) { if (!controller.signal.aborted) setNotice(videoErrorMessage(error, "生成失败，请重试")); }
    finally { activeJob.current = null; setCanPause(false); setRunning(false); }
  }

  async function generatePrompts() {
    if (!project || !scopedShots.length) return;
    setNotice("正在统一生成当前镜头提示词...");
    const response = await fetch("/api/ai/canvas-prompts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shots: scopedShots.map((shot) => ({ shotId: shot.id, base: `${shot.story || shot.prompt || ""}\n场景：${scenes.find((scene) => scene.id === shot.sceneId)?.name || "未命名场景"}\n角色：${shot.characterIds.map((id) => characters.find((item) => item.id === id)?.name || "").filter(Boolean).join("、")}` })), stylePrompt: project.visualMode === "anime" ? "二维动画风格" : "电影化写实风格" }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(data.prompts)) { setNotice(data.error || "提示词生成失败"); return; }
    for (const item of data.prompts) updateShot(item.shotId, { startFramePrompt: item.startFramePrompt, endFramePrompt: item.endFramePrompt, prompt: item.videoPrompt, videoPrompt: item.videoPrompt, actionPrompt: item.actionPrompt, promptGeneratedAt: new Date().toISOString() });
    const promptsByShot = new Map<string, { startFramePrompt?: string; endFramePrompt?: string; videoPrompt?: string }>(data.prompts.map((item: { shotId: string; startFramePrompt?: string; endFramePrompt?: string; videoPrompt?: string }) => [item.shotId, item]));
    setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => {
      const prompt = node.shotId ? promptsByShot.get(node.shotId) : undefined;
      if (!prompt) return node;
      if (node.id === "prompt-start" || node.id.startsWith("scene-start-prompt-")) return { ...node, text: prompt.startFramePrompt || node.text };
      if (node.id === "prompt-end" || node.id.startsWith("scene-end-prompt-")) return { ...node, text: prompt.endFramePrompt || node.text };
      if (node.id === "video-prompt" || node.id === "source-shot" || node.id.startsWith("scene-video-prompt-")) return { ...node, text: prompt.videoPrompt || node.text };
      return node;
    }) } : current);
    setNotice(`已生成 ${data.prompts.length} 个镜头的首尾帧与视频提示词。`);
  }

  async function runCanvas(signal: AbortSignal) {
    if (!document || !project) return;
    const resultShots = project.shots.filter(item => item.status === "processing" && item.taskId);
    if (resultShots.length) throw new Error("有未完成任务，请先继续查询，避免重复提交");
    const plan = planCanvas(document, selectedNodeIds);
    if (!plan.length) { setNotice("所选流程已有结果。要重拍，请点击节点内的生成按钮。"); return; }
    if (!window.confirm(`将依次运行 ${plan.length} 个节点，复用已有结果。模型调用可能产生费用，是否继续？\n${plan.map(n=>n.title).join(" → ").slice(0,420)}`)) return;
    setCanPause(true);
    try {
      await executeCanvas(document, plan, signal, async (node, graph, index) => {
        setNotice(`画布执行 ${index+1}/${plan.length} · ${node.title}`);
        if (node.kind === "image-generate") return generateFrame(node.frameType === "endFrame" ? "endFrame" : "startFrame", node.id, graph);
        if (node.kind === "audio-generate") return generateAudio(node.id, graph);
        return generateVideo(signal, node.id, graph);
      });
      setNotice(`画布执行完成，共 ${plan.length} 个节点`);
    } catch (error) {
      if (signal.aborted) setNotice("已停止后续节点，可复用已生成的结果");
      else throw error;
    }
  }

  async function generateFrame(frameType: "startFrame" | "endFrame", nodeId?: string, graph = document) {
    if (!project || !targetShot) return;
    nodeId ??= mode === "scene" ? sceneNodeId(targetShot.id, frameType === "startFrame" ? "generate-start" : "generate-end") : frameType === "startFrame" ? "generate-start" : "generate-end";
    const imageNode = graph?.nodes.find((node) => node.id === nodeId);
    if (!imageNode) { setNotice("请先选择图片生成节点"); return; }
    const shotForNode = shots.find((shot) => shot.id === imageNode?.shotId) || targetShot;
    const imageMode = imageNode?.generationMode || (imageNode?.toolMode as CanvasGenerationMode | undefined) || "text-to-image";
    const connectedEdges = graph?.edges.filter((edge) => edge.target === nodeId) || [];
    const connectedNodes = connectedEdges.map((edge) => graph?.nodes.find((node) => node.id === edge.source)).filter((node): node is CanvasNode => Boolean(node));
    const scene = scenes.find((item) => item.id === shotForNode.sceneId);
    const connectedTextNode = connectedNodes.find((node) => node.kind === "text");
    const connectedText = connectedTextNode?.text?.trim();
    const connectedRefs = connectedNodes.filter((node) => (node.kind === "image" || node.kind === "image-generate") && node.url).map((node) => node.url as string);
    const fallbackRefs = [scene?.image, ...shotForNode.characterIds.map((id) => characters.find((item) => item.id === id)?.image)].filter((url): url is string => Boolean(url && !url.startsWith("/styles/")));
    const refs = connectedRefs.length ? connectedRefs : (imageNode?.frameType ? fallbackRefs : []);
    if ((imageMode === "image-to-image" || imageMode === "multi-image" || imageMode === "style-transfer") && !refs.length) { setNotice("当前图片函数需要至少一个图片输入，请先连接图片节点。"); return; }
    const framePrompt = frameType === "startFrame" ? shotForNode.startFramePrompt : shotForNode.endFramePrompt;
    const useFramePrompt = imageNode.frameType && connectedTextNode?.id === "source-shot" && connectedText === shotForNode.videoPrompt?.trim();
    const prompt = (useFramePrompt && framePrompt) || connectedText || framePrompt || shotPrompt(shotForNode);
    setNotice(`正在生成${imageNode?.title || (frameType === "startFrame" ? "首帧图片" : "尾帧图片")}...`);
    const result = await fetchGeneratedImageWithJimengPoll({ kind: "shot", name: `镜头${shotForNode.number}`, description: [prompt, sceneStatePrompt(shots, shotForNode)].filter(Boolean).join("\n"), sceneName: scene?.name, characterNames: shotForNode.characterIds.map((id) => characters.find((item) => item.id === id)?.name || "").filter(Boolean), shotType: frameType === "startFrame" ? "首帧" : "尾帧", useImageToImage: imageMode !== "text-to-image" || refs.length > 0, referenceImageUrls: refs, aspectRatio: imageNode?.generationParameters?.aspectRatio, resolution: imageNode?.generationParameters?.resolution });
    if (!result.imageUrl) throw new Error(result.error || "图片生成失败");
    const imageUrl = result.imageUrl;
    if (imageNode?.frameType || nodeId === "generate-start" || nodeId === "generate-end") updateShot(shotForNode.id, frameType === "startFrame" ? { startFrameUrl: imageUrl } : { endFrameUrl: imageUrl });
    setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => node.id === (nodeId || (frameType === "startFrame" ? "generate-start" : "generate-end")) ? { ...node, url: imageUrl } : node) } : current);
    setNotice("图片已生成，并回写到当前图片节点。");
    return imageUrl;
  }

  async function generateVideo(signal: AbortSignal, nodeId?: string, graph = document) {
    if (!graph || !project || !targetShot) return;
    nodeId ??= mode === "scene" ? sceneNodeId(targetShot.id, "generate-video") : "generate-video";
    const node = graph.nodes.find((item) => item.id === nodeId);
    if (node?.kind === "audio-generate") return generateAudio(node.id);
    if (node?.kind !== "video-generate") throw new Error("请先选择视频生成节点");
    const shot = projectRef.current?.shots.find((item) => item.id === node.shotId) || targetShot;
    let taskId = shot.status === "processing" ? shot.taskId : undefined;
    let provider = shot.provider || project.model;
    const outputNodeId = taskId ? shot.videoNodeId : node.id;
    try {
      let url: string | undefined;
      if (!taskId) {
        const request = await canvasVideoRequest(graph, node, shot, project);
        provider = request.model;
        signal.throwIfAborted();
        setNotice("正在提交视频任务…");
        const response = await fetch(videoSubmitEndpoint(provider), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request.body), signal,
        });
        const data = await parseVideoApiResponse(response);
        if (!response.ok || !data.ok) throw new Error(data.error || "视频提交失败");
        url = data.status === "ready" ? data.videoUrl : undefined;
        if (!url) {
          taskId = data.taskId;
          if (!taskId) throw new Error("未返回任务编号，请确认是否已接单再重试");
          updateShot(shot.id, { status: "processing", taskId, provider, taskStartedAt: Date.now(), videoNodeId: node.id, error: "" });
          void flushProject();
        }
      }
      if (taskId) {
        setCanPause(true);
        setNotice("视频生成中，可暂停查询并稍后继续");
        url = await waitForVideo({ provider, taskId, signal, deadline: Date.now() + VIDEO_POLL_WINDOW });
      }
      signal.throwIfAborted();
      if (!url) throw new Error("任务未返回视频");
      updateShot(shot.id, replaceVideo(shot, url, provider, createId()));
      setDocument((current) => current ? { ...current, nodes: current.nodes.map((item) =>
        item.id === outputNodeId || (item.kind === "output" && item.shotId === shot.id) ? { ...item, url } : item) } : current);
      setNotice(`第 ${shot.number} 镜视频已生成`);
      return url;
    } catch (error) {
      if (signal.aborted) { setNotice("已暂停查询，任务仍保留"); return; }
      if (taskId) updateShot(shot.id, videoFailurePatch(shot, error));
      throw error;
    }
  }

  async function generateAudio(nodeId: string, graph = document) {
    if (!targetShot || !graph) return;
    const audioNode = graph.nodes.find((node) => node.id === nodeId);
    const shotForNode = shots.find((shot) => shot.id === audioNode?.shotId) || targetShot;
    if (audioNode?.generationMode === "video-to-audio") throw new Error("暂不支持从视频提取音频，请改用文本配音");
    const inputText = graph.edges.filter((edge) => edge.target === nodeId && edge.targetPort === "prompt").map((edge) => graph.nodes.find((node) => node.id === edge.source)?.text?.trim()).find(Boolean) || audioNode?.text?.trim() || shotForNode.story || shotForNode.prompt || "";
    if (!inputText) { setNotice("生成音频需要连接文本节点。"); return; }
    setNotice("正在生成音频...");
    const response = await fetch("/api/auto/audio/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: inputText, language: project?.audioLanguage || "zh-CN" }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || "音频生成失败");
    let audioUrl = typeof data.audioUrl === "string" ? data.audioUrl : "";
    if (!audioUrl && data.status === "queued" && typeof data.taskId === "string") {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        const resultResponse = await fetch("/api/auto/audio/tts/result", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: data.taskId }) });
        const result = await resultResponse.json().catch(() => ({}));
        if (result.status === "failed") throw new Error(result.error || "音频生成失败");
        if (typeof result.audioUrl === "string" && result.audioUrl) { audioUrl = result.audioUrl; break; }
      }
    }
    if (!audioUrl) { setNotice("音频仍在云端排队，可稍后返回画布查看。"); return; }
    updateShot(shotForNode.id, { audioUrl });
    setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => node.id === nodeId ? { ...node, url: audioUrl } : node) } : current);
    setNotice("音频已生成，并回写到当前音频节点。");
    return audioUrl;
  }

  async function executeAction(action: Action) {
    if (action.type === "generate_frame") return runJob(() => generateFrame(action.frameType || "startFrame", action.nodeId));
    if (action.type === "generate_video") return runJob((signal) => generateVideo(signal, action.nodeId));
    if (action.type === "generate_audio" && action.nodeId) return runJob(() => generateAudio(action.nodeId!));
    if (action.type === "add_text") return addNode("text");
    if (action.type === "update_node" && action.nodeId) updateNode(action.nodeId, { text: action.text });
  }

  async function sendMessage() {
    const message = input.trim();
    if (!message || busy || running || !document || !targetShot) return;
    setInput("");
    const userMessage: Message = { id: createId(), role: "user", content: message, createdAt: new Date().toISOString() };
    setMessages((current) => [...current, userMessage]);
    setBusy(true);
    try {
      const response = await fetch("/api/ai/canvas-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, episodeId: "auto", scopeKey: `${mode}:${targetShot.id}`, message, history: [...messages, userMessage].slice(-20), context: { mode, targetShotId: targetShot.id, targetSceneId: targetShot.sceneId, nodes: document.nodes, shots: scopedShots.map((shot) => ({ id: shot.id, order: shot.number, scriptLine: shot.story || shot.prompt, sceneId: shot.sceneId, characterIds: shot.characterIds, durationMs: shot.duration * 1000 })) } }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Agent 请求失败");
      setMessages((current) => [...current, { id: createId(), role: "assistant", content: String(data.answer || "已完成分析。"), createdAt: new Date().toISOString() }]);
      const actions = Array.isArray(data.actions) ? data.actions as Action[] : [];
      const risky = actions.find((action) => action.type === "generate_frame" || action.type === "generate_video" || action.type === "generate_audio");
      if (risky) setPendingAction(risky); else for (const action of actions) await executeAction(action);
    } catch (error) {
      setMessages((current) => [...current, { id: createId(), role: "assistant", content: error instanceof Error ? error.message : "Agent 请求失败", createdAt: new Date().toISOString() }]);
    } finally {
      setBusy(false);
    }
  }

  const gridSize = 28 * zoom;
  const majorGridSize = gridSize * 4;
  const minorGridAlpha = Math.min(0.14, 0.025 + Math.max(0, zoom - 0.35) * 0.14);

  if (loadingError) return <div className="canvas-page-loading" role="alert">{loadingError}
    <button type="button" onClick={() => setRetryLoad((value) => value + 1)}>重试</button>
    <button type="button" onClick={() => void backToStoryboard()}>返回分镜</button>
  </div>;
  if (!ready || !project || !document || !targetShot) return <div className="canvas-page-loading">正在打开镜界工作台...</div>;
  return (
    <div className="canvas-page auto-canvas-page">
      <header className="canvas-topbar"><div className="canvas-title"><button type="button" className="canvas-back" disabled={busy || running} onClick={() => void backToStoryboard()} aria-label="返回 Auto 分镜">←</button><div><strong>镜界工作台</strong><span>{project.title} / Auto 分镜</span></div></div><div className="canvas-toolbar"><div className="canvas-segment"><button type="button" className={mode === "shot" ? "is-active" : ""} disabled={busy || running} onClick={() => { if (mode !== "shot" && persistDocument()) setMode("shot"); }}>单镜头</button><button type="button" className={mode === "scene" ? "is-active" : ""} disabled={busy || running} onClick={() => { if (mode !== "scene" && persistDocument()) setMode("scene"); }}>场景合并</button></div><select disabled={busy || running} value={targetShot.sceneNo} onChange={(event) => { const nextShot = shots.filter((shot) => shot.sceneNo === event.target.value).slice().sort((left, right) => left.number - right.number)[0]; if (nextShot && persistDocument()) setTargetShotId(nextShot.id); }} aria-label="选择场次">{sceneNumbers.map((sceneNo) => <option key={sceneNo} value={sceneNo}>场次 {sceneNo}</option>)}</select><select value={targetShot.id} disabled={busy || running || mode === "scene"} className={mode === "scene" ? "canvas-shot-select is-disabled" : "canvas-shot-select"} onChange={(event) => { if (persistDocument()) setTargetShotId(event.target.value); }} aria-label="选择镜头">{shotsInSelectedScene.map((shot) => <option key={shot.id} value={shot.id}>镜头 {shotNumberById.get(shot.id) || shot.shotIndex || 1}</option>)}</select><button type="button" disabled={running || busy} onClick={() => void runJob(generatePrompts)}>统一生成提示词</button><button type="button" disabled={running || busy} onClick={() => void runJob(runCanvas)} title="按连线执行，复用已有结果；选择生成节点可只运行该分支">{selectedNodeIds.some(id=>document.nodes.some(n=>n.id===id && (n.kind.endsWith("-generate") || n.kind==="output"))) ? "运行所选分支" : "运行画布"}</button><button type="button" className={directorDeskOpen ? "is-active" : ""} onClick={() => setDirectorDeskOpen((current) => !current)} title="打开 3D 导演台"><Box size={15} aria-hidden="true" />3D导演台</button><div className="canvas-zoom-control"><button type="button" onClick={() => setZoom((value) => Math.max(0.35, value - 0.1))} aria-label="缩小画布">−</button><span>{Math.round(zoom * 100)}%</span><button type="button" onClick={() => setZoom((value) => Math.min(1.8, value + 0.1))} aria-label="放大画布">＋</button></div></div></header>
      {directorDeskOpen && <div className="director-desk-overlay"><DirectorDeskEmbed /></div>}
      <main className="canvas-layout"><section className="canvas-stage-shell"><div className="canvas-stage-head"><div><span className="canvas-eyebrow">AUTO / {mode === "scene" ? "SCENE" : "SHOT"}</span><h1>{mode === "scene" ? `${targetScene?.name || "当前场景"} · 合并编辑` : `镜头 ${targetShot.number} · 精细编辑`}</h1></div><div className="canvas-status" role="status">{saveError && <button type="button" onClick={() => void flushProject()}>{saveError} · 重试</button>}{canPause && <button type="button" onClick={() => activeJob.current?.abort()}>暂停查询</button>}{notice || (connectingFrom ? "已选择输出点，请拖到另一个节点的输入点完成连线" : "右键拖动画布，左键框选对象，Ctrl + 滚轮缩放")}</div></div><div ref={canvasRef} className="canvas-stage" style={{ backgroundImage: `linear-gradient(rgba(95, 133, 160, ${minorGridAlpha}) 1px, transparent 1px), linear-gradient(90deg, rgba(95, 133, 160, ${minorGridAlpha}) 1px, transparent 1px), linear-gradient(rgba(95, 133, 160, .2) 1px, transparent 1px), linear-gradient(90deg, rgba(95, 133, 160, .2) 1px, transparent 1px)`, backgroundSize: `${gridSize}px ${gridSize}px, ${gridSize}px ${gridSize}px, ${majorGridSize}px ${majorGridSize}px, ${majorGridSize}px ${majorGridSize}px`, backgroundPosition: `${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px` }} onPointerDown={startCanvasPointer} onPointerMove={moveCanvas} onPointerUp={finishCanvasPointer} onPointerCancel={finishCanvasPointer} onPointerLeave={finishCanvasPointer} onContextMenu={handleCanvasContextMenu}><CanvasToolRail activeMenu={activeToolMenu} onToggleMenu={setActiveToolMenu} onAddNode={addToolNode} /><div className="canvas-grid" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "0 0" }}><svg className="canvas-edges" width="3200" height="2200">{document.edges.map((edge) => { const source = document.nodes.find((node) => node.id === edge.source); const target = document.nodes.find((node) => node.id === edge.target); if (!source || !target) return null; const sourcePort = canvasNodePort(source, edge.sourcePort || "output", "output"); const targetPort = canvasNodePort(target, edge.targetPort || "input", "input"); const sourceY = source.y + ((sourcePort?.top || 50) / 100) * 150; const targetY = target.y + ((targetPort?.top || 50) / 100) * 150; return <path key={edge.id} d={`M ${source.x + 220} ${sourceY} C ${source.x + 300} ${sourceY}, ${target.x - 80} ${targetY}, ${target.x} ${targetY}`} />; })}{connectionDrag && <path className="canvas-connection-preview" d={connectionPath(connectionDrag.sourceId, connectionDrag.sourcePortId, connectionDrag.currentX, connectionDrag.currentY)} />}</svg>{document.nodes.map((node) => <AutoCanvasNodeView key={node.id} node={node} selected={selectedNodeIds.includes(node.id)} historyUrls={document.nodes.filter((item) => item.url && ((node.kind === "image" && (item.kind === "image" || item.kind === "image-generate")) || (node.kind === "video" && (item.kind === "video" || item.kind === "video-generate" || item.kind === "output")))).map((item) => item.url as string)} onSelect={(id) => { setSelectedNodeId(id); setSelectedNodeIds([id]); }} onPortClick={handlePortClick} onDragStart={startDrag} onChange={updateNode} running={running} pending={shots.some((item) => item.id === (node.shotId || targetShot.id) && item.status === "processing" && item.taskId)} onGenerateFrame={(frameType, id) => void runJob(() => generateFrame(frameType, id))} onGenerateVideo={(id) => void runJob((signal) => generateVideo(signal, id))} onRemove={(nodeId) => setDocument((current) => current ? { ...current, nodes: current.nodes.filter((item) => item.id !== nodeId), edges: current.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId) } : current)} />)}</div>{selectionBounds && <div className="canvas-selection-bounds" style={selectionBounds} />}{marquee && <div className="canvas-marquee" style={{ left: Math.min(marquee.startX, marquee.currentX), top: Math.min(marquee.startY, marquee.currentY), width: Math.abs(marquee.startX - marquee.currentX), height: Math.abs(marquee.currentY - marquee.startY) }} />}{contextMenu && <div className={`canvas-context-menu canvas-context-menu-rich ${contextMenu.x > window.innerWidth - 440 ? "opens-left" : ""}`} style={{ left: contextMenu.x, top: contextMenu.y }} ref={contextMenuRef} onPointerDown={(event) => event.stopPropagation()}><strong>添加节点</strong>{(["video", "image", "audio"] as const).map((category) => <div className={`canvas-context-submenu ${openGenerationSubmenu === category ? "is-open" : ""}`} key={category} onMouseEnter={() => setOpenGenerationSubmenu(category)} onMouseLeave={() => setOpenGenerationSubmenu((current) => current === category ? null : current)}><button type="button" className="canvas-context-submenu-trigger" aria-haspopup="true" aria-expanded={openGenerationSubmenu === category} onClick={() => setOpenGenerationSubmenu(category)}><span>{category === "video" ? "生成视频" : category === "image" ? "生成图片" : "生成音频"}</span><span className="canvas-context-submenu-arrow" aria-hidden="true">›</span></button><div className="canvas-context-submenu-panel">{generationModesForCategory(category).map((generationMode) => <button type="button" key={generationMode} onClick={() => { addToolNode(generationToolSpec(category, generationMode), { x: contextMenu.canvasX, y: contextMenu.canvasY }); setOpenGenerationSubmenu(null); }}>{CANVAS_GENERATION_MODE_LABELS[generationMode]}</button>)}</div></div>)}<div className="canvas-context-group"><span>输入 / 输出</span><button type="button" onClick={() => addToolNode({ label: "文本节点", kind: "text", toolMode: "text-input" }, { x: contextMenu.canvasX, y: contextMenu.canvasY })}>插入文本</button><button type="button" onClick={() => addToolNode({ label: "图片节点", kind: "image", toolMode: "image-reference" }, { x: contextMenu.canvasX, y: contextMenu.canvasY })}>插入图片</button><button type="button" onClick={() => addToolNode({ label: "视频节点", kind: "video", toolMode: "video-reference" }, { x: contextMenu.canvasX, y: contextMenu.canvasY })}>插入视频</button><button type="button" onClick={() => addToolNode({ label: "镜头结果", kind: "output", toolMode: "output" }, { x: contextMenu.canvasX, y: contextMenu.canvasY })}>镜头结果</button></div></div>}</div></section><aside className="canvas-agent"><div className="canvas-agent-head"><div><strong>镜界 Agent</strong><span>{mode === "scene" ? "正在关注当前场景" : `正在关注镜头 ${targetShot.number}`}</span></div><span className="agent-online">在线</span></div><div className="canvas-agent-messages">{!messages.length && <div className="canvas-agent-empty">可以让我重写首尾帧提示词、补充动作连续性，或生成当前镜头的图片和视频。</div>}{messages.map((message) => <div key={message.id} className={`canvas-message ${message.role}`}><div>{message.content}</div></div>)}{busy && <div className="canvas-message assistant"><div className="agent-typing">正在分析当前画布...</div></div>}{pendingAction && <div className="canvas-confirm"><strong>需要确认生成操作</strong><p>{pendingAction.summary || "执行当前镜头生成操作"}</p><div><button type="button" onClick={() => setPendingAction(null)}>取消</button><button type="button" className="agent-confirm" onClick={async () => { const action = pendingAction; setPendingAction(null); await executeAction(action); }}>确认执行</button></div></div>}</div><div className="canvas-agent-compose"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder="描述你想修改的镜头内容..." rows={3} /><button type="button" onClick={() => void sendMessage()} disabled={busy || !input.trim()} aria-label="发送">↑</button></div></aside></main>
    </div>
  );
}

function compactAutoPortLabel(label: string) {
  const compact = label.replace(/^参考/, "").replace(/^输入/, "").replace(/输入$/, "").replace(/输出$/, "");
  return compact || "数据";
}

function AutoCanvasNodeView({ node, selected, running, pending, historyUrls, onSelect, onPortClick, onDragStart, onChange, onGenerateFrame, onGenerateVideo, onRemove }: { node: CanvasNode; selected: boolean; running: boolean; pending: boolean; historyUrls: string[]; onSelect: (id: string, event?: React.MouseEvent) => void; onPortClick: (id: string, portId: string, direction: CanvasPortDirection) => void; onDragStart: (event: PointerEvent<HTMLElement>, node: CanvasNode) => void; onChange: (id: string, patch: Partial<CanvasNode>) => void; onGenerateFrame: (frameType: "startFrame" | "endFrame", nodeId?: string) => void; onGenerateVideo: (nodeId?: string) => void; onRemove: (id: string) => void }) {
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.currentTarget.value = "";
    try { onChange(node.id, { url: await readFileAsCloudUrl(file, `canvas_${node.id}`) }); }
    catch (error) { setUploadError(videoErrorMessage(error, "素材上传失败")); }
  };
  const [uploadError, setUploadError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const category = generationCategoryForNode(node);
  const mode = node.generationMode || (node.toolMode as CanvasGenerationMode | undefined);
  const parameters = node.generationParameters || (mode ? defaultCanvasGenerationParameters(mode) : undefined);
  const resolutions = parameters?.model === "h3" ? ["standard", "high"]
    : parameters?.model === "seedance-mini" ? ["720p"]
    : parameters?.model === "seedance-pro" ? ["720p", "1080p"]
    : parameters?.aspectRatio === "1:1" && parameters?.model === "autodl-h3" ? ["480p", "768p"] : ["480p", "768p", "1080p"];
  const updateParameters = (patch: Partial<NonNullable<CanvasNode["generationParameters"]>>) => onChange(node.id, { generationParameters: { ...(parameters || defaultCanvasGenerationParameters(mode || "text-to-image")), ...patch } });
  return <article className={`canvas-node node-${node.kind} ${selected ? "is-selected" : ""}`} data-node-id={node.id} style={{ left: node.x, top: node.y }} onPointerDown={(event) => { if (event.button === 0 && !(event.target as HTMLElement).closest("button, input, textarea, select, label, .canvas-port")) onDragStart(event, node); }}>
    {canvasNodePorts(node).map((port) => <button key={port.id} type="button" className={`canvas-port canvas-port-${port.direction} canvas-port-${port.id} canvas-port-type-${port.type}`} style={{ top: `${port.top}%` }} data-node-id={node.id} data-port-id={port.id} data-direction={port.direction} onClick={(event) => { event.stopPropagation(); onPortClick(node.id, port.id, port.direction); }} aria-label={`${port.direction === "input" ? "输入" : "输出"}${port.label}`} title={`${port.direction === "input" ? "输入" : "输出"}${port.label}`}><span className="canvas-port-label">{compactAutoPortLabel(port.label)}</span></button>)}
     {uploadError && !node.url && <small role="alert">{uploadError}</small>}
     <div className="canvas-node-head"><span>{node.title}</span><button type="button" onClick={() => onRemove(node.id)} aria-label="删除节点">×</button></div>
    {node.kind === "text" && <textarea value={node.text || ""} onChange={(event) => onChange(node.id, { text: event.target.value })} placeholder="输入文本，可连接到任意文本输入点" />}
    {node.kind === "image" && (node.url ? <img src={node.url} alt={node.title} /> : <div className="canvas-upload-actions"><label className="canvas-upload-button">⌃ 本地上传<input type="file" accept="image/*" hidden onChange={upload} /></label><button type="button" className="canvas-history-button" onClick={() => setHistoryOpen((current) => !current)}>▣ 历史作品</button></div>)}
    {node.kind === "video" && (node.url ? <video src={node.url} controls /> : <div className="canvas-upload-actions"><label className="canvas-upload-button">⌃ 本地上传<input type="file" accept="video/*" hidden onChange={upload} /></label><button type="button" className="canvas-history-button" onClick={() => setHistoryOpen((current) => !current)}>▣ 历史作品</button></div>)}
    {historyOpen && <div className="canvas-history-list">{historyUrls.length ? historyUrls.map((url) => <button type="button" key={url} onClick={() => { onChange(node.id, { url }); setHistoryOpen(false); }}>{node.kind === "video" ? <video src={url} /> : <img src={url} alt="历史素材" />}</button>) : <span>暂无历史作品</span>}</div>}
    {category && mode && parameters && <div className="canvas-generator-settings"><label>生成函数<select value={mode} onChange={(event) => { const nextMode = event.target.value as CanvasGenerationMode; onChange(node.id, { generationMode: nextMode, toolMode: nextMode, title: CANVAS_GENERATION_MODE_LABELS[nextMode], generationParameters: parameters }); }}><option value={mode}>{CANVAS_GENERATION_MODE_LABELS[mode]}</option>{generationModesForCategory(category).filter((item) => item !== mode && item !== "video-to-audio").map((item) => <option key={item} value={item}>{CANVAS_GENERATION_MODE_LABELS[item]}</option>)}</select></label><label>宽高比<select value={parameters.aspectRatio} onChange={(event) => updateParameters({ aspectRatio: event.target.value })}><option>16:9</option><option>9:16</option><option>1:1</option><option>4:3</option><option>3:4</option></select></label><label>分辨率<select value={parameters.resolution} onChange={(event) => updateParameters({ resolution: event.target.value })}>{!resolutions.includes(parameters.resolution) && <option value={parameters.resolution}>默认</option>}{resolutions.map((value) => <option key={value}>{value}</option>)}</select></label><label>模型<select value={parameters.model} onChange={(event) => updateParameters({ model: event.target.value, resolution: event.target.value === "h3" ? "standard" : event.target.value === "autodl-h3" ? "768p" : "720p" })}>{category === "video" ? <><option value="h3">H3</option><option value="autodl-h3">AutoDL H3</option><option value="seedance-mini">Seedance Mini</option><option value="seedance-pro">Seedance Pro</option></> : category === "image" ? <option value="jimeng">即梦</option> : <option value="tts">TTS</option>}</select></label>{category === "video" && <label>时长<input type="number" min={1} max={15} value={parameters.duration} onChange={(event) => updateParameters({ duration: Math.max(1, Math.min(15, Number(event.target.value) || 1)) })} /></label>}</div>}
     {node.kind === "image-generate" && <><div className="canvas-node-result">{node.url && <img src={node.url} alt={node.title} />}</div><button type="button" className="canvas-node-action" disabled={running} onClick={() => onGenerateFrame(node.frameType === "endFrame" ? "endFrame" : "startFrame", node.id)}>生成图片</button></>}
     {node.kind === "video-generate" && <button type="button" className="canvas-node-action" disabled={running} onClick={() => onGenerateVideo(node.id)}>{pending ? "继续查询" : "生成视频"}</button>}
     {node.kind === "audio-generate" && <>{node.url && <audio className="canvas-node-audio" src={node.url} controls />}<button type="button" className="canvas-node-action" disabled={running} onClick={() => onGenerateVideo(node.id)}>生成音频</button></>}
    {node.kind === "output" && (node.url ? <video src={node.url} controls /> : <div className="canvas-empty-output">等待生成结果</div>)}
  </article>;
}
