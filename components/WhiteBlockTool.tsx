"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { ArrowLeft, Download, Film, ImagePlus, LoaderCircle, Rotate3D, Sparkles, Upload, WandSparkles } from "lucide-react";

const ModelViewer = dynamic(() => import("@/components/WhiteBlockModelViewer"), { ssr: false, loading: () => <div className="whiteblock-model-loading">正在载入 3D 模型…</div> });
type Status = "idle" | "uploading" | "queued" | "processing" | "ready" | "failed";
type FileResult = { name: string; url: string };
type ApiData = { ok?: boolean; taskId?: string; status?: string; progress?: number; mode?: string; error?: unknown; files?: FileResult[] };
const supported = new Set(["image/png", "image/jpeg", "image/webp", "image/bmp"]);
const formats = [
  { name: "GLB", file: "model.glb", help: "网页预览 / 通用三维" },
  { name: "OBJ", file: "model.obj", help: "通用建模交换" },
  { name: "STL", file: "model.stl", help: "3D 打印网格" },
  { name: "BLEND", file: "scene.blend", help: "可编辑 Blender 工程" },
];
async function readJson(response: Response): Promise<ApiData> {
  const text = await response.text();
  try { return JSON.parse(text) as ApiData; } catch { return { error: text.slice(0, 600) || `HTTP ${response.status}` }; }
}
function message(error: unknown) { return typeof error === "string" ? error : error && typeof error === "object" && "message" in error ? String((error as {message: unknown}).message) : "生成失败，请稍后重试"; }
function sizeLabel(bytes: number) { return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }

export default function WhiteBlockTool({ onBack }: { onBack: () => void }) {
  const [images, setImages] = useState<File[]>([]);
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(8);
  const [quality, setQuality] = useState("standard");
  const [status, setStatus] = useState<Status>("idle");
  const [taskId, setTaskId] = useState("");
  const [progress, setProgress] = useState(0);
  const [isMockResult, setIsMockResult] = useState(false);
  const [results, setResults] = useState<FileResult[]>([]);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [modelFormat, setModelFormat] = useState("GLB");
  const picker = useRef<HTMLInputElement>(null);
  const locked = status === "uploading" || status === "queued" || status === "processing";
  const previews = useMemo(() => images.map(file => ({ file, url: URL.createObjectURL(file) })), [images]);
  useEffect(() => () => previews.forEach(item => URL.revokeObjectURL(item.url)), [previews]);

  function addFiles(list: FileList | File[]) {
    const accepted = Array.from(list).filter(file => supported.has(file.type.toLowerCase()));
    if (accepted.length !== list.length) setError("有文件格式不支持，请选择 PNG、JPG、WEBP 或 BMP 图片");
    setImages(current => [...current, ...accepted].slice(0, 8));
  }
  function selectFiles(event: ChangeEvent<HTMLInputElement>) { if (event.target.files) addFiles(event.target.files); event.target.value = ""; }
  function dropFiles(event: DragEvent<HTMLDivElement>) { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }
  function removeImage(index: number) { setImages(current => current.filter((_, item) => item !== index)); }
  const result = (name: string) => results.find(item => item.name === name)?.url || "";

  async function submit() {
    if (locked || !images.length || !prompt.trim()) return;
    setStatus("uploading"); setError(""); setResults([]); setTaskId(""); setProgress(0); setIsMockResult(false);
    const body = new FormData(); body.set("prompt", prompt.trim()); body.set("duration", String(duration)); body.set("quality", quality);
    images.forEach(file => body.append("images", file, file.name));
    try {
      const response = await fetch("/api/auto/whiteblock", { method: "POST", body });
      const data = await readJson(response);
      if (!response.ok || data.ok !== true || typeof data.taskId !== "string") throw new Error(message(data.error));
      setTaskId(data.taskId); setStatus(data.status === "processing" ? "processing" : "queued"); setIsMockResult(data.mode === "mock");
    } catch (cause) { setError(message(cause)); setStatus("failed"); }
  }

  useEffect(() => {
    if (!taskId || !(status === "queued" || status === "processing")) return;
    let active = true; let busy = false;
    const poll = async () => {
      if (!active || busy) return; busy = true;
      try {
        const response = await fetch(`/api/auto/whiteblock/${encodeURIComponent(taskId)}`, { cache: "no-store" });
        const data = await readJson(response);
        if (!response.ok || data.ok !== true) throw new Error(message(data.error));
        if (!active) return;
        setProgress(typeof data.progress === "number" ? data.progress : 0);
        if (data.mode === "mock") setIsMockResult(true);
        if (data.status === "ready" && Array.isArray(data.files)) { setResults(data.files); setStatus("ready"); }
        else if (data.status === "failed") { setError(message(data.error)); setStatus("failed"); }
        else setStatus(data.status === "processing" ? "processing" : "queued");
      } catch (cause) { if (active) setError(message(cause)); }
      finally { busy = false; }
    };
    void poll(); const timer = window.setInterval(() => void poll(), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [taskId, status]);

  return <section className="auto-content auto-tools-view whiteblock-tool">
    <button type="button" className="auto-tool-back" onClick={onBack}><ArrowLeft size={16} />返回工具</button>
    <div className="auto-tools-heading"><span className="auto-eyebrow">BLENDER / GPU BLOCKOUT</span><h2>图片生成白模视频</h2><p>上传一张或多张参考图，描述场景与动作，生成可预览、可下载的白模视频及 3D 模型。</p></div>
    <div className="whiteblock-workspace">
      <div className="whiteblock-input-card">
        <div className="whiteblock-section-title"><span><ImagePlus size={18} />参考图片</span><small>{images.length}/8</small></div>
        <div className={`whiteblock-dropzone ${dragging ? "is-dragging" : ""}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={dropFiles}>
          <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/bmp" multiple hidden onChange={selectFiles} disabled={locked} />
          <Upload size={21} /><b>拖放图片到这里，或浏览文件</b><small>PNG / JPG / WEBP / BMP · 最多 8 张，每张 12 MB</small>
          <button type="button" disabled={locked || images.length >= 8} onClick={() => picker.current?.click()}>选择图片</button>
        </div>
        {previews.length > 0 && <div className="whiteblock-image-list">{previews.map(({file,url},index) => <div className="whiteblock-image-thumb" key={`${file.name}-${index}`}><img src={url} alt={`参考图 ${index+1}`} /><span title={file.name}>{file.name}</span><small>{sizeLabel(file.size)}</small><button type="button" disabled={locked} onClick={() => removeImage(index)} aria-label={`移除 ${file.name}`}>×</button></div>)}</div>}
        <label className="whiteblock-prompt"><span><Sparkles size={17} />场景与动作提示词</span><textarea maxLength={6000} value={prompt} disabled={locked} onChange={event => setPrompt(event.target.value)} placeholder="描述场景主体、空间关系、人物/车辆动作和运镜。例如：雨天公交站，一辆轿车驶入停靠，人物上车后关门，车辆驶离；先道路侧跟拍，再切乘客侧近景，最后跟随车辆离开。" /><small>{prompt.length}/6000</small></label>
        <div className="whiteblock-options"><label>视频时长<select value={duration} disabled={locked} onChange={event => setDuration(Number(event.target.value))}>{[6,8,10,12].map(value => <option key={value} value={value}>{value} 秒</option>)}</select></label><label>渲染质量<select value={quality} disabled={locked} onChange={event => setQuality(event.target.value)}><option value="draft">快速预览 · 854×480</option><option value="standard">标准成片 · 1280×720</option></select></label></div>
        <div className={`whiteblock-notice ${status === "failed" ? "is-error" : status === "ready" ? "is-ready" : ""}`} role="status"><span className="whiteblock-status-dot" /><div><b>{status === "uploading" ? "正在上传参考图…" : status === "queued" ? "任务已排队…" : status === "processing" ? `${isMockResult ? "模拟任务处理中" : "RTX 5090 正在生成"} · ${progress}%` : status === "ready" ? (isMockResult ? "模拟任务完成" : "生成完成") : status === "failed" ? "生成失败" : "GPU 白模工作节点"}</b><p>{error || (status === "idle" ? "图片作为场景参考保存到工程；当前生成器按提示词中的场景要素组装可编辑的程序化白模，不是精确的单图三维重建。" : status === "ready" && isMockResult ? "当前为无算力模拟模式：这里展示的是预置演示视频和模型，不是根据本次上传的图片与提示词生成的结果。" : status === "failed" ? "请检查工作节点连接后重试。" : "")}</p></div></div>
        {locked && <div className="whiteblock-progress"><i style={{ width: `${Math.max(4,progress)}%` }} /></div>}
        <button type="button" className="whiteblock-submit" disabled={locked || !images.length || !prompt.trim()} onClick={() => void submit()}>{locked ? <><LoaderCircle size={18} className="is-spinning" />{status === "uploading" ? "正在提交…" : "正在生成…"}</> : <><WandSparkles size={18} />生成白模视频与模型</>}</button>
      </div>
      <div className="whiteblock-output-grid">
        <article className="whiteblock-output-card"><div className="whiteblock-section-title"><span><Film size={18} />白模视频</span>{result("whiteblock-video.mp4") && <a href={result("whiteblock-video.mp4")} download><Download size={15} />下载 MP4</a>}</div><div className="whiteblock-video-output">{result("whiteblock-video.mp4") ? <video src={result("whiteblock-video.mp4")} controls playsInline /> : <div><Film size={25} /><b>{locked ? "渲染完成后在此播放" : "视频结果预览"}</b><small>MP4 · 24 fps</small></div>}</div></article>
        <article className="whiteblock-output-card"><div className="whiteblock-section-title"><span><Rotate3D size={18} />白模 3D 模型</span>{result("model.glb") && <a href={result(formats.find(item => item.name === modelFormat)?.file || "model.glb")} download><Download size={15} />下载 {modelFormat}</a>}</div>{result("model.glb") ? <ModelViewer url={result("model.glb")} /> : <div className="whiteblock-model-placeholder"><Rotate3D size={28} /><b>{locked ? "模型生成完成后可旋转查看" : "3D 模型结果预览"}<small>拖动旋转 · 滚轮缩放</small></b></div>}{results.length > 0 && <div className="whiteblock-format-row"><span>下载格式</span>{formats.map(item => <button type="button" key={item.name} className={modelFormat === item.name ? "is-active" : ""} title={item.help} onClick={() => setModelFormat(item.name)}>{item.name}</button>)}</div>}</article>
      </div>
    </div>
  </section>;
}
