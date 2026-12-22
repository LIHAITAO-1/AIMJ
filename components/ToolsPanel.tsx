"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import WhiteBlockTool from "@/components/WhiteBlockTool";
import { ArrowLeft, ArrowUpRight, Box, Film, Gauge, Image as ImageIcon, Sparkles, Upload, WandSparkles } from "lucide-react";

// 在工具页配置 FlashVSR，实际视频推理由服务端的 5090 工作流执行。
const c = {
  back: "\u8fd4\u56de\u5de5\u5177", eyebrow: "VIDEO ENHANCEMENT / FLASHVSR",
  title: "FlashVSR \u89c6\u9891\u8d85\u5206", intro: "\u5c06\u4f4e\u6e05\u89c6\u9891\u653e\u5927\u5e76\u589e\u5f3a\u7ec6\u8282\u3002",
  mode: "\u6a21\u5f0f", scale: "\u8d85\u5206\u500d\u7387", input: "\u8f93\u5165\u89c6\u9891", output: "\u8f93\u51fa\u89c6\u9891",
  tinyHint: "tiny\uff1a\u66f4\u5feb\u901f\u5ea6", fullHint: "full\uff1a\u66f4\u9ad8\u8d28\u91cf\uff08\u5904\u7406\u65f6\u95f4\u8f83\u957f\uff09",
  choose: "\u9009\u62e9\u6216\u62d6\u5165\u89c6\u9891", formats: "\u652f\u6301 MP4\u3001WebM\u3001MOV\u3001MKV \u7b49\u5e38\u89c1\u683c\u5f0f", remove: "\u79fb\u9664",
  readyTitle: "准备就绪", readyBody: "\u9009\u62e9\u89c6\u9891\u5e76\u786e\u8ba4\u6a21\u5f0f\u548c\u500d\u7387\uff0c\u4efb\u52a1\u5b8c\u6210\u540e\u4f1a\u5728\u672c\u9875\u663e\u793a\u7ed3\u679c\u3002",
  uploading: "\u6b63\u5728\u4e0a\u4f20\u89c6\u9891\u5e76\u63d0\u4ea4\u4efb\u52a1...", processing: "5090 \u6b63\u5728\u5904\u7406\u89c6\u9891\u5206\u6bb5\uff0c\u5b8c\u6210\u540e\u4f1a\u81ea\u52a8\u5408\u5e76\u3002", ready: "\u8d85\u5206\u5b8c\u6210", failed: "\u5904\u7406\u5931\u8d25", cancelled: "\u4efb\u52a1\u5df2\u53d6\u6d88", cancelling: "\u6b63\u5728\u53d6\u6d88...", cancel: "\u53d6\u6d88\u4efb\u52a1", download: "\u4e0b\u8f7d\u7ed3\u679c",
  start: "\u5f00\u59cb\u89c6\u9891\u8d85\u5206", startTitle: "\u8bf7\u5148\u9009\u62e9\u89c6\u9891",
  outputWaiting: "\u8d85\u5206\u7ed3\u679c\u5c06\u663e\u793a\u5728\u8fd9\u91cc",
  hubEyebrow: "WORKSPACE / TOOLS", hubTitle: "\u5de5\u5177", hubIntro: "\u56fe\u50cf\u3001\u89c6\u9891\u4e0e\u97f3\u9891\u5de5\u4f5c\u6d41\u3002",
  upscaleTitle: "FlashVSR \u89c6\u9891\u8d85\u5206", upscaleDesc: "\u5c06\u89c6\u9891\u653e\u5927\u5e76\u589e\u5f3a\u7ec6\u8282\uff0c\u652f\u6301 tiny/full \u4e0e 2x\u30014x\u30016x\u3002",
  videoProcessing: "\u89c6\u9891\u5904\u7406", h3Title: "MiniMax H3 \u89c6\u9891\u751f\u6210", h3Desc: "\u8fdb\u5165 H3 \u5de5\u4f5c\u53f0\uff0c\u4f7f\u7528\u6587\u5b57\u3001\u56fe\u7247\u6216\u53c2\u8003\u7d20\u6750\u751f\u6210\u89c6\u9891\u3002",
  openStudio: "\u6253\u5f00\u5de5\u4f5c\u53f0", imageTitle: "5090 \u6587\u751f\u56fe", imageDesc: "\u4f7f\u7528 Qwen 2512 \u56fe\u50cf\u5de5\u4f5c\u6d41\uff0c\u63d0\u4ea4\u63d0\u793a\u8bcd\u751f\u6210\u56fe\u7247\u3002",
  imageIntro: "\u586b\u5199\u63cf\u8ff0\u5e76\u63d0\u4ea4\u751f\u6210\uff0c\u5b8c\u6210\u540e\u53ef\u9884\u89c8\u6216\u4e0b\u8f7d\u3002", prompt: "\u56fe\u50cf\u63cf\u8ff0", promptHint: "\u63cf\u8ff0\u4e3b\u4f53\u3001\u6784\u56fe\u3001\u5149\u7ebf\u548c\u98ce\u683c...", generateImage: "\u751f\u6210\u56fe\u7247", generatingImage: "\u6b63\u5728\u751f\u6210...", imageQueued: "5090 \u56fe\u50cf\u5de5\u4f5c\u6d41\u6b63\u5728\u5904\u7406\u3002", imageReady: "\u56fe\u7247\u5df2\u751f\u6210", imageFailed: "\u56fe\u7247\u751f\u6210\u5931\u8d25", imageWaiting: "\u751f\u6210\u7ed3\u679c\u5c06\u663e\u793a\u5728\u8fd9\u91cc", pendingTitle: "\u5de5\u4f5c\u6d41\u5f85\u63a5\u5165", pendingDesc: "\u5f53\u524d\u90e8\u7f72\u672a\u914d\u7f6e\u8be5\u5de5\u4f5c\u6d41\u63d0\u4ea4\u4e0e\u7ed3\u679c\u63a5\u53e3\u3002"
};

type ToolView = "catalog" | "flashvsr" | "text2image" | "whiteblock";
type UpscaleMode = "tiny" | "full" | "preview";
type Scale = 2 | 4 | 6;
type TaskStatus = "idle" | "uploading" | "processing" | "cancelling" | "ready" | "failed" | "cancelled";
type ApiResponse = Record<string, unknown>;
// 保留服务端原始错误；代理返回 HTML 或空响应时也展示 HTTP 状态，避免界面只显示“处理失败”。
async function readApiResponse(response: Response): Promise<ApiResponse> {
  const text = await response.text();
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? data as ApiResponse : { error: text.slice(0, 1200) };
  } catch {
    const detail = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 800);
    return { error: detail || `\u670d\u52a1\u5668\u8fd4\u56de\u4e86\u65e0\u6cd5\u89e3\u6790\u7684\u54cd\u5e94\uff08HTTP ${response.status}\uff09` };
  }
}
function errorText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return errorText(record.message || record.error) || JSON.stringify(value);
  }
  return "";
}
function formatFileSize(size: number) { return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`; }

export default function ToolsPanel() {
  const [view, setView] = useState<ToolView>("catalog");
  const [mode, setMode] = useState<UpscaleMode>("tiny");
  const [scale, setScale] = useState<Scale>(2);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [taskStatus, setTaskStatus] = useState<TaskStatus>("idle");
  const [taskToken, setTaskToken] = useState("");
  const [resultUrl, setResultUrl] = useState("");
  const [taskError, setTaskError] = useState("");
  const [taskProgress, setTaskProgress] = useState(0);
  const [taskMessage, setTaskMessage] = useState("");
  const [imagePrompt, setImagePrompt] = useState("");
  const [imageTaskId, setImageTaskId] = useState("");
  const [imageStatus, setImageStatus] = useState<TaskStatus>("idle");
  const [imageResult, setImageResult] = useState("");
  const [imageError, setImageError] = useState("");
  const submitLock = useRef(false);
  const busy = taskStatus === "uploading" || taskStatus === "processing" || taskStatus === "cancelling";
  useEffect(() => {
    try {
      const token = window.sessionStorage.getItem("aimj:upscale-task");
      if (token) { setTaskToken(token); setTaskStatus("processing"); }
    } catch { /* 存储不可用时仍可正常提交 */ }
  }, []);
  useEffect(() => {
    try {
      if (taskStatus === "processing" && taskToken) window.sessionStorage.setItem("aimj:upscale-task", taskToken);
      if (["cancelled", "ready", "failed"].includes(taskStatus)) window.sessionStorage.removeItem("aimj:upscale-task");
    } catch { /* 当前标签页继续轮询 */ }
  }, [taskStatus, taskToken]);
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
        const data = await readApiResponse(response);
        if (!response.ok || data.ok === false) throw new Error(errorText(data.error) || `\u72b6\u6001\u67e5\u8be2\u5931\u8d25\uff08HTTP ${response.status}\uff09`);
        if (!active) return;
        setTaskError("");
        if (data.status === "ready" && typeof data.fileUrl === "string") { setResultUrl(data.fileUrl); setTaskProgress(1); setTaskMessage(errorText(data.message)); setTaskStatus("ready"); }
        else if (data.status === "processing") {
          setTaskProgress(typeof data.progress === "number" ? Math.max(0, Math.min(1, data.progress)) : 0);
          setTaskMessage(typeof data.message === "string" ? data.message : c.processing);
        }
        else if (data.status === "cancelled") { setTaskMessage(""); setTaskStatus("cancelled"); }
        else if (data.status === "failed") {
          setTaskError(errorText(data.error) || "\u670d\u52a1\u5668\u5df2\u6807\u8bb0\u4efb\u52a1\u5931\u8d25\uff0c\u4f46\u672a\u8fd4\u56de\u5177\u4f53\u539f\u56e0\uff1b\u8bf7\u91cd\u8bd5\u6216\u67e5\u770b 5090 ComfyUI \u6267\u884c\u65e5\u5fd7");
          setTaskStatus("failed");
        }
      } catch (error) {
        if (active) setTaskError(error instanceof Error ? error.message : c.failed);
      } finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [taskToken, taskStatus]);

  useEffect(() => {
    if (!imageTaskId || imageStatus !== "processing") return;
    let active = true;
    let polling = false;
    const poll = async () => {
      if (!active || polling) return;
      polling = true;
      try {
        const response = await fetch("/api/auto/images/result", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: imageTaskId }), cache: "no-store" });
        const data = await readApiResponse(response);
        if (!response.ok || data.ok !== true) throw new Error(errorText(data.error) || `\u56fe\u7247\u72b6\u6001\u67e5\u8be2\u5931\u8d25\uff08HTTP ${response.status}\uff09`);
        if (!active) return;
        if (data.status === "ready" && typeof data.imageUrl === "string") { setImageResult(data.imageUrl); setImageStatus("ready"); }
        else if (data.status === "failed") { setImageError(errorText(data.error) || c.imageFailed); setImageStatus("failed"); }
      } catch (error) {
        if (active) setImageError(error instanceof Error ? error.message : c.imageFailed);
      } finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [imageTaskId, imageStatus]);

  async function startImageGeneration() {
    const prompt = imagePrompt.trim();
    if (!prompt || imageStatus === "uploading" || imageStatus === "processing") return;
    setImageStatus("uploading"); setImageError(""); setImageResult(""); setImageTaskId("");
    try {
      const response = await fetch("/api/auto/images", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "text2image", prompt }) });
      const data = await readApiResponse(response);
      if (!response.ok || data.ok !== true || typeof data.taskId !== "string") throw new Error(errorText(data.error) || `\u4efb\u52a1\u63d0\u4ea4\u5931\u8d25\uff08HTTP ${response.status}\uff09`);
      setImageTaskId(data.taskId); setImageStatus("processing");
    } catch (error) {
      setImageError(error instanceof Error ? error.message : c.imageFailed); setImageStatus("failed");
    }
  }

  async function startUpscale() {
    if (!file || busy || submitLock.current) return;
    submitLock.current = true;
    setTaskStatus("uploading"); setTaskError(""); setTaskMessage(""); setTaskProgress(0); setResultUrl(""); setTaskToken("");
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("type", "input");
    form.append("overwrite", "false");
    try {
      const response = await fetch(`/api/flashvsr?mode=${mode}&scale=${scale}`, { method: "POST", body: form });
      const data = await readApiResponse(response);
      if (!response.ok || data.ok !== true || typeof data.taskToken !== "string") throw new Error(errorText(data.error) || `\u4efb\u52a1\u63d0\u4ea4\u5931\u8d25\uff08HTTP ${response.status}\uff0c\u670d\u52a1\u5668\u672a\u63d0\u4f9b\u9519\u8bef\u8be6\u60c5\uff09`);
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
    setResultUrl(""); setTaskMessage(""); setTaskError(""); setTaskStatus("idle"); setTaskToken("");
    setFile(selected);
    event.target.value = "";
  }

  if (view === "whiteblock") return <WhiteBlockTool onBack={() => setView("catalog")} />;

  if (view === "text2image") return (
    <section className="auto-content auto-tools-view">
      <button type="button" className="auto-tool-back" onClick={() => setView("catalog")}><ArrowLeft size={16} aria-hidden="true" />{c.back}</button>
      <div className="auto-tools-heading"><span className="auto-eyebrow">IMAGE GENERATION / 5090</span><h2>{c.imageTitle}</h2><p>{c.imageIntro}</p></div>
      <div className="flashvsr-workspace image-workspace">
        <label className="image-prompt-field"><span>{c.prompt}</span><textarea maxLength={6000} value={imagePrompt} disabled={imageStatus === "uploading" || imageStatus === "processing"} onChange={event => setImagePrompt(event.target.value)} placeholder={c.promptHint} /><small>{imagePrompt.length}/6000</small></label>
        <div className={`flashvsr-connection-note ${imageStatus === "failed" ? "is-error" : imageStatus === "ready" ? "is-ready" : ""}`} role="status"><span className="flashvsr-status-dot" /><div><strong>{imageStatus === "idle" ? "5090 \u5de5\u4f5c\u6d41\u5df2\u8fde\u63a5" : imageStatus === "uploading" ? c.generatingImage : imageStatus === "processing" ? c.imageQueued : imageStatus === "ready" ? c.imageReady : c.imageFailed}</strong><p>{imageError || (imageStatus === "idle" ? c.imageIntro : "")}</p></div></div>
        <div className="flashvsr-actions"><button type="button" className="flashvsr-start" disabled={!imagePrompt.trim() || imageStatus === "uploading" || imageStatus === "processing"} onClick={() => void startImageGeneration()}><WandSparkles size={19} />{imageStatus === "uploading" || imageStatus === "processing" ? c.generatingImage : c.generateImage}</button></div>
        <div className="image-result-panel"><div className="flashvsr-label-row"><strong><ImageIcon size={17} aria-hidden="true" />{"\u751f\u6210\u7ed3\u679c"}</strong>{imageResult && <a className="flashvsr-download-link" href={imageResult} download>{c.download}</a>}</div>{imageResult ? <img src={imageResult} alt="5090 \u751f\u6210\u7684\u56fe\u7247" /> : <span>{imageStatus === "processing" ? c.imageQueued : c.imageWaiting}</span>}</div>
      </div>
    </section>
  );

  // 先并排展示输入与结果，再把常用参数放在预览下方，便于前后对比。
  if (view === "flashvsr") return (
    <section className="auto-content auto-tools-view">
      <button type="button" className="auto-tool-back" onClick={() => setView("catalog")}><ArrowLeft size={16} aria-hidden="true" />{c.back}</button>
      <div className="auto-tools-heading"><span className="auto-eyebrow">{c.eyebrow}</span><h2>{c.title}</h2><p>{c.intro}</p></div>
      <div className="flashvsr-workspace">
        <div className="flashvsr-video-compare">
          <div className="flashvsr-video-panel">
            <div className="flashvsr-label-row"><strong><Film size={17} />{c.input}</strong></div>
            <label className={`flashvsr-upload ${file ? "has-file" : ""}`}>
              <input type="file" disabled={busy} accept="video/*,.mp4,.webm,.mov,.mkv,.avi,.m4v,.flv,.wmv" onChange={selectVideo} />
              {previewUrl ? <video src={previewUrl} controls muted playsInline /> : <span className="flashvsr-upload-empty"><Upload size={20} /><b>{c.choose}</b><small>{c.formats}</small></span>}
            </label>
            {file && <div className="flashvsr-file-row"><span>{file.name}</span><small>{formatFileSize(file.size)}</small><button type="button" disabled={busy} onClick={() => { setFile(null); setTaskStatus("idle"); }}>{c.remove}</button></div>}
          </div>
          <div className="flashvsr-video-panel">
            <div className="flashvsr-label-row"><strong><Sparkles size={17} />{c.output}</strong>{resultUrl && <a className="flashvsr-download-link" href={resultUrl} download>{c.download}</a>}</div>
            <div className={`flashvsr-output-preview ${resultUrl ? "has-result" : ""}`}>
              {resultUrl ? <video src={resultUrl} controls playsInline /> : <span><Film size={22} /><b>{busy ? "处理中" : c.outputWaiting}</b></span>}
            </div>
          </div>
        </div>
        <div className="flashvsr-options-row">
          <div className="flashvsr-setting">
            <div className="flashvsr-label-row"><strong><Gauge size={17} />{c.mode}</strong></div>
            <div className="flashvsr-segment flashvsr-mode">{(["preview", "tiny", "full"] as const).map(item => <button key={item} type="button" disabled={busy} className={mode === item ? "is-active" : ""} onClick={() => setMode(item)} aria-pressed={mode === item}>{item === "preview" ? "快速预览" : item === "tiny" ? "AI 快速" : "AI 精细"}</button>)}</div>
            <p>{mode === "preview" ? "Lanczos 插值放大，最高 4K。无需 GPU，不补画细节。" : mode === "tiny" ? c.tinyHint : c.fullHint}</p>
          </div>
          <div className="flashvsr-setting">
            <label className="flashvsr-label-row" htmlFor="flashvsr-scale"><strong><Sparkles size={17} />{c.scale}</strong></label>
            <select id="flashvsr-scale" className="flashvsr-scale-select" value={scale} disabled={busy} onChange={event => setScale(Number(event.target.value) as Scale)}>
              {[2, 4, 6].map(item => <option key={item} value={item}>{item}x</option>)}
            </select>
          </div>
        </div>
         <div className={`flashvsr-connection-note ${taskStatus === "failed" ? "is-error" : taskStatus === "ready" ? "is-ready" : ""}`} role="status"><span className="flashvsr-status-dot" /><div><strong>{taskStatus === "idle" ? c.readyTitle : taskStatus === "uploading" ? c.uploading : taskStatus === "processing" ? "正在处理视频" : taskStatus === "cancelling" ? c.cancelling : taskStatus === "ready" ? c.ready : taskStatus === "cancelled" ? c.cancelled : c.failed}</strong><p>{taskError || taskMessage || (taskStatus === "idle" ? c.readyBody : taskStatus === "failed" ? c.failed : "")}</p>{taskStatus === "processing" && taskProgress > 0 && <div className="flashvsr-progress" aria-label={`\u5df2\u5b8c\u6210 ${Math.round(taskProgress * 100)}%`}><span style={{ width: `${Math.round(taskProgress * 100)}%` }} /></div>}</div></div>
        <div className="flashvsr-actions"><button type="button" className="flashvsr-start" disabled={!file || busy} onClick={() => void startUpscale()} title={!file ? c.startTitle : ""}><WandSparkles size={19} />{taskStatus === "uploading" ? c.uploading : taskStatus === "processing" || taskStatus === "cancelling" ? taskStatus === "cancelling" ? c.cancelling : "处理中" : mode === "preview" ? "生成快速预览" : c.start}</button>{taskStatus === "processing" && <button type="button" className="flashvsr-cancel" onClick={() => void cancelUpscale()}>{c.cancel}</button>}</div>
      </div>
    </section>
  );
  // 卡片用外向箭头提示可点击入口，避免问号让用户误以为是帮助按钮。
  return <section className="auto-content auto-tools-view">
    <div className="auto-tools-heading"><span className="auto-eyebrow">{c.hubEyebrow}</span><h2>{c.hubTitle}</h2><p>{c.hubIntro}</p></div>
    <div className="auto-tool-grid">
      <button type="button" className="auto-tool-card" onClick={() => setView("whiteblock")}><span className="auto-tool-icon whiteblock"><Box size={22} aria-hidden="true" /></span><span className="auto-tool-card-title">图片生成白模视频</span><span className="auto-tool-card-desc">上传参考图并输入提示词，提交到 RTX 5090 生成白模动画及可旋转下载的 3D 模型。</span><span className="auto-tool-card-foot">Blender / 3D 工作流<ArrowUpRight size={16} aria-hidden="true" /></span></button>
      <button type="button" className="auto-tool-card" onClick={() => setView("text2image")}><span className="auto-tool-icon image"><ImageIcon size={22} aria-hidden="true" /></span><span className="auto-tool-card-title">{c.imageTitle}</span><span className="auto-tool-card-desc">{c.imageDesc}</span><span className="auto-tool-card-foot">{"\u56fe\u50cf\u751f\u6210"}<ArrowUpRight size={16} aria-hidden="true" /></span></button>
      <button type="button" className="auto-tool-card" onClick={() => setView("flashvsr")}><span className="auto-tool-icon flash"><Sparkles size={23} /></span><span className="auto-tool-card-title">{c.upscaleTitle}</span><span className="auto-tool-card-desc">{c.upscaleDesc}</span><span className="auto-tool-card-foot">{c.videoProcessing}<ArrowUpRight size={16} aria-hidden="true" /></span></button>
      <a className="auto-tool-card" href="/h3"><span className="auto-tool-icon h3">H3</span><span className="auto-tool-card-title">{c.h3Title}</span><span className="auto-tool-card-desc">{c.h3Desc}</span><span className="auto-tool-card-foot">{c.openStudio}<ArrowUpRight size={16} aria-hidden="true" /></span></a>
    </div>
  </section>;
}
