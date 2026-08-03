"use client";

import { useEffect, useRef, useState } from "react";

type Mode = "text2video" | "image2video-first" | "image2video-first-last";
type Ratio = "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
type ImageSlot = "single" | "start" | "end";

const MODES: Array<{ id: Mode; label: string; eyebrow: string; description: string }> = [
  { id: "text2video", label: "Text", eyebrow: "文字生视频", description: "只用一段描述，生成完整动态镜头。" },
  { id: "image2video-first", label: "Image", eyebrow: "单图生视频", description: "让一张画面自然动起来，保持主体和构图。" },
  { id: "image2video-first-last", label: "Reference", eyebrow: "首尾帧生视频", description: "指定起点和终点，生成连续的镜头变化。" },
];

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export default function PublicH3Studio() {
  const [mode, setMode] = useState<Mode>("text2video");
  const [prompt, setPrompt] = useState("");
  const [camera, setCamera] = useState("");
  const [duration, setDuration] = useState(2);
  const [ratio, setRatio] = useState<Ratio>("16:9");
  const [images, setImages] = useState<Record<ImageSlot, string>>({ single: "", start: "", end: "" });
  const [previews, setPreviews] = useState<Record<ImageSlot, string>>({ single: "", start: "", end: "" });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [taskId, setTaskId] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
  }, []);

  async function uploadImage(slot: ImageSlot, file: File) {
    if (!file.type.startsWith("image/")) {
      setError("请选择图片文件");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError("图片不能超过 12MB");
      return;
    }
    setError("");
    const dataUrl = await readDataUrl(file);
    setPreviews((prev) => ({ ...prev, [slot]: dataUrl }));
    try {
      const response = await fetch("/api/public/h3/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl, filename: file.name.replace(/\.[^.]+$/, "") }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "图片上传失败");
      setImages((prev) => ({ ...prev, [slot]: data.url }));
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "图片上传失败");
      setImages((prev) => ({ ...prev, [slot]: dataUrl }));
    }
  }

  function clearSlot(slot: ImageSlot) {
    setImages((prev) => ({ ...prev, [slot]: "" }));
    setPreviews((prev) => ({ ...prev, [slot]: "" }));
  }

  async function pollResult(id: string): Promise<boolean> {
    const response = await fetch("/api/public/h3/video/result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: id }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "查询视频状态失败");
    if (data.status === "failed") throw new Error(data.error || "H3 工作流执行失败");
    if (data.status === "ready" && data.videoUrl) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      setVideoUrl(data.videoUrl);
      setStatus("视频已生成");
      setBusy(false);
      return true;
    } else {
      setStatus("H3 正在生成中，请保持页面打开…");
      return false;
    }
  }

  async function generate() {
    if (!prompt.trim()) {
      setError("请先填写视频描述");
      return;
    }
    if (mode === "image2video-first" && !images.single) {
      setError("请上传或填写一张参考图");
      return;
    }
    if (mode === "image2video-first-last" && (!images.start || !images.end)) {
      setError("首尾帧模式需要首帧和尾帧两张图片");
      return;
    }
    setBusy(true);
    setError("");
    setVideoUrl("");
    setStatus("正在提交到 AutoDL…");
    try {
      const body: Record<string, unknown> = {
        mode,
        prompt: prompt.trim(),
        duration,
        videoAspectRatio: ratio,
      };
      if (mode === "image2video-first") body.imageUrl = images.single;
      if (mode === "image2video-first-last") {
        body.startImageUrl = images.start;
        body.endImageUrl = images.end;
      }
      if (camera.trim()) body.cameraScript = camera.trim();
      const response = await fetch("/api/public/h3/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok || !data.ok || !data.taskId) throw new Error(data.error || "视频任务提交失败");
      setTaskId(data.taskId);
      const ready = await pollResult(data.taskId);
      if (!ready && !pollRef.current) {
        pollRef.current = setInterval(() => {
          void pollResult(data.taskId).catch((pollError) => {
            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = null;
            setBusy(false);
            setError(pollError instanceof Error ? pollError.message : "视频生成失败");
          });
        }, 4000);
      }
    } catch (generationError) {
      setBusy(false);
      setError(generationError instanceof Error ? generationError.message : "视频生成失败");
    }
  }

  function reset() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setPrompt("");
    setCamera("");
    setImages({ single: "", start: "", end: "" });
    setPreviews({ single: "", start: "", end: "" });
    setVideoUrl("");
    setTaskId("");
    setStatus("");
    setError("");
    setBusy(false);
  }

  const slot = (name: ImageSlot, label: string) => (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-white">{label}</span>
        {previews[name] && <button type="button" className="text-xs text-slate-400 hover:text-white" onClick={() => clearSlot(name)}>移除</button>}
      </div>
      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/15 bg-black/20">
        {previews[name] ? <img src={previews[name]} alt="" className="h-full w-full object-contain" /> : <span className="text-xs text-slate-500">尚未选择图片</span>}
        <label className="absolute bottom-2 right-2 cursor-pointer rounded-lg bg-black/70 px-3 py-1.5 text-xs text-white hover:bg-black/90">
          上传图片
          <input type="file" accept="image/*" className="hidden" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadImage(name, file);
            event.currentTarget.value = "";
          }} />
        </label>
      </div>
      <input className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-white outline-none placeholder:text-slate-600" value={images[name].startsWith("data:") ? "" : images[name]} onChange={(event) => {
        setImages((prev) => ({ ...prev, [name]: event.target.value }));
        setPreviews((prev) => ({ ...prev, [name]: event.target.value }));
      }} placeholder="或粘贴图片 URL" />
    </div>
  );

  return (
    <main className="min-h-screen bg-stage px-4 py-6 text-white sm:px-6 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8 flex flex-col gap-5 border-b border-white/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="section-kicker">PUBLIC H3 STUDIO</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">MiniMax H3 视频生成</h1>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-stage-soft">直接使用 RTX 4090 上的 H3，把文字、单张图片或首尾帧变成动态镜头。</p>
          </div>
          <div className="rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-xs leading-6 text-emerald-100">无需登录 · 结果仅在当前页面展示</div>
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
          <section className="glass-card">
            <div className="mb-5 grid gap-2 sm:grid-cols-3">
              {MODES.map((item) => (
                <button key={item.id} type="button" data-selected={mode === item.id} className="glass-option text-left" onClick={() => { setMode(item.id); setError(""); setVideoUrl(""); }}>
                  <span className="text-xs uppercase tracking-[0.15em] text-stage-cyan">{item.label}</span>
                  <span className="mt-2 block font-medium text-white">{item.eyebrow}</span>
                  <span className="mt-1 block text-xs leading-5 text-stage-soft">{item.description}</span>
                </button>
              ))}
            </div>

            <label className="field-label" htmlFor="h3-prompt">视频描述</label>
            <textarea id="h3-prompt" className="input min-h-44 resize-y" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="例如：黄昏时分，少女沿着海边慢慢奔跑，镜头从侧面平滑跟拍，发丝被海风吹起，电影感自然光。" />

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="field-label">画面比例</label>
                <div className="flex flex-wrap gap-2">
                  {(["16:9", "9:16", "4:3", "3:4", "1:1"] as Ratio[]).map((item) => <button key={item} type="button" data-selected={ratio === item} className="glass-pill text-sm" onClick={() => setRatio(item)}>{item}</button>)}
                </div>
              </div>
              <div>
                <label className="field-label">时长：{duration} 秒</label>
                <input type="range" min={2} max={10} value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="mt-2 w-full accent-sky-400" />
                <p className="mt-2 text-xs text-stage-soft">最终帧数由 H3 工作流节点决定。</p>
              </div>
            </div>

            {mode === "image2video-first" && <div className="mt-5">{slot("single", "参考图片")}</div>}
            {mode === "image2video-first-last" && <div className="mt-5 grid gap-4 sm:grid-cols-2">{slot("start", "首帧图片")}{slot("end", "尾帧图片")}</div>}

            <label className="field-label mt-5" htmlFor="h3-camera">运镜补充（可选）</label>
            <input id="h3-camera" className="input" value={camera} onChange={(event) => setCamera(event.target.value)} placeholder="例如：镜头缓慢推近，最后停在人物眼睛的特写" />

            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" className="btn-primary min-w-40" disabled={busy} onClick={() => void generate()}>{busy ? "生成中…" : "生成视频"}</button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={reset}>清空</button>
            </div>
            {status && <div className="mt-4 rounded-xl border border-sky-400/20 bg-sky-400/10 px-4 py-3 text-sm text-sky-100">{status}{taskId && <span className="ml-2 text-xs text-sky-200/60">任务 {taskId.slice(0, 10)}…</span>}</div>}
            {error && <div className="mt-4 rounded-xl border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-sm leading-6 text-rose-100">{error}</div>}
          </section>

          <section className="glass-card flex min-h-[420px] flex-col">
            <div className="flex items-start justify-between gap-4">
              <div><p className="section-kicker">OUTPUT</p><h2 className="mt-2 text-xl font-semibold">视频结果</h2></div>
              {videoUrl && <a href={videoUrl} download className="btn-secondary px-3 py-2 text-xs">下载视频</a>}
            </div>
            <div className="mt-5 flex min-h-[340px] flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/30">
              {videoUrl ? <video src={videoUrl} controls playsInline className="max-h-[65vh] w-full object-contain" /> : <div className="px-8 text-center text-sm leading-7 text-stage-soft">生成完成后，视频会显示在这里。<br />你可以继续调整提示词并重新生成。</div>}
            </div>
          </section>
        </div>
        <footer className="mt-6 text-xs leading-6 text-stage-soft">当前页面直接连接叮咛短剧服务器配置的 MiniMax H3。请勿关闭服务端 SSH 隧道或 ComfyUI。</footer>
      </div>
    </main>
  );
}
