"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { fetchGeneratedImageWithJimengPoll } from "@/lib/fetch-generated-image";
import { normalizeProject, type Character, type Scene, type Shot, type StudioProject } from "@/lib/auto-studio/normalization";
import { videoResultEndpoint, videoSubmitEndpoint } from "@/lib/auto-studio/tasks/video";
import { createId } from "@/lib/id";
import type { CanvasDocument, CanvasNode, CanvasNodeKind, CanvasMode } from "@/lib/episode-editor/canvas";
import { CanvasToolRail, type CanvasToolMenu, type CanvasToolSpec } from "@/components/episode-editor/CanvasToolRail";

type AutoCanvasShot = Shot & {
  startFramePrompt?: string;
  endFramePrompt?: string;
  videoPrompt?: string;
  actionPrompt?: string;
  startFrameUrl?: string;
  endFrameUrl?: string;
  promptGeneratedAt?: string;
};

type Message = { id: string; role: "user" | "assistant"; content: string; createdAt: string };
type Action = { type: "add_text" | "update_node" | "generate_frame" | "generate_video"; nodeId?: string; frameType?: "startFrame" | "endFrame"; text?: string; summary?: string };
const DEFAULT_WORKSPACE_KEY = "ws-40c6094c-18a3-4d67-b66e-22380723efbe";

function shotPrompt(shot: AutoCanvasShot): string {
  return shot.videoPrompt || shot.prompt || shot.story || "请根据当前镜头补充画面内容";
}

function makeDocument(mode: CanvasMode, shot: AutoCanvasShot, scene: Scene | undefined, characters: Character[], relatedShots: AutoCanvasShot[]): CanvasDocument {
  const base = shotPrompt(shot);
  const nodes: CanvasNode[] = [
    { id: "source-shot", kind: "text", title: "镜头剧情", x: 40, y: 80, text: shot.story || shot.prompt, shotId: shot.id },
    { id: "source-scene", kind: "image", title: scene?.name || "场景参考", x: 40, y: 330, url: scene?.image, shotId: shot.id },
    { id: "source-characters", kind: "text", title: "出场角色", x: 40, y: 560, text: characters.map((item) => item.name).join("、") || "空镜头", shotId: shot.id },
    { id: "prompt-start", kind: "text", title: "首帧提示词", x: 430, y: 80, text: shot.startFramePrompt || `首帧：${base}`, shotId: shot.id, frameType: "startFrame" },
    { id: "prompt-end", kind: "text", title: "尾帧提示词", x: 430, y: 330, text: shot.endFramePrompt || `尾帧：${base}`, shotId: shot.id, frameType: "endFrame" },
    { id: "video-prompt", kind: "text", title: "视频提示词", x: 430, y: 580, text: base, shotId: shot.id },
    { id: "generate-start", kind: "image-generate", title: "生成首帧", x: 800, y: 80, url: shot.startFrameUrl, shotId: shot.id, frameType: "startFrame" },
    { id: "generate-end", kind: "image-generate", title: "生成尾帧", x: 800, y: 330, url: shot.endFrameUrl, shotId: shot.id, frameType: "endFrame" },
    { id: "generate-video", kind: "video-generate", title: "首尾帧生成视频", x: 1160, y: 205, text: base, shotId: shot.id },
    { id: "output", kind: "output", title: "镜头结果", x: 1500, y: 205, url: shot.videoUrl, shotId: shot.id },
  ];
  if (mode === "scene") relatedShots.filter((item) => item.id !== shot.id).forEach((item, index) => nodes.push({ id: `scene-shot-${item.id}`, kind: "text", title: `场景镜头 ${item.number}`, x: 40, y: 760 + (index % 4) * 150, text: item.story || item.prompt, shotId: item.id }));
  return {
    version: 1,
    mode,
    scopeId: mode === "scene" ? shot.sceneId : shot.id,
    nodes,
    edges: [
      { id: "edge-start", source: "source-shot", target: "prompt-start" },
      { id: "edge-end", source: "source-shot", target: "prompt-end" },
      { id: "edge-video-prompt", source: "source-shot", target: "video-prompt" },
      { id: "edge-start-generate", source: "prompt-start", target: "generate-start" },
      { id: "edge-end-generate", source: "prompt-end", target: "generate-end" },
      { id: "edge-video", source: "video-prompt", target: "generate-video" },
      { id: "edge-output", source: "generate-video", target: "output" },
    ],
    updatedAt: new Date().toISOString(),
  };
}

function storageKey(projectId: string, mode: CanvasMode, scopeId: string) {
  return `aimj_auto_canvas:${projectId}:${mode}:${scopeId}`;
}

export default function AutoCanvasWorkspace({ projectId, workspaceKey: initialWorkspaceKey, initialShotId, initialMode }: { projectId: string; workspaceKey: string; initialShotId: string; initialMode: CanvasMode }) {
  const router = useRouter();
  const [workspaceKey, setWorkspaceKey] = useState(initialWorkspaceKey || DEFAULT_WORKSPACE_KEY);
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
  const [dragging, setDragging] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [activeToolMenu, setActiveToolMenu] = useState<CanvasToolMenu>(null);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const shots = useMemo(() => (project?.shots || []) as AutoCanvasShot[], [project]);
  const scenes = project?.scenes || [];
  const characters = project?.characters || [];
  const targetShot = useMemo(() => shots.find((shot) => shot.id === targetShotId) || shots[0] || null, [shots, targetShotId]);
  const targetScene = scenes.find((scene) => scene.id === targetShot?.sceneId);
  const scopedShots = mode === "scene" ? shots.filter((shot) => shot.sceneId === targetShot?.sceneId) : targetShot ? [targetShot] : [];

  useEffect(() => {
    let cancelled = false;
    const key = initialWorkspaceKey || window.localStorage.getItem("aimj:auto-workspace-key") || DEFAULT_WORKSPACE_KEY;
    setWorkspaceKey(key);
    void fetch(`/api/auto/projects?workspaceKey=${encodeURIComponent(key)}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        const raw = Array.isArray(data.projects) ? data.projects.find((item: { id?: string }) => item.id === projectId) : null;
        const normalized = normalizeProject(raw, 0);
        if (!cancelled && normalized) {
          setProject(normalized);
          setTargetShotId((current) => normalized.shots.some((shot) => shot.id === current) ? current : normalized.shots[0]?.id || "");
        }
      })
      .catch(() => setNotice("项目读取失败，请返回 Auto 页面后重试。"))
      .finally(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, [projectId, initialWorkspaceKey]);

  useEffect(() => {
    if (!project || !targetShot) return;
    const scopeId = mode === "scene" ? targetShot.sceneId : targetShot.id;
    const stored = window.localStorage.getItem(storageKey(project.id, mode, scopeId));
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as CanvasDocument;
        if (parsed.scopeId === scopeId && parsed.mode === mode) { setDocument(parsed); return; }
      } catch { /* 本地画布损坏时重新建立 */ }
    }
    setDocument(makeDocument(mode, targetShot, targetScene, characters.filter((item) => targetShot.characterIds.includes(item.id)), mode === "scene" ? scopedShots : []));
  }, [project?.id, targetShot?.id, mode]);

  useEffect(() => {
    if (!document || !project) return;
    const timer = window.setTimeout(() => window.localStorage.setItem(storageKey(project.id, document.mode, document.scopeId), JSON.stringify({ ...document, updatedAt: new Date().toISOString() })), 250);
    return () => window.clearTimeout(timer);
  }, [document, project?.id]);

  useEffect(() => {
    if (!ready || !project) return;
    const timer = window.setTimeout(() => void fetch("/api/auto/projects", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceKey, project }) }).catch(() => setNotice("自动保存失败，当前画布仍保存在本机。")), 700);
    return () => window.clearTimeout(timer);
  }, [project, ready, workspaceKey]);

  useEffect(() => {
    if (!project) return;
    void fetch(`/api/ai/canvas-agent?projectId=${encodeURIComponent(projectId)}&episodeId=auto`, { cache: "no-store" }).then((response) => response.json()).then((data) => { if (Array.isArray(data.messages)) setMessages(data.messages.map((item: Message) => ({ ...item, role: item.role === "user" ? "user" : "assistant" }))); }).catch(() => undefined);
  }, [projectId, project?.id]);

  function updateShot(shotId: string, patch: Partial<AutoCanvasShot>) {
    setProject((current) => current ? { ...current, shots: current.shots.map((shot) => shot.id === shotId ? { ...shot, ...patch } : shot), updatedAt: new Date().toISOString() } : current);
  }

  function updateNode(nodeId: string, patch: Partial<CanvasNode>) {
    const node = document?.nodes.find((item) => item.id === nodeId);
    setDocument((current) => current ? { ...current, nodes: current.nodes.map((item) => item.id === nodeId ? { ...item, ...patch } : item) } : current);
    if (!node?.shotId || typeof patch.text !== "string") return;
    if (nodeId === "prompt-start") updateShot(node.shotId, { startFramePrompt: patch.text });
    if (nodeId === "prompt-end") updateShot(node.shotId, { endFramePrompt: patch.text });
    if (nodeId === "video-prompt") updateShot(node.shotId, { videoPrompt: patch.text, prompt: patch.text, story: patch.text });
  }

  function addNode(kind: CanvasNodeKind) {
    if (!document || !targetShot) return;
    const node: CanvasNode = { id: createId(), kind, title: kind === "text" ? "新的文本" : "新的节点", x: 300 + document.nodes.length * 18, y: 110 + (document.nodes.length % 5) * 80, text: kind === "text" ? "" : undefined, shotId: targetShot.id };
    setDocument({ ...document, nodes: [...document.nodes, node] });
  }

  function addToolNode(spec: CanvasToolSpec) {
    if (!document || !targetShot) return;
    const node: CanvasNode = { id: createId(), kind: spec.kind, title: spec.label, toolMode: spec.toolMode, x: 320 + document.nodes.length * 18, y: 100 + (document.nodes.length % 5) * 90, text: spec.kind === "text" ? "" : undefined, shotId: targetShot.id };
    setDocument({ ...document, nodes: [...document.nodes, node] });
    setSelectedNodeId(node.id);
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

  function startDrag(event: MouseEvent, node: CanvasNode) {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setDragging({ id: node.id, dx: (event.clientX - rect.left) / zoom - node.x, dy: (event.clientY - rect.top) / zoom - node.y });
  }

  function moveDrag(event: MouseEvent) {
    if (!dragging || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    updateNode(dragging.id, { x: Math.max(12, (event.clientX - rect.left) / zoom - dragging.dx), y: Math.max(12, (event.clientY - rect.top) / zoom - dragging.dy) });
  }

  async function generatePrompts() {
    if (!project || !scopedShots.length) return;
    setNotice("正在统一生成当前镜头提示词...");
    const response = await fetch("/api/ai/canvas-prompts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shots: scopedShots.map((shot) => ({ shotId: shot.id, base: `${shot.story || shot.prompt || ""}\n场景：${scenes.find((scene) => scene.id === shot.sceneId)?.name || "未命名场景"}\n角色：${shot.characterIds.map((id) => characters.find((item) => item.id === id)?.name || "").filter(Boolean).join("、")}` })), stylePrompt: project.visualMode === "anime" ? "二维动画风格" : "电影化写实风格" }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(data.prompts)) { setNotice(data.error || "提示词生成失败"); return; }
    for (const item of data.prompts) updateShot(item.shotId, { startFramePrompt: item.startFramePrompt, endFramePrompt: item.endFramePrompt, videoPrompt: item.videoPrompt, actionPrompt: item.actionPrompt, promptGeneratedAt: new Date().toISOString() });
    const targetPrompt = data.prompts.find((item: { shotId?: string }) => item.shotId === targetShot.id);
    if (targetPrompt) setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => node.id === "prompt-start" ? { ...node, text: targetPrompt.startFramePrompt } : node.id === "prompt-end" ? { ...node, text: targetPrompt.endFramePrompt } : node.id === "video-prompt" ? { ...node, text: targetPrompt.videoPrompt } : node) } : current);
    setNotice(`已生成 ${data.prompts.length} 个镜头的首尾帧与视频提示词。`);
  }

  async function generateFrame(frameType: "startFrame" | "endFrame") {
    if (!project || !targetShot) return;
    const scene = scenes.find((item) => item.id === targetShot.sceneId);
    const refs = [scene?.image, ...targetShot.characterIds.map((id) => characters.find((item) => item.id === id)?.image)].filter((url): url is string => Boolean(url && !url.startsWith("/styles/")));
    setNotice(`正在生成${frameType === "startFrame" ? "首帧" : "尾帧"}...`);
    const result = await fetchGeneratedImageWithJimengPoll({ kind: "shot", name: `镜头${targetShot.number}`, description: frameType === "startFrame" ? targetShot.startFramePrompt || shotPrompt(targetShot) : targetShot.endFramePrompt || shotPrompt(targetShot), sceneName: scene?.name, characterNames: targetShot.characterIds.map((id) => characters.find((item) => item.id === id)?.name || "").filter(Boolean), shotType: frameType === "startFrame" ? "首帧" : "尾帧", useImageToImage: refs.length > 0, referenceImageUrls: refs });
    if (!result.imageUrl) { setNotice(result.error || "图片生成失败"); return; }
    const imageUrl = result.imageUrl;
    updateShot(targetShot.id, frameType === "startFrame" ? { startFrameUrl: imageUrl } : { endFrameUrl: imageUrl });
    setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => node.id === (frameType === "startFrame" ? "generate-start" : "generate-end") ? { ...node, url: imageUrl } : node) } : current);
    setNotice("图片已生成并回写当前镜头。");
  }

  async function generateVideo() {
    if (!project || !targetShot) return;
    if (!targetShot.startFrameUrl || !targetShot.endFrameUrl) { setNotice("首尾帧模式需要先准备首帧和尾帧图片。"); return; }
    const model = project.model === "autodl-h3" || project.model === "seedance-mini" || project.model === "seedance-pro" ? project.model : "h3";
    const response = await fetch(videoSubmitEndpoint(model), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "image2video-first-last", prompt: shotPrompt(targetShot), duration: Math.min(15, Math.max(4, targetShot.duration)), resolution: model === "h3" ? project.h3Quality : "768p", videoAspectRatio: project.ratio, startImageUrl: targetShot.startFrameUrl, endImageUrl: targetShot.endFrameUrl, modelKey: model === "seedance-mini" || model === "seedance-pro" ? model : undefined }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) { setNotice(data.error || "视频任务提交失败"); return; }
    if (data.status === "ready" && data.videoUrl) { updateShot(targetShot.id, { videoUrl: data.videoUrl, status: "ready" }); setNotice("视频已生成并回写当前镜头。"); return; }
    if (!data.taskId) { setNotice("视频任务已提交，但没有返回任务编号。"); return; }
    updateShot(targetShot.id, { status: "processing", taskId: data.taskId, provider: model });
    setNotice("视频已提交，正在等待结果...");
    for (let attempt = 0; attempt < 180; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      const resultResponse = await fetch(videoResultEndpoint(model), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: data.taskId, mode: "image2video-first-last", resolution: model === "h3" ? project.h3Quality : "768p" }) });
      const result = await resultResponse.json().catch(() => ({}));
      if (result.status === "failed") { updateShot(targetShot.id, { status: "failed", error: result.error || "视频生成失败" }); setNotice(result.error || "视频生成失败"); return; }
      if (result.status === "ready" && result.videoUrl) { updateShot(targetShot.id, { videoUrl: result.videoUrl, status: "ready", taskId: undefined }); setDocument((current) => current ? { ...current, nodes: current.nodes.map((node) => node.id === "output" ? { ...node, url: result.videoUrl } : node) } : current); setNotice("视频已生成并回写当前镜头。"); return; }
    }
    setNotice("视频仍在云端排队，可稍后返回查看。");
  }

  async function executeAction(action: Action) {
    if (action.type === "generate_frame") return generateFrame(action.frameType || "startFrame");
    if (action.type === "generate_video") return generateVideo();
    if (action.type === "add_text") return addNode("text");
    if (action.type === "update_node" && action.nodeId) updateNode(action.nodeId, { text: action.text });
  }

  async function sendMessage() {
    const message = input.trim();
    if (!message || busy || !document || !targetShot) return;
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
      const risky = actions.find((action) => action.type === "generate_frame" || action.type === "generate_video");
      if (risky) setPendingAction(risky); else for (const action of actions) await executeAction(action);
    } catch (error) {
      setMessages((current) => [...current, { id: createId(), role: "assistant", content: error instanceof Error ? error.message : "Agent 请求失败", createdAt: new Date().toISOString() }]);
    } finally {
      setBusy(false);
    }
  }

  if (!ready || !project || !document || !targetShot) return <div className="canvas-page-loading">正在打开镜界工作台...</div>;
  return (
    <div className="canvas-page">
      <header className="canvas-topbar"><div className="canvas-title"><button type="button" className="canvas-back" onClick={() => router.push(`/auto?workspace=${encodeURIComponent(workspaceKey)}&projectId=${encodeURIComponent(projectId)}&tab=storyboard`)} aria-label="返回 Auto 分镜">←</button><div><strong>镜界工作台</strong><span>{project.title} / Auto 分镜</span></div></div><div className="canvas-toolbar"><div className="canvas-segment"><button type="button" className={mode === "shot" ? "is-active" : ""} onClick={() => { setMode("shot"); setDocument(null); }}>单镜头</button><button type="button" className={mode === "scene" ? "is-active" : ""} onClick={() => { setMode("scene"); setDocument(null); }}>场景合并</button></div><select value={targetShot.id} onChange={(event) => { setTargetShotId(event.target.value); setDocument(null); }} aria-label="选择目标镜头">{shots.map((shot) => <option key={shot.id} value={shot.id}>镜头 {shot.number}</option>)}</select><button type="button" onClick={() => void generatePrompts()}>统一生成提示词</button><button type="button" onClick={() => addNode("text")}>＋文本</button><button type="button" onClick={() => setZoom((value) => Math.min(1.35, value + 0.1))}>放大</button><button type="button" onClick={() => setZoom((value) => Math.max(0.55, value - 0.1))}>缩小</button></div></header>
      <main className="canvas-layout"><section className="canvas-stage-shell"><div className="canvas-stage-head"><div><span className="canvas-eyebrow">AUTO / {mode === "scene" ? "SCENE" : "SHOT"}</span><h1>{mode === "scene" ? `${targetScene?.name || "当前场景"} · 合并编辑` : `镜头 ${targetShot.number} · 精细编辑`}</h1></div><div className="canvas-status">{notice || (connectingFrom ? "已选择输出点，请点击另一个节点的输入点完成连线" : "自动保存已开启，提示词和画布会回写 Auto 项目")}</div></div><div ref={canvasRef} className="canvas-stage" onMouseMove={moveDrag} onMouseUp={() => setDragging(null)} onMouseLeave={() => setDragging(null)}><CanvasToolRail activeMenu={activeToolMenu} onToggleMenu={setActiveToolMenu} onAddNode={addToolNode} /><div className="canvas-grid" style={{ transform: `scale(${zoom})`, transformOrigin: "0 0" }}><svg className="canvas-edges" width="2200" height="1300">{document.edges.map((edge) => { const source = document.nodes.find((node) => node.id === edge.source); const target = document.nodes.find((node) => node.id === edge.target); if (!source || !target) return null; return <path key={edge.id} d={`M ${source.x + 220} ${source.y + 70} C ${source.x + 300} ${source.y + 70}, ${target.x - 80} ${target.y + 70}, ${target.x} ${target.y + 70}`} />; })}</svg>{document.nodes.map((node) => <AutoCanvasNodeView key={node.id} node={node} selected={selectedNodeId === node.id} onSelect={setSelectedNodeId} onPortClick={handlePortClick} onDragStart={startDrag} onChange={updateNode} onGenerateFrame={generateFrame} onGenerateVideo={generateVideo} onRemove={(nodeId) => setDocument((current) => current ? { ...current, nodes: current.nodes.filter((item) => item.id !== nodeId), edges: current.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId) } : current)} />)}</div></div></section><aside className="canvas-agent"><div className="canvas-agent-head"><div><strong>镜界 Agent</strong><span>{mode === "scene" ? "正在关注当前场景" : `正在关注镜头 ${targetShot.number}`}</span></div><span className="agent-online">在线</span></div><div className="canvas-agent-messages">{!messages.length && <div className="canvas-agent-empty">可以让我重写首尾帧提示词、补充动作连续性，或生成当前镜头的图片和视频。</div>}{messages.map((message) => <div key={message.id} className={`canvas-message ${message.role}`}><div>{message.content}</div></div>)}{busy && <div className="canvas-message assistant"><div className="agent-typing">正在分析当前画布...</div></div>}{pendingAction && <div className="canvas-confirm"><strong>需要确认生成操作</strong><p>{pendingAction.summary || "执行当前镜头生成操作"}</p><div><button type="button" onClick={() => setPendingAction(null)}>取消</button><button type="button" className="agent-confirm" onClick={async () => { const action = pendingAction; setPendingAction(null); await executeAction(action); }}>确认执行</button></div></div>}</div><div className="canvas-agent-compose"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder="描述你想修改的镜头内容..." rows={3} /><button type="button" onClick={() => void sendMessage()} disabled={busy || !input.trim()} aria-label="发送">↑</button></div></aside></main>
    </div>
  );
}

function AutoCanvasNodeView({ node, selected, onSelect, onPortClick, onDragStart, onChange, onGenerateFrame, onGenerateVideo, onRemove }: { node: CanvasNode; selected: boolean; onSelect: (id: string) => void; onPortClick: (id: string, port: "input" | "output") => void; onDragStart: (event: MouseEvent, node: CanvasNode) => void; onChange: (id: string, patch: Partial<CanvasNode>) => void; onGenerateFrame: (frameType: "startFrame" | "endFrame") => void; onGenerateVideo: () => void; onRemove: (id: string) => void }) {
  return <article className={`canvas-node node-${node.kind} ${selected ? "is-selected" : ""}`} style={{ left: node.x, top: node.y }} onClick={() => onSelect(node.id)}><button type="button" className="canvas-port canvas-port-input" onClick={(event) => { event.stopPropagation(); onPortClick(node.id, "input"); }} aria-label="输入连接点" title="输入连接点" /><button type="button" className="canvas-port canvas-port-output" onClick={(event) => { event.stopPropagation(); onPortClick(node.id, "output"); }} aria-label="输出连接点" title="输出连接点" /><div className="canvas-node-head" onMouseDown={(event) => onDragStart(event, node)}><span>{node.title}</span><button type="button" onClick={() => onRemove(node.id)} aria-label="删除节点">×</button></div>{node.kind === "text" && <textarea value={node.text || ""} onChange={(event) => onChange(node.id, { text: event.target.value })} placeholder="输入镜头内容或提示词" />}{node.kind === "image" && (node.url ? <img src={node.url} alt={node.title} /> : <div className="canvas-empty-output">暂无参考图</div>)}{node.kind === "image-generate" && <><div className="canvas-node-copy">{node.url ? <img src={node.url} alt={node.title} /> : node.toolMode || "使用提示词生成当前帧"}</div><button type="button" className="canvas-node-action" onClick={() => onGenerateFrame(node.frameType === "endFrame" ? "endFrame" : "startFrame")}>生成图片</button></>}{node.kind === "video-generate" && <><div className="canvas-node-copy">{node.toolMode || "首尾帧连续运动"}</div><button type="button" className="canvas-node-action" onClick={onGenerateVideo}>生成视频</button></>}{node.kind === "audio-generate" && <><div className="canvas-node-copy">{node.toolMode || "根据当前镜头生成音效"}</div><button type="button" className="canvas-node-action" onClick={() => onSelect(node.id)}>配置音频</button></>}{node.kind === "output" && (node.url ? <video src={node.url} controls /> : <div className="canvas-empty-output">等待生成结果</div>)}</article>;
}
