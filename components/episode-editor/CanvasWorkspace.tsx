"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { db } from "@/lib/db";
import type { Character, Chapter, Drama, Scene, Shot } from "@/lib/types";
import { fetchGeneratedImageWithJimengPoll } from "@/lib/fetch-generated-image";
import { cacheShotVideoLocally } from "@/lib/shot-video-cache";
import { videoResultEndpoint, videoSubmitEndpoint } from "@/lib/episode-editor/tasks/video";
import { buildVideoInputPlan } from "@/lib/episode-editor/media-plan";
import { canvasStorageKey, makeCanvasDocument, type CanvasDocument, type CanvasMode, type CanvasNode, type CanvasNodeKind } from "@/lib/episode-editor/canvas";
import { canvasNodeBounds, selectCanvasNodes, viewportToWorld, zoomPanAtViewportPoint } from "@/lib/episode-editor/canvas-viewport";
import { migrateShotAssetsFromStorage, readFileAsCloudUrl, type ShotAssetState } from "@/lib/episode-editor/helpers";
import { createId } from "@/lib/id";
import { CanvasToolRail, type CanvasNodePosition, type CanvasToolMenu, type CanvasToolSpec } from "@/components/episode-editor/CanvasToolRail";

type Message = { id: string; role: "user" | "assistant"; content: string; createdAt: string };
type Action = { type: "add_text" | "update_node" | "generate_frame" | "generate_video"; nodeId?: string; frameType?: "startFrame" | "endFrame"; text?: string; summary?: string };

function defaultAsset(shot: Shot): ShotAssetState {
  return {
    keyframePrompt: shot.scriptLine,
    startFramePrompt: `首帧：${shot.scriptLine}`,
    endFramePrompt: `尾帧：${shot.scriptLine}`,
    videoPrompt: shot.scriptLine,
    actionPrompt: "动作自然连贯，保持人物身份、视线和空间关系稳定。",
    sfx: "环境氛围音",
    bgm: "低强度情绪音乐",
    dialogue: "",
    imageModel: "即梦",
    videoModel: "Seedance 2 mini",
    lens: "中景",
    movement: "静止",
    angle: "平视",
    frameMode: "first-last",
    refMode: "first-last",
    singleImageVideoMode: "image2video-camera",
    resolution: "720p",
    videoAspectRatio: "16:9",
    durationSec: Math.max(4, Math.min(15, Math.round(shot.durationMs / 1000) || 5)),
    referenceAudioUrl: shot.audioUrl || "",
    generateAudio: true,
  };
}

function readAssets(projectId: string, episodeId: string): Record<string, ShotAssetState> {
  try {
    const raw = window.localStorage.getItem(`aimj_shot_assets:${projectId}:${episodeId}`);
    return raw ? migrateShotAssetsFromStorage(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function saveAssets(projectId: string, episodeId: string, assets: Record<string, ShotAssetState>) {
  window.localStorage.setItem(`aimj_shot_assets:${projectId}:${episodeId}`, JSON.stringify(assets));
}

export function CanvasWorkspace({ projectId, episodeId, initialShotId, initialMode }: { projectId: string; episodeId: string; initialShotId: string; initialMode: CanvasMode }) {
  const router = useRouter();
  const [project, setProject] = useState<Drama | null>(null);
  const [episode, setEpisode] = useState<Chapter | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [assets, setAssets] = useState<Record<string, ShotAssetState>>({});
  const [mode, setMode] = useState<CanvasMode>(initialMode);
  const [targetShotId, setTargetShotId] = useState(initialShotId);
  const [document, setDocument] = useState<CanvasDocument | null>(null);
  const [zoom, setZoom] = useState(0.82);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [activeToolMenu, setActiveToolMenu] = useState<CanvasToolMenu>(null);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; canvasX: number; canvasY: number } | null>(null);
  const [marquee, setMarquee] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);
  const [panning, setPanning] = useState<{ clientX: number; clientY: number; originX: number; originY: number } | null>(null);
  const centeredCanvasKey = useRef("");
  const panMovedRef = useRef(false);
  const canvasRef = useRef<HTMLDivElement>(null);

  const targetShot = useMemo(() => shots.find((shot) => shot.id === targetShotId) || shots[0] || null, [shots, targetShotId]);
  const targetScene = useMemo(() => scenes.find((scene) => scene.id === targetShot?.sceneId), [scenes, targetShot]);
  const sceneShots = useMemo(() => targetShot ? shots.filter((shot) => shot.sceneId === targetShot.sceneId) : [], [shots, targetShot]);
  const scopedShots = mode === "scene" ? sceneShots : targetShot ? [targetShot] : [];

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      db.dramas.get(projectId),
      db.chapters.get(episodeId),
      db.shots.where("chapterId").equals(episodeId).sortBy("order"),
      db.scenes.where("chapterId").equals(episodeId).toArray(),
      db.characters.where("dramaId").equals(projectId).toArray(),
    ]).then(([p, ep, shotRows, sceneRows, characterRows]) => {
      if (cancelled) return;
      setProject(p || null); setEpisode(ep || null); setShots(shotRows); setScenes(sceneRows); setCharacters(characterRows); setAssets(readAssets(projectId, episodeId));
      if (!shotRows.some((shot) => shot.id === initialShotId)) setTargetShotId(shotRows[0]?.id || "");
    });
    try {
      const raw = window.localStorage.getItem(`aimj_canvas_chat:${projectId}:${episodeId}`);
      if (raw) setMessages(JSON.parse(raw));
    } catch { /* 忽略格式错误的本地历史记录 */ }
    void fetch(`/api/ai/canvas-agent?projectId=${encodeURIComponent(projectId)}&episodeId=${encodeURIComponent(episodeId)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => { if (Array.isArray(data.messages) && data.messages.length) setMessages(data.messages.map((item: Message) => ({ id: item.id, role: item.role === "user" ? "user" : "assistant", content: item.content, createdAt: item.createdAt }))); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [projectId, episodeId]);

  useEffect(() => {
    if (mode !== "scene" || !document || !targetShot || document.scopeId !== targetShot.sceneId) return;
    const asset = assetFor(targetShot);
    setDocument((current) => current ? {
      ...current,
      nodes: current.nodes.map((node) => {
        if (node.id === "source-shot") return { ...node, text: targetShot.scriptLine, shotId: targetShot.id };
        if (node.id === "prompt-start") return { ...node, text: asset.startFramePrompt, shotId: targetShot.id };
        if (node.id === "prompt-end") return { ...node, text: asset.endFramePrompt, shotId: targetShot.id };
        if (node.id === "generate-start" || node.id === "generate-end" || node.id === "generate-video" || node.id === "output") return { ...node, shotId: targetShot.id };
        return node;
      }),
    } : current);
  }, [targetShot?.id, mode]);

  useEffect(() => {
    if (!targetShot) return;
    const scopeId = mode === "scene" ? targetShot.sceneId : targetShot.id;
    if (document?.scopeId === scopeId && document.mode === mode) return;
    const stored = window.localStorage.getItem(canvasStorageKey(projectId, episodeId, mode, scopeId));
    if (stored) {
      try { setDocument(JSON.parse(stored) as CanvasDocument); return; } catch { /* 解析失败时重新建立画布 */ }
    }
    const asset = assets[targetShot.id] || defaultAsset(targetShot);
    const chars = characters.filter((character) => targetShot.characterIds.includes(character.id));
    setDocument(makeCanvasDocument(mode, scopeId, targetShot, targetScene, chars, asset, mode === "scene" ? sceneShots : []));
  }, [projectId, episodeId, mode, targetShot, targetScene, characters, assets, sceneShots, document]);

  useEffect(() => {
    if (!document || !targetShot) return;
    const key = canvasStorageKey(projectId, episodeId, mode, mode === "scene" ? targetShot.sceneId : targetShot.id);
    const timer = window.setTimeout(() => window.localStorage.setItem(key, JSON.stringify({ ...document, updatedAt: new Date().toISOString() })), 250);
    return () => window.clearTimeout(timer);
  }, [document, projectId, episodeId, mode, targetShot]);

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
    const stage = canvasRef.current;
    if (!stage) return;
    const handleNativeWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = stage.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const nextZoom = Math.max(0.35, Math.min(1.8, zoom + (event.deltaY < 0 ? 0.08 : -0.08)));
      if (nextZoom === zoom) return;
      setPan((current) => zoomPanAtViewportPoint(point, current, zoom, nextZoom));
      setZoom(nextZoom);
    };
    stage.addEventListener("wheel", handleNativeWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleNativeWheel);
  }, [zoom]);

  useEffect(() => {
    if (!messages.length) return;
    window.localStorage.setItem(`aimj_canvas_chat:${projectId}:${episodeId}`, JSON.stringify(messages.slice(-100)));
  }, [messages, projectId, episodeId]);

  function assetFor(shot: Shot) { return assets[shot.id] || defaultAsset(shot); }
  function updateAsset(shotId: string, patch: Partial<ShotAssetState>) {
    setAssets((current) => { const next = { ...current, [shotId]: { ...(current[shotId] || defaultAsset(shots.find((shot) => shot.id === shotId)!)), ...patch } }; saveAssets(projectId, episodeId, next); return next; });
  }
  function updateNode(nodeId: string, patch: Partial<CanvasNode>) {
    setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => node.id === nodeId ? { ...node, ...patch } : node) } : current);
    const node = document?.nodes.find((item) => item.id === nodeId);
    if (node?.shotId && node.frameType === "startFrame" && typeof patch.text === "string") updateAsset(node.shotId, { startFramePrompt: patch.text, promptGeneratedAt: new Date().toISOString() });
    if (node?.shotId && node.frameType === "endFrame" && typeof patch.text === "string") updateAsset(node.shotId, { endFramePrompt: patch.text, promptGeneratedAt: new Date().toISOString() });
    if (node?.shotId && node.kind === "video-generate" && typeof patch.text === "string") updateAsset(node.shotId, { videoPrompt: patch.text, promptGeneratedAt: new Date().toISOString() });
  }
  function addNode(kind: CanvasNodeKind) {
    const title = kind === "text" ? "新的文本" : kind === "image" ? "上传图片" : kind === "video" ? "上传视频" : kind === "image-generate" ? "图片生成" : kind === "video-generate" ? "视频生成" : kind === "audio-generate" ? "音效生成" : "输出结果";
    addToolNode({ label: title, kind, toolMode: kind }, undefined);
  }
  function addToolNode(spec: CanvasToolSpec, position?: CanvasNodePosition) {
    if (!document) return;
    const node: CanvasNode = { id: createId(), kind: spec.kind, title: spec.label, toolMode: spec.toolMode, x: position?.x ?? 280 + document.nodes.length * 24, y: position?.y ?? 90 + (document.nodes.length % 5) * 95, text: spec.kind === "text" ? "" : undefined, shotId: targetShot?.id };
    setDocument({ ...document, nodes: [...document.nodes, node] });
    setSelectedNodeId(node.id);
    setSelectedNodeIds([node.id]);
    setContextMenu(null);
  }
  function handlePortClick(nodeId: string, port: "input" | "output") {
    setSelectedNodeId(nodeId);
    if (port === "output") {
      setConnectingFrom(nodeId);
      return;
    }
    if (!connectingFrom || connectingFrom === nodeId) return;
    setDocument((current) => {
      if (!current || current.edges.some((edge) => edge.source === connectingFrom && edge.target === nodeId)) return current;
      return { ...current, edges: [...current.edges, { id: createId(), source: connectingFrom, target: nodeId }] };
    });
    setConnectingFrom(null);
  }
  function removeNode(nodeId: string) {
    setDocument((current) => current ? { ...current, nodes: current.nodes.filter((node) => node.id !== nodeId), edges: current.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId) } : current);
  }
  function startDrag(event: React.MouseEvent, node: CanvasNode) {
    event.stopPropagation();
    const point = canvasPoint(event);
    setSelectedNodeId(node.id);
    setSelectedNodeIds((current) => current.includes(node.id) ? current : [node.id]);
    setDragging({ id: node.id, dx: point.x - node.x, dy: point.y - node.y });
  }

  function canvasPoint(event: { clientX: number; clientY: number }) {
    const stage = canvasRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return viewportToWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top }, pan, zoom);
  }

  function updateMarqueeSelection(selection: { startX: number; startY: number; currentX: number; currentY: number }) {
    if (!document) return;
    const box = { left: Math.min(selection.startX, selection.currentX), top: Math.min(selection.startY, selection.currentY), right: Math.max(selection.startX, selection.currentX), bottom: Math.max(selection.startY, selection.currentY) };
    const ids = selectCanvasNodes(document.nodes, box, pan, zoom);
    setSelectedNodeIds(ids);
    setSelectedNodeId(ids[0] || "");
  }

  function startCanvasPointer(event: React.PointerEvent<HTMLDivElement>) {
    const stage = canvasRef.current;
    if (!stage || (event.target as HTMLElement).closest(".canvas-node, .canvas-tool-rail, .canvas-context-menu")) return;
    if (event.button === 2) {
      event.preventDefault();
      stage.setPointerCapture(event.pointerId);
      setContextMenu(null);
      panMovedRef.current = false;
      setPanning({ clientX: event.clientX, clientY: event.clientY, originX: pan.x, originY: pan.y });
      return;
    }
    if (event.button !== 0) return;
    stage.setPointerCapture(event.pointerId);
    const rect = stage.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    setContextMenu(null);
    setSelectedNodeIds([]);
    setSelectedNodeId("");
    setMarquee({ startX: point.x, startY: point.y, currentX: point.x, currentY: point.y });
  }

  function moveCanvas(event: React.PointerEvent<HTMLDivElement>) {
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
    if (event && canvasRef.current?.hasPointerCapture(event.pointerId)) canvasRef.current.releasePointerCapture(event.pointerId);
    setDragging(null);
    setPanning(null);
    setMarquee(null);
  }

  function handleCanvasContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    if (panMovedRef.current) {
      panMovedRef.current = false;
      return;
    }
    const point = canvasPoint(event);
    setContextMenu({ x: event.clientX, y: event.clientY, canvasX: Math.max(20, point.x), canvasY: Math.max(20, point.y) });
    setPanning(null);
  }

  function moveDrag(event: { clientX: number; clientY: number }) {
    if (!dragging || !canvasRef.current) return;
    const point = canvasPoint(event);
    updateNode(dragging.id, { x: Math.max(12, point.x - dragging.dx), y: Math.max(12, point.y - dragging.dy) });
  }

  async function generateFrame(frameType: "startFrame" | "endFrame") {
    if (!targetShot) return;
    const asset = assetFor(targetShot);
    const scene = scenes.find((item) => item.id === targetShot.sceneId);
    const refs = [scene?.imageUrl, ...targetShot.characterIds.map((id) => characters.find((character) => character.id === id)?.images.find((image) => image.type === "avatar")?.url)].filter((url): url is string => Boolean(url && /^https?:\/\//.test(url)));
    if (!refs.length) { setNotice("请先补充场景图或角色参考图。"); return; }
    setNotice(`正在生成${frameType === "startFrame" ? "首帧" : "尾帧"}...`);
    const result = await fetchGeneratedImageWithJimengPoll({ kind: "shot", name: `镜头${targetShot.order + 1}`, description: frameType === "startFrame" ? asset.startFramePrompt : asset.endFramePrompt, sceneName: scene?.name, characterNames: characters.filter((character) => targetShot.characterIds.includes(character.id)).map((character) => character.name), shotType: frameType === "startFrame" ? "首帧" : "尾帧", useImageToImage: true, referenceImageUrls: refs });
    if (!result.imageUrl) { setNotice(result.error || "图片生成失败"); return; }
    updateAsset(targetShot.id, frameType === "startFrame" ? { startFrameUrl: result.imageUrl, startRefUrl: result.imageUrl } : { endFrameUrl: result.imageUrl, endRefUrl: result.imageUrl });
    updateNode(frameType === "startFrame" ? "generate-start" : "generate-end", { url: result.imageUrl });
    setNotice("图片已生成并回写当前镜头。");
  }

  async function generateVideo() {
    if (!targetShot) return;
    const asset = assetFor(targetShot);
    const referenceImages = [
      targetScene?.imageUrl ? { url: targetScene.imageUrl, label: `场景：${targetScene.name}` } : null,
      ...targetShot.characterIds.map((id) => {
        const character = characters.find((item) => item.id === id);
        const image = character?.images.find((item) => item.type === "avatar")?.url;
        return image ? { url: image, label: `角色：${character?.name || "角色"}` } : null;
      }),
    ].filter((item): item is { url: string; label: string } => Boolean(item));
    const plan = buildVideoInputPlan({ shot: targetShot, asset, prompt: asset.videoPrompt, referenceImages });
    if (!plan.ok || !plan.requestBody) { setNotice(plan.error || "视频生成参数不完整"); return; }
    setNotice("正在提交视频任务...");
    const response = await fetch(videoSubmitEndpoint(plan.provider), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(plan.requestBody) });
    const data = await response.json();
    if (!response.ok || !data.ok) { setNotice(data.error || "视频任务提交失败"); return; }
    if (data.status === "ready" && data.videoUrl) { await db.shots.update(targetShot.id, { videoFragmentUrl: data.videoUrl, updatedAt: new Date().toISOString() }); setShots((current) => current.map((shot) => shot.id === targetShot.id ? { ...shot, videoFragmentUrl: data.videoUrl } : shot)); void cacheShotVideoLocally(targetShot.id, data.videoUrl); setNotice("视频已生成并回写当前镜头。"); return; }
    if (!data.taskId) { setNotice("视频任务未返回 taskId"); return; }
    setNotice("视频已提交，正在等待结果...");
    const resultEndpoint = videoResultEndpoint(plan.provider);
    for (let attempt = 0; attempt < 300; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      const resultResponse = await fetch(resultEndpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: data.taskId, mode: plan.mode, resolution: plan.resolution }) });
      const result = await resultResponse.json();
      if (result.status === "failed") { setNotice(result.error || "视频生成失败"); return; }
      if (result.status === "ready" && result.videoUrl) { await db.shots.update(targetShot.id, { videoFragmentUrl: result.videoUrl, videoTask: undefined, updatedAt: new Date().toISOString() }); setShots((current) => current.map((shot) => shot.id === targetShot.id ? { ...shot, videoFragmentUrl: result.videoUrl, videoTask: undefined } : shot)); void cacheShotVideoLocally(targetShot.id, result.videoUrl); setNotice("视频已生成并回写当前镜头。"); return; }
    }
    setNotice("视频仍在云端排队，可稍后返回镜头制作页查看。");
  }

  async function executeAction(action: Action) {
    if (action.type === "generate_frame") { await generateFrame(action.frameType || "startFrame"); return; }
    if (action.type === "generate_video") { await generateVideo(); return; }
    if (action.type === "add_text") { addNode("text"); return; }
    if (action.type === "update_node" && action.nodeId) updateNode(action.nodeId, { text: action.text });
  }

  async function sendMessage() {
    const message = input.trim();
    if (!message || assistantBusy || !document) return;
    setInput("");
    const userMessage: Message = { id: createId(), role: "user", content: message, createdAt: new Date().toISOString() };
    setMessages((current) => [...current, userMessage]); setAssistantBusy(true);
    try {
      const response = await fetch("/api/ai/canvas-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, episodeId, scopeKey: `${mode}:${mode === "scene" ? targetShot?.sceneId : targetShot?.id}`, message, history: [...messages, userMessage].slice(-20), context: { mode, targetShotId, targetSceneId: targetShot?.sceneId, nodes: document.nodes, shots: scopedShots.map((shot) => ({ id: shot.id, order: shot.order, scriptLine: shot.scriptLine, sceneId: shot.sceneId, characterIds: shot.characterIds, durationMs: shot.durationMs })), assets: scopedShots.reduce<Record<string, ShotAssetState>>((out, shot) => { out[shot.id] = assetFor(shot); return out; }, {}) } }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Agent 请求失败");
      const actions = Array.isArray(data.actions) ? data.actions as Action[] : [];
      setMessages((current) => [...current, { id: createId(), role: "assistant", content: String(data.answer || "已完成分析。"), createdAt: new Date().toISOString() }]);
      const risky = actions.find((action) => action.type === "generate_frame" || action.type === "generate_video");
      if (risky) setPendingAction(risky); else for (const action of actions) await executeAction(action);
    } catch (error) { setMessages((current) => [...current, { id: createId(), role: "assistant", content: error instanceof Error ? error.message : "Agent 请求失败", createdAt: new Date().toISOString() }]); }
    finally { setAssistantBusy(false); }
  }

  if (!project || !episode || !document) return <div className="canvas-page-loading">正在打开镜界工作台...</div>;
  return (
    <div className="canvas-page">
      <header className="canvas-topbar">
        <div className="canvas-title"><button type="button" className="canvas-back" onClick={() => router.push(`/project/${projectId}/episode/${episodeId}?step=storyboard`)} aria-label="返回分镜">←</button><div><strong>镜界工作台</strong><span>{project.title} / {episode.title}</span></div></div>
        <div className="canvas-toolbar"><div className="canvas-segment"><button type="button" className={mode === "shot" ? "is-active" : ""} onClick={() => setMode("shot")}>单镜头</button><button type="button" className={mode === "scene" ? "is-active" : ""} onClick={() => setMode("scene")}>场景合并</button></div><select value={targetShotId} onChange={(event) => setTargetShotId(event.target.value)} aria-label="回写目标镜头">{sceneShots.map((shot) => <option key={shot.id} value={shot.id}>镜头 {shot.order + 1}</option>)}</select><button type="button" onClick={() => addNode("text")}>＋文本</button><button type="button" onClick={() => addNode("image")}>＋图片</button><button type="button" onClick={() => addNode("video")}>＋视频</button><div className="canvas-zoom-control"><button type="button" onClick={() => setZoom((value) => Math.max(0.35, value - 0.1))} aria-label="缩小画布">−</button><span>{Math.round(zoom * 100)}%</span><button type="button" onClick={() => setZoom((value) => Math.min(1.8, value + 0.1))} aria-label="放大画布">＋</button></div></div>
      </header>
      <main className="canvas-layout">
        <section className="canvas-stage-shell"><div className="canvas-stage-head"><div><span className="canvas-eyebrow">CANVAS / {mode === "scene" ? "SCENE" : "SHOT"}</span><h1>{mode === "scene" ? `${targetScene?.name || "当前场景"} · 合并编辑` : `镜头 ${targetShot.order + 1} · 精细编辑`}</h1></div><div className="canvas-status">{notice || (connectingFrom ? "已选择输出点，请点击另一个节点的输入点完成连线" : "右键拖动画布，左键框选对象，Ctrl + 滚轮缩放")}</div></div><div ref={canvasRef} className="canvas-stage" style={{ backgroundSize: `${28 * zoom}px ${28 * zoom}px`, backgroundPosition: `${pan.x}px ${pan.y}px` }} onPointerDown={startCanvasPointer} onPointerMove={moveCanvas} onPointerUp={finishCanvasPointer} onPointerCancel={finishCanvasPointer} onPointerLeave={finishCanvasPointer} onContextMenu={handleCanvasContextMenu}><CanvasToolRail activeMenu={activeToolMenu} onToggleMenu={setActiveToolMenu} onAddNode={addToolNode} /><div className="canvas-grid" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "0 0" }}><svg className="canvas-edges" width="3200" height="2200">{document.edges.map((edge) => { const source = document.nodes.find((node) => node.id === edge.source); const target = document.nodes.find((node) => node.id === edge.target); if (!source || !target) return null; return <path key={edge.id} d={`M ${source.x + 220} ${source.y + 70} C ${source.x + 300} ${source.y + 70}, ${target.x - 80} ${target.y + 70}, ${target.x} ${target.y + 70}`} />; })}</svg>{document.nodes.map((node) => <CanvasNodeView key={node.id} node={node} selected={selectedNodeIds.includes(node.id)} historyUrls={document.nodes.filter((item) => item.url && ((node.kind === "image" && (item.kind === "image" || item.kind === "image-generate")) || (node.kind === "video" && (item.kind === "video" || item.kind === "video-generate" || item.kind === "output")))).map((item) => item.url as string)} onSelect={(id) => { setSelectedNodeId(id); setSelectedNodeIds([id]); }} onPortClick={handlePortClick} onDragStart={startDrag} onChange={updateNode} onRemove={removeNode} onGenerateFrame={generateFrame} onGenerateVideo={generateVideo} />)}</div>{marquee && <div className="canvas-marquee" style={{ left: Math.min(marquee.startX, marquee.currentX), top: Math.min(marquee.startY, marquee.currentY), width: Math.abs(marquee.currentX - marquee.startX), height: Math.abs(marquee.currentY - marquee.startY) }} />}{contextMenu && <div className="canvas-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onPointerDown={(event) => event.stopPropagation()}><strong>插入节点</strong><button type="button" onClick={() => addToolNode({ label: "文本输入", kind: "text", toolMode: "text-input" }, contextMenu)}>插入文本节点</button><button type="button" onClick={() => addToolNode({ label: "图片参考", kind: "image", toolMode: "image-reference" }, contextMenu)}>插入图片节点</button><button type="button" onClick={() => addToolNode({ label: "视频参考", kind: "video", toolMode: "video-reference" }, contextMenu)}>插入视频节点</button></div>}</div></section>
        <aside className="canvas-agent"><div className="canvas-agent-head"><div><strong>镜界 Agent</strong><span>{mode === "scene" ? "正在关注当前场景" : `正在关注镜头 ${targetShot.order + 1}`}</span></div><span className="agent-online">在线</span></div><div className="canvas-agent-messages">{!messages.length && <div className="canvas-agent-empty">可以让我重写首尾帧提示词、补充动作连续性，或生成当前目标镜头的图片和视频。</div>}{messages.map((message) => <div key={message.id} className={`canvas-message ${message.role}`}><div>{message.content}</div></div>)}{assistantBusy && <div className="canvas-message assistant"><div className="agent-typing">正在分析当前画布...</div></div>}{pendingAction && <div className="canvas-confirm"><strong>需要确认生成操作</strong><p>{pendingAction.summary || (pendingAction.type === "generate_video" ? "生成当前目标镜头视频" : "生成当前目标镜头图片")}</p><div><button type="button" onClick={() => setPendingAction(null)}>取消</button><button type="button" className="agent-confirm" onClick={async () => { const action = pendingAction; setPendingAction(null); await executeAction(action); }}>确认执行</button></div></div>}</div><div className="canvas-agent-compose"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder="描述你想修改的镜头内容..." rows={3} /><button type="button" onClick={() => void sendMessage()} disabled={assistantBusy || !input.trim()} aria-label="发送">↑</button></div></aside>
      </main>
    </div>
  );
}

function CanvasNodeView({ node, selected, historyUrls, onSelect, onPortClick, onDragStart, onChange, onRemove, onGenerateFrame, onGenerateVideo }: { node: CanvasNode; selected: boolean; historyUrls: string[]; onSelect: (id: string) => void; onPortClick: (id: string, port: "input" | "output") => void; onDragStart: (event: React.MouseEvent, node: CanvasNode) => void; onChange: (id: string, patch: Partial<CanvasNode>) => void; onRemove: (id: string) => void; onGenerateFrame: (frameType: "startFrame" | "endFrame") => void; onGenerateVideo: () => void }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    onChange(node.id, { url: await readFileAsCloudUrl(file, `canvas_${node.id}`) });
    event.currentTarget.value = "";
  };
  return <article className={`canvas-node node-${node.kind} ${selected ? "is-selected" : ""}`} style={{ left: node.x, top: node.y }} onClick={() => onSelect(node.id)}><button type="button" className="canvas-port canvas-port-input" onClick={(event) => { event.stopPropagation(); onPortClick(node.id, "input"); }} aria-label="输入连接点" title="输入连接点" /><button type="button" className="canvas-port canvas-port-output" onClick={(event) => { event.stopPropagation(); onPortClick(node.id, "output"); }} aria-label="输出连接点" title="输出连接点" /><div className="canvas-node-head" onMouseDown={(event) => onDragStart(event, node)}><span>{node.title}</span><button type="button" onClick={() => onRemove(node.id)} aria-label="删除节点">×</button></div>{node.kind === "text" && <textarea value={node.text || ""} onChange={(event) => onChange(node.id, { text: event.target.value })} placeholder="输入镜头内容或提示词" />}{node.kind === "image" && (node.url ? <img src={node.url} alt={node.title} /> : <div className="canvas-upload-actions"><label className="canvas-upload-button">⌃ 本地上传<input type="file" accept="image/*" hidden onChange={upload} /></label><button type="button" className="canvas-history-button" onClick={() => setHistoryOpen((current) => !current)}>▣ 历史作品</button></div>)}{node.kind === "video" && (node.url ? <video src={node.url} controls /> : <div className="canvas-upload-actions"><label className="canvas-upload-button">⌃ 本地上传<input type="file" accept="video/*" hidden onChange={upload} /></label><button type="button" className="canvas-history-button" onClick={() => setHistoryOpen((current) => !current)}>▣ 历史作品</button></div>)}{historyOpen && <div className="canvas-history-list">{historyUrls.length ? historyUrls.map((url) => <button type="button" key={url} onClick={() => { onChange(node.id, { url }); setHistoryOpen(false); }}>{node.kind === "video" ? <video src={url} /> : <img src={url} alt="历史素材" />}</button>) : <span>暂无历史作品</span>}</div>}{node.kind === "image-generate" && <><div className="canvas-node-copy">{node.frameType === "endFrame" ? "使用尾帧提示词生成" : node.toolMode ? node.title : "使用首帧提示词生成"}</div><button type="button" className="canvas-node-action" onClick={() => onGenerateFrame(node.frameType === "endFrame" ? "endFrame" : "startFrame")}>生成图片</button></>}{node.kind === "video-generate" && <><div className="canvas-node-copy">{node.toolMode || "首尾帧连续运动"}</div><button type="button" className="canvas-node-action" onClick={onGenerateVideo}>生成视频</button></>}{node.kind === "audio-generate" && <><div className="canvas-node-copy">{node.toolMode || "根据当前镜头生成音效"}</div><button type="button" className="canvas-node-action" onClick={() => onSelect(node.id)}>配置音频</button></>}{node.kind === "output" && (node.url ? <video src={node.url} controls /> : <div className="canvas-empty-output">等待生成结果</div>)}</article>;
}
