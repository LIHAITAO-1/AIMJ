"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowLeft, ArrowUpRight, ExternalLink, Film, Gauge, Sparkles, Upload, WandSparkles } from "lucide-react";

// 在工具页配置 FlashVSR，实际视频推理由服务端的 5090 工作流执行。
const FLASHVSR_PANEL_URL = "https://uu850096-7871533b68f5.bjb2.seetacloud.com:8443/";
const c = {
  back: "\u8fd4\u56de\u5de5\u5177", eyebrow: "VIDEO ENHANCEMENT / FLASHVSR",
  title: "FlashVSR \u89c6\u9891\u8d85\u5206", intro: "\u5c06\u4f4e\u6e05\u89c6\u9891\u653e\u5927\u5e76\u589e\u5f3a\u7ec6\u8282\u3002\u6a21\u5f0f\u4e0e\u500d\u7387\u4e3a 5090 \u5de5\u4f5c\u6d41\u652f\u6301\u7684\u9009\u9879\u3002",
  mode: "\u6a21\u5f0f", scale: "\u8d85\u5206\u500d\u7387", input: "\u8f93\u5165\u89c6\u9891", node: "\u8282\u70b9",
  tinyHint: "tiny\uff1a\u66f4\u5feb\u901f\u5ea6", fullHint: "full\uff1a\u66f4\u9ad8\u8d28\u91cf\uff08\u5904\u7406\u65f6\u95f4\u8f83\u957f\uff09",
  currentScale: "\u5f53\u524d\u500d\u7387\uff1a", choose: "\u9009\u62e9\u6216\u62d6\u5165\u89c6\u9891", formats: "\u652f\u6301 MP4\u3001WebM\u3001MOV\u3001MKV \u7b49\u5e38\u89c1\u683c\u5f0f", remove: "\u79fb\u9664",
  readyTitle: "5090 \u5de5\u4f5c\u6d41\u5df2\u8fde\u63a5", readyBody: "\u9009\u62e9\u89c6\u9891\u5e76\u786e\u8ba4\u6a21\u5f0f\u548c\u500d\u7387\uff0c\u4efb\u52a1\u5b8c\u6210\u540e\u4f1a\u5728\u672c\u9875\u663e\u793a\u7ed3\u679c\u3002",
  uploading: "\u6b63\u5728\u4e0a\u4f20\u89c6\u9891\u5e76\u63d0\u4ea4\u4efb\u52a1...", processing: "5090 \u6b63\u5728\u5904\u7406\u8fd9\u4e2a\u89c6\u9891\uff0c\u5b8c\u6210\u540e\u4f1a\u81ea\u52a8\u663e\u793a\u3002", ready: "\u8d85\u5206\u5b8c\u6210", failed: "\u5904\u7406\u5931\u8d25", cancelled: "\u4efb\u52a1\u5df2\u53d6\u6d88", cancelling: "\u6b63\u5728\u53d6\u6d88...", cancel: "\u53d6\u6d88\u4efb\u52a1", download: "\u4e0b\u8f7d\u7ed3\u679c",
  start: "\u5f00\u59cb\u89c6\u9891\u8d85\u5206", startTitle: "\u8bf7\u5148\u9009\u62e9\u89c6\u9891", openConsole: "\u6253\u5f00 5090 \u63a7\u5236\u53f0",
  description: "\u57fa\u4e8e\u5f53\u524d 5090 \u670d\u52a1\u5668\u4e0a\u7684 FlashVSR ComfyUI \u5de5\u4f5c\u6d41\u3002", output: "\u8f93\u51fa", videoFile: "\u89c6\u9891\u6587\u4ef6",
  nodeNote: "\u6a21\u5f0f/\u500d\u7387\u5bf9\u5e94\u5de5\u4f5c\u6d41\u8282\u70b9 194/192\u3002\u6587\u4ef6\u4e0a\u4f20\u8282\u70b9\u4e3a 195\uff0c\u7ed3\u679c\u8282\u70b9\u4e3a 204\u3002",
  hubEyebrow: "WORKSPACE / TOOLS", hubTitle: "\u5de5\u5177", hubIntro: "\u5e38\u7528\u89c6\u9891\u521b\u4f5c\u4e0e\u5904\u7406\u5de5\u5177\u3002",
  upscaleTitle: "FlashVSR \u89c6\u9891\u8d85\u5206", upscaleDesc: "\u5c06\u89c6\u9891\u653e\u5927\u5e76\u589e\u5f3a\u7ec6\u8282\uff0c\u652f\u6301 tiny/full \u4e0e 2x\u30014x\u30016x\u3002",
  videoProcessing: "\u89c6\u9891\u5904\u7406", h3Title: "MiniMax H3 \u89c6\u9891\u751f\u6210", h3Desc: "\u8fdb\u5165 H3 \u5de5\u4f5c\u53f0\uff0c\u4f7f\u7528\u6587\u5b57\u3001\u56fe\u7247\u6216\u53c2\u8003\u7d20\u6750\u751f\u6210\u89c6\u9891\u3002",
  openStudio: "\u6253\u5f00\u5de5\u4f5c\u53f0"
};

type ToolView = "catalog" | "flashvsr";
type UpscaleMode = "tiny" | "full";
type Scale = 2 | 4 | 6;
type TaskStatus = "idle" | "uploading" | "processing" | "cancelling" | "ready" | "failed" | "cancelled";
function formatFileSize(size: number) { return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`; }

export default function ToolsPanel() {
  const [view, setView] = useState<ToolView>("catalog");
  const [mode, setMode] = useState<UpscaleMode>("tiny");
  const [scale, setScale] = useState<Scale>(4);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [taskStatus, setTaskStatus] = useState<TaskStatus>("idle");
  const [taskToken, setTaskToken] = useState("");
  const [resultUrl, setResultUrl] = useState("");
  const [taskError, setTaskError] = useState("");
  const submitLock = useRef(false);
  const busy = taskStatus === "uploading" || taskStatus === "processing" || taskStatus === "cancelling";
  useEffect(() => {
    if (!file) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(file); setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (!taskToken || taskStatus !== "processing") return;
    let active = true;
    let polling = false;
    const poll = async () => {
      if (!active || polling) return;
      polling = true;
      try {
        const response = await fetch(`/api/flashvsr/result?token=${encodeURIComponent(taskToken)}`, { cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.ok === false) throw new Error(data.error || "FlashVSR \u72b6\u6001\u67e5\u8be2\u5931\u8d25");
        if (!active) return;
        setTaskError("");
        if (data.status === "ready" && typeof data.fileUrl === "string") { setResultUrl(data.fileUrl); setTaskStatus("ready"); }
        else if (data.status === "failed") { setTaskError(data.error || c.failed); setTaskStatus("failed"); }
      } catch (error) {
        if (active) setTaskError(error instanceof Error ? error.message : c.failed);
      } finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [taskToken, taskStatus]);

  async function startUpscale() {
    if (!file || busy || submitLock.current) return;
    submitLock.current = true;
    setTaskStatus("uploading"); setTaskError(""); setResultUrl(""); setTaskToken("");
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("type", "input");
    form.append("overwrite", "false");
    try {
      const response = await fetch(`/api/flashvsr?mode=${mode}&scale=${scale}`, { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true || typeof data.taskToken !== "string") throw new Error(data.error || c.failed);
      setTaskToken(data.taskToken); setTaskStatus("processing");
    } catch (error) {
      setTaskError(error instanceof Error ? error.message : c.failed); setTaskStatus("failed");
    } finally { submitLock.current = false; }
  }

  async function cancelUpscale() {
    if (!taskToken || taskStatus !== "processing") return;
    setTaskStatus("cancelling"); setTaskError("");
    try {
      const response = await fetch("/api/flashvsr/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskToken }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true) throw new Error(data.error || c.failed);
      setTaskStatus("cancelled");
    } catch (error) { setTaskError(error instanceof Error ? error.message : c.failed); setTaskStatus("processing"); }
  }

  function selectVideo(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] || null;
    if (!selected) return;
    if (!selected.type.startsWith("video/") && !/\.(mp4|webm|mov|mkv|avi|m4v|flv|wmv)$/i.test(selected.name)) { event.target.value = ""; return; }
    setFile(selected);
    event.target.value = "";
  }

  if (view === "flashvsr") return (
    <section className="auto-content auto-tools-view">
      <button type="button" className="auto-tool-back" onClick={() => setView("catalog")}><ArrowLeft size={16} aria-hidden="true" />{c.back}</button>
      <div className="auto-tools-heading"><span className="auto-eyebrow">{c.eyebrow}</span><h2>{c.title}</h2><p>{c.intro}</p></div>
      <div className="flashvsr-layout">
        <div className="flashvsr-settings auto-panel">
          <div className="flashvsr-setting">
            <div className="flashvsr-label-row"><strong><Gauge size={17} />{c.mode}</strong><span>{c.node} 194</span></div>
            <div className="flashvsr-segment flashvsr-mode">{(["tiny", "full"] as const).map(item => <button key={item} type="button" disabled={busy} className={mode === item ? "is-active" : ""} onClick={() => setMode(item)} aria-pressed={mode === item}>{item}</button>)}</div>
            <p>{mode === "tiny" ? c.tinyHint : c.fullHint}</p>
          </div>
          <div className="flashvsr-setting">
            <div className="flashvsr-label-row"><strong><Sparkles size={17} />{c.scale}</strong><span>{c.node} 192</span></div>
            <div className="flashvsr-segment flashvsr-scale">{([2, 4, 6] as const).map(item => <button key={item} type="button" disabled={busy} className={scale === item ? "is-active" : ""} onClick={() => setScale(item)} aria-pressed={scale === item}>{item}x</button>)}</div>
            <p>{c.currentScale}<b>{scale}x</b></p>
          </div>
          <div className="flashvsr-setting">
            <div className="flashvsr-label-row"><strong><Film size={17} />{c.input}</strong><span>{c.node} 195</span></div>
            <label className={`flashvsr-upload ${file ? "has-file" : ""}`}>
              <input type="file" disabled={busy} accept="video/*,.mp4,.webm,.mov,.mkv,.avi,.m4v,.flv,.wmv" onChange={selectVideo} />
              {previewUrl ? <video src={previewUrl} controls muted playsInline /> : <span className="flashvsr-upload-empty"><Upload size={20} /><b>{c.choose}</b><small>{c.formats}</small></span>}
            </label>
            {file && <div className="flashvsr-file-row"><span>{file.name}</span><small>{formatFileSize(file.size)}</small><button type="button" disabled={busy} onClick={() => { setFile(null); setTaskStatus("idle"); }}>{c.remove}</button></div>}
          </div>
          <div className={`flashvsr-connection-note ${taskStatus === "failed" ? "is-error" : taskStatus === "ready" ? "is-ready" : ""}`} role="status"><span className="flashvsr-status-dot" /><div><strong>{taskStatus === "idle" ? c.readyTitle : taskStatus === "uploading" ? c.uploading : taskStatus === "processing" ? c.processing : taskStatus === "cancelling" ? c.cancelling : taskStatus === "ready" ? c.ready : taskStatus === "cancelled" ? c.cancelled : c.failed}</strong><p>{taskError || (taskStatus === "idle" ? c.readyBody : taskStatus === "failed" ? c.failed : "")}</p></div></div>
          <div className="flashvsr-actions"><button type="button" className="flashvsr-start" disabled={!file || busy} onClick={() => void startUpscale()} title={!file ? c.startTitle : ""}><WandSparkles size={19} />{taskStatus === "uploading" ? c.uploading : taskStatus === "processing" || taskStatus === "cancelling" ? taskStatus === "cancelling" ? c.cancelling : c.processing : c.start}</button>{taskStatus === "processing" && <button type="button" className="flashvsr-cancel" onClick={() => void cancelUpscale()}>{c.cancel}</button>}<a href={FLASHVSR_PANEL_URL} target="_blank" rel="noreferrer" className="flashvsr-console-link">{c.openConsole}<ExternalLink size={15} /></a></div>
          {taskStatus === "ready" && resultUrl && <div className="flashvsr-result"><video src={resultUrl} controls playsInline /><a href={resultUrl} download>{c.download}</a></div>}
        </div>
        <aside className="flashvsr-info auto-panel"><div className="flashvsr-info-icon"><Sparkles size={20} /></div><h3>FlashVSR</h3><p>{c.description}</p><dl><div><dt>{c.mode}</dt><dd>{mode}</dd></div><div><dt>{c.scale}</dt><dd>{scale}x</dd></div><div><dt>{c.output}</dt><dd>{c.videoFile}</dd></div></dl><small>{c.nodeNote}</small></aside>
      </div>
    </section>
  );

  // 卡片用外向箭头提示可点击入口，避免问号让用户误以为是帮助按钮。
  return <section className="auto-content auto-tools-view">
    <div className="auto-tools-heading"><span className="auto-eyebrow">{c.hubEyebrow}</span><h2>{c.hubTitle}</h2><p>{c.hubIntro}</p></div>
    <div className="auto-tool-grid">
      <button type="button" className="auto-tool-card" onClick={() => setView("flashvsr")}><span className="auto-tool-icon flash"><Sparkles size={23} /></span><span className="auto-tool-card-title">{c.upscaleTitle}</span><span className="auto-tool-card-desc">{c.upscaleDesc}</span><span className="auto-tool-card-foot">{c.videoProcessing}<ArrowUpRight size={16} aria-hidden="true" /></span></button>
      <a className="auto-tool-card" href="/h3"><span className="auto-tool-icon h3">H3</span><span className="auto-tool-card-title">{c.h3Title}</span><span className="auto-tool-card-desc">{c.h3Desc}</span><span className="auto-tool-card-foot">{c.openStudio}<ArrowUpRight size={16} aria-hidden="true" /></span></a>
    </div>
  </section>;
}
