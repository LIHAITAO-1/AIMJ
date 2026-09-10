"use client";

import { useEffect, useRef, useState } from "react";
import type { AutoDLVideoResolution } from "@/lib/autodl-comfyui-types";
import { DEFAULT_AUTO_AUDIO_LANGUAGES, type AutoAudioLanguage } from "@/lib/auto-audio";

type Mode = "text2video" | "image2video-first" | "image2video-first-last" | "reference2video";
type Ratio = "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
type VideoProvider = "h3" | "autodl-h3";
type H3Quality = "standard" | "high";
type AutoDLQuality = "480p" | "768p";
type ImageSlot = string;
type QueueStatus = {
  running: number;
  pending: number;
  total: number;
  position: number | null;
  ahead: number | null;
  isRunning: boolean;
};
type H3AudioStatus = "idle" | "processing" | "ready" | "failed";
type H3AudioVariant = {
  sourceVideoUrl?: string;
  translatedText?: string;
  audioUrl?: string;
  audioTaskId?: string;
  audioStatus: H3AudioStatus;
  finalVideoUrl?: string;
  error?: string;
};
// 公共 H3 工作台的默认模型与清晰度，AutoDL 任务也通过服务端代理提交。
const DEFAULT_VIDEO_PROVIDER: VideoProvider = "autodl-h3";
const DEFAULT_H3_QUALITY: H3Quality = "high";
const DEFAULT_AUTODL_QUALITY: AutoDLQuality = "768p";
const VIDEO_PROVIDER_OPTIONS: Array<{ id: VideoProvider; label: string; hint: string }> = [
  { id: "h3", label: "MiniMax H3", hint: "适合快速预览，单镜头最长 15 秒" },
  { id: "autodl-h3", label: "AutoDL ComfyUI H3", hint: "直接调用 AutoDL.Art ComfyUI API 生成视频" },
];

const MODES: Array<{ id: Mode; label: string; hint: string }> = [
  { id: "text2video", label: "文生视频", hint: "由提示词生成镜头" },
  { id: "image2video-first", label: "单图", hint: "以一张图片作为首帧" },
  { id: "image2video-first-last", label: "首尾帧", hint: "以两张图片定义镜头变化" },
  { id: "reference2video", label: "多媒体参考", hint: "上传图片、视频或音频，用 @1、@v1、@a1 引用" },
];

const RATIOS: Ratio[] = ["16:9", "9:16", "4:3", "3:4", "1:1"];
const REFERENCE_LIMIT = 9;
const VIDEO_REFERENCE_LIMIT = 3;
const AUDIO_REFERENCE_LIMIT = 3;
const H3_TASK_STORAGE_KEY = "aimj:h3-task";
const DEFAULT_AUDIO_LANGUAGE = "zh-CN";

function autoDLResolutionFor(ratio: Ratio, quality: AutoDLQuality, mode: Mode): AutoDLVideoResolution {
  if (ratio === "1:1" && mode === "text2video") {
    return quality === "480p" ? "480p(1:1)" : "768p(1:1)";
  }
  const vertical = ratio === "9:16" || ratio === "3:4";
  if (quality === "480p") return vertical ? "480p竖" : "480p横";
  return vertical ? "768p竖" : "768p横";
}

function providerLabel(provider: VideoProvider): string {
  return provider === "autodl-h3" ? "AutoDL ComfyUI H3" : "MiniMax H3";
}

function emptyImageSlots(): Record<ImageSlot, string> {
  return { single: "", start: "", end: "" };
}

function referenceSlotId(index: number): ImageSlot {
  return `reference-${index}`;
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function convertReferenceAliases(prompt: string, imageCount: number, videoCount: number, audioCount: number): string {
  return prompt.replace(/@(v|a)?(\d+)(?=$|[\s，。；、,.!?！？:：])/gi, (match, kind: string | undefined, rawIndex: string) => {
    const index = Number(rawIndex);
    const limit = kind?.toLowerCase() === "v" ? videoCount : kind?.toLowerCase() === "a" ? audioCount : imageCount;
    if (!Number.isInteger(index) || index < 1 || index > limit) {
      const label = kind?.toLowerCase() === "v" ? "参考视频" : kind?.toLowerCase() === "a" ? "参考音频" : "参考图";
      throw new Error(`${match} 没有对应的${label}。标签后请添加空格或标点。`);
    }
    return kind?.toLowerCase() === "v" ? `<Video ${index}>` : kind?.toLowerCase() === "a" ? `<Audio ${index}>` : `<Picture ${index}>`;
  });
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

async function readJsonResponse<T>(response: Response, fallback: string): Promise<T> {
  const text = await response.text();
  try {
    const data = JSON.parse(text) as T;
    return data;
  } catch {
    // 线上代理或服务异常时可能返回 HTML，避免把 Unexpected token < 暴露给用户。
    throw new Error(`${fallback}：服务器返回了无效页面（HTTP ${response.status}），请检查线上服务是否已完成部署`);
  }
}

export default function PublicH3Studio() {
  const [provider, setProvider] = useState<VideoProvider>(DEFAULT_VIDEO_PROVIDER);
  const [h3Quality, setH3Quality] = useState<H3Quality>(DEFAULT_H3_QUALITY);
  const [autoDLQuality, setAutoDLQuality] = useState<AutoDLQuality>(DEFAULT_AUTODL_QUALITY);
  const [mode, setMode] = useState<Mode>("text2video");
  const [prompt, setPrompt] = useState("");
  const [camera, setCamera] = useState("");
  const [duration, setDuration] = useState(4);
  const [ratio, setRatio] = useState<Ratio>("9:16");
  const [images, setImages] = useState<Record<ImageSlot, string>>(emptyImageSlots);
  const [previews, setPreviews] = useState<Record<ImageSlot, string>>(emptyImageSlots);
  const [referenceCount, setReferenceCount] = useState(0);
  const [referenceVideos, setReferenceVideos] = useState<string[]>([]);
  const [referenceAudios, setReferenceAudios] = useState<string[]>([]);
  const [referenceMediaNames, setReferenceMediaNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [audioLanguage, setAudioLanguage] = useState(DEFAULT_AUDIO_LANGUAGE);
  const [audioLanguages, setAudioLanguages] = useState<AutoAudioLanguage[]>(DEFAULT_AUTO_AUDIO_LANGUAGES);
  const [audioVariants, setAudioVariants] = useState<Record<string, H3AudioVariant>>({});
  const [taskId, setTaskId] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [queueStatus, setQueueStatus] = useState<QueueStatus | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef<number | null>(null);

  useEffect(() => {
    // 清除旧版本遗留的任务记录，刷新页面不恢复任何输入或结果。
    window.localStorage.removeItem(H3_TASK_STORAGE_KEY);
    void fetch("/api/auto/audio/languages", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.ok && Array.isArray(data.languages) && data.languages.length) {
          setAudioLanguages(data.languages);
        }
      })
      .catch(() => undefined);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    };
  }, []);

  function stopElapsedTimer(): number {
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = null;
    const elapsed = startedAtRef.current ? Math.floor((Date.now() - startedAtRef.current) / 1000) : 0;
    setElapsedSeconds(elapsed);
    return elapsed;
  }

  function startElapsedTimer(startedAt: number): void {
    startedAtRef.current = startedAt;
    setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = setInterval(() => {
      if (startedAtRef.current) setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
  }

  function setImageUrl(slot: ImageSlot, value: string) {
    setImages((prev) => ({ ...prev, [slot]: value }));
    setPreviews((prev) => ({ ...prev, [slot]: value }));
  }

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
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/public/h3/upload", {
        method: "POST",
        body: form,
      });
      const data = await readJsonResponse<{ ok?: boolean; error?: string; url: string }>(response, "图片上传失败");
      if (!response.ok || !data.ok) throw new Error(data.error || "图片上传失败");
      setImages((prev) => ({ ...prev, [slot]: data.url }));
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "图片上传失败");
      // data URL 只用于本地预览，不能作为 H3 的公网参考图地址提交。
      setImages((prev) => ({ ...prev, [slot]: "" }));
    }
  }

  async function uploadReferenceMedia(kind: "video" | "audio", index: number, file: File) {
    const allowed = kind === "video" ? file.type.startsWith("video/") : file.type.startsWith("audio/");
    const sizeLimit = kind === "video" ? 200 * 1024 * 1024 : 50 * 1024 * 1024;
    if (!allowed) {
      setError(kind === "video" ? "请选择视频文件" : "请选择音频文件");
      return;
    }
    if (file.size > sizeLimit) {
      setError(kind === "video" ? "参考视频不能超过 200MB" : "参考音频不能超过 50MB");
      return;
    }
    setError("");
    setReferenceMediaNames((prev) => ({ ...prev, [`${kind}-${index}`]: `${file.name}（上传中）` }));
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/public/h3/upload", { method: "POST", body: form });
      const data = await readJsonResponse<{ ok?: boolean; error?: string; url: string }>(response, "媒体上传失败");
      if (!response.ok || !data.ok) throw new Error(data.error || "媒体上传失败");
      const setter = kind === "video" ? setReferenceVideos : setReferenceAudios;
      setter((previous) => previous.map((url, itemIndex) => itemIndex === index ? data.url : url));
      setReferenceMediaNames((prev) => ({ ...prev, [`${kind}-${index}`]: file.name }));
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "媒体上传失败");
      setReferenceMediaNames((prev) => ({ ...prev, [`${kind}-${index}`]: "上传失败，请重试" }));
    }
  }

  function clearSlot(slot: ImageSlot) {
    setImages((prev) => ({ ...prev, [slot]: "" }));
    setPreviews((prev) => ({ ...prev, [slot]: "" }));
  }

  function updateAudioVariant(language: string, patch: Partial<H3AudioVariant>) {
    setAudioVariants((current) => ({
      ...current,
      [language]: { ...(current[language] || { audioStatus: "idle" as H3AudioStatus }), ...patch },
    }));
  }

  async function pollAudioTask(id: string): Promise<string> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = await fetch("/api/auto/audio/tts/result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "查询配音任务失败");
      if (data.status === "failed") throw new Error(data.error || "配音任务执行失败");
      if (data.status === "ready" && typeof data.audioUrl === "string" && data.audioUrl) return data.audioUrl;
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
    throw new Error("配音任务仍在后台处理，请稍后点击当前语言配音继续查询");
  }

  async function translateH3Dialogue(text: string, language: string): Promise<string> {
    if (language === DEFAULT_AUDIO_LANGUAGE) return text;
    const response = await fetch("/api/auto/audio/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language,
        // H3 页面没有 Auto 分镜的角色和对白列表，因此把镜头描述作为单段旁白发送。
        shots: [{ shotId: "h3-narration", segments: [{ id: "dialogue", characterName: "旁白", text }] }],
      }),
    });
    const data = await response.json().catch(() => ({}));
    const translated = data.shots?.[0]?.segments?.[0]?.text;
    if (!response.ok || !data.ok || typeof translated !== "string" || !translated.trim()) {
      throw new Error(data.error || "对白翻译失败");
    }
    return translated.trim();
  }

  async function generateDubbedVideo(sourceVideoUrl: string, language: string, sourceText: string): Promise<string> {
    updateAudioVariant(language, { sourceVideoUrl, audioStatus: "processing", error: "", finalVideoUrl: undefined });
    setStatus(`${audioLanguages.find((item) => item.code === language)?.label || language} 正在翻译对白并生成配音…`);
    try {
      const translatedText = await translateH3Dialogue(sourceText, language);
      updateAudioVariant(language, { translatedText, audioStatus: "processing" });
      const ttsResponse = await fetch("/api/auto/audio/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: translatedText, language, characterId: "h3-narrator" }),
      });
      const ttsData = await ttsResponse.json().catch(() => ({}));
      if (!ttsResponse.ok || !ttsData.ok) throw new Error(ttsData.error || "配音任务提交失败");
      let audioUrl = typeof ttsData.audioUrl === "string" ? ttsData.audioUrl : "";
      if (ttsData.taskId) {
        updateAudioVariant(language, { audioTaskId: String(ttsData.taskId) });
        audioUrl = await pollAudioTask(String(ttsData.taskId));
      }
      if (!audioUrl) throw new Error("配音服务未返回音频地址");
      updateAudioVariant(language, { audioUrl, audioStatus: "ready" });

      const mixResponse = await fetch("/api/auto/audio/mix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoUrl: sourceVideoUrl, audioUrl }),
      });
      const mixData = await mixResponse.json().catch(() => ({}));
      if (!mixResponse.ok || !mixData.ok || typeof mixData.videoUrl !== "string") {
        throw new Error(mixData.error || "配音视频合成失败");
      }
      updateAudioVariant(language, { finalVideoUrl: mixData.videoUrl, audioStatus: "ready" });
      setStatus(`${audioLanguages.find((item) => item.code === language)?.label || language} 配音视频已生成`);
      return mixData.videoUrl;
    } catch (audioError) {
      const message = audioError instanceof Error ? audioError.message : "配音处理失败";
      updateAudioVariant(language, { audioStatus: "failed", error: message });
      throw new Error(message);
    }
  }

  async function generateCurrentLanguageAudio() {
    if (busy) return;
    if (!videoUrl) {
      setError("请先生成画面视频");
      return;
    }
    const language = audioLanguage;
    setBusy(true);
    setError("");
    try {
      await generateDubbedVideo(videoUrl, language, prompt.trim());
    } catch (audioError) {
      setError(audioError instanceof Error ? audioError.message : "配音处理失败");
    } finally {
      setBusy(false);
    }
  }

  async function pollResult(id: string, taskProvider: VideoProvider, language: string, sourceText: string): Promise<boolean> {
    const resultEndpoint = taskProvider === "autodl-h3"
      ? "/api/public/autodl/video/result"
      : "/api/public/h3/video/result";
    const response = await fetch(resultEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: id }),
    });
    const data = await readJsonResponse<{
      ok?: boolean;
      error?: string;
      status?: string;
      videoUrl?: string;
      queue?: QueueStatus | null;
    }>(response, "查询视频状态失败");
    if (!response.ok || !data.ok) throw new Error(data.error || "查询视频状态失败");
    if (data.status === "failed") {
      throw new Error(data.error || `${providerLabel(taskProvider)} 工作流执行失败`);
    }
    setQueueStatus(data.queue || null);
    if (data.status === "ready" && data.videoUrl) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      const elapsed = stopElapsedTimer();
      setVideoUrl(data.videoUrl);
      updateAudioVariant(language, { sourceVideoUrl: data.videoUrl, ...(language === DEFAULT_AUDIO_LANGUAGE ? { finalVideoUrl: data.videoUrl, audioStatus: "ready" } : {}) });
      setQueueStatus(null);
      if (language === DEFAULT_AUDIO_LANGUAGE) {
        setStatus(`视频已生成，运行时间 ${formatElapsed(elapsed)}`);
      } else {
        setStatus(`画面已生成，正在制作 ${audioLanguages.find((item) => item.code === language)?.label || language} 配音…`);
        await generateDubbedVideo(data.videoUrl, language, sourceText);
      }
      setBusy(false);
      return true;
    }
    setStatus(data.queue?.isRunning
      ? `${providerLabel(taskProvider)} 正在生成中，当前队列共 ${data.queue.total} 个任务。`
      : data.queue?.position
        ? `当前排在第 ${data.queue.position} 位，前方还有 ${data.queue.ahead} 个任务。`
        : `${providerLabel(taskProvider)} 正在生成中，请保持页面打开…`);
    return false;
  }

  function handlePollingError(pollError: unknown): void {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    stopElapsedTimer();
    setBusy(false);
    setError(pollError instanceof Error ? pollError.message : "视频生成失败");
  }

  async function monitorTask(id: string, startedAt: number, taskProvider: VideoProvider = provider, language = audioLanguage, sourceText = prompt): Promise<void> {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    setTaskId(id);
    setProvider(taskProvider);
    setBusy(true);
    setError("");
    setQueueStatus(null);
    startElapsedTimer(startedAt);

    try {
      const ready = await pollResult(id, taskProvider, language, sourceText);
      if (!ready) {
        pollRef.current = setInterval(() => {
          void pollResult(id, taskProvider, language, sourceText).catch(handlePollingError);
        }, 4000);
      }
    } catch (pollError) {
      handlePollingError(pollError);
    }
  }

  async function generate() {
    if (!prompt.trim()) {
      setError("请先填写镜头描述");
      return;
    }
    if (mode === "image2video-first" && !images.single) {
      setError("单图模式需要一张参考图");
      return;
    }
    if (mode === "image2video-first-last" && (!images.start || !images.end)) {
      setError("首尾帧模式需要首帧和尾帧两张图片");
      return;
    }
    if (provider === "autodl-h3" && mode === "image2video-first-last" && ratio === "1:1") {
      setError("AutoDL 首尾帧模式仅支持横版或竖版分辨率，不支持 1:1。");
      return;
    }
    const referenceImageUrls = Array.from({ length: referenceCount }, (_, index) => images[referenceSlotId(index)] || "");
    if (mode === "reference2video" && (referenceImageUrls.some((url) => !url) || referenceVideos.some((url) => !url) || referenceAudios.some((url) => !url))) {
      setError("请先上传每一项已添加的参考资源，或移除空的卡片。 ");
      return;
    }
    if (mode === "reference2video" && !referenceImageUrls.length && !referenceVideos.length && !referenceAudios.length) {
      setError("请至少添加一张参考图、一段参考视频或一段参考音频。 ");
      return;
    }
    if (provider === "autodl-h3" && referenceVideos.some(Boolean)) {
      setError("AutoDL ComfyUI H3 当前不支持参考视频，请切换 MiniMax H3 或移除参考视频。 ");
      return;
    }
    if (provider === "autodl-h3" && mode === "reference2video" && !referenceImageUrls.length && !referenceAudios.length) {
      setError("AutoDL ComfyUI H3 的多媒体参考模式至少需要参考图或参考音频。 ");
      return;
    }
    setBusy(true);
    setError("");
    setVideoUrl("");
    setAudioVariants({});
    setTaskId("");
    setQueueStatus(null);
    setStatus(`正在提交到 ${providerLabel(provider)}…`);
    const startedAt = Date.now();
    startElapsedTimer(startedAt);
    try {
      const h3Prompt = mode === "reference2video"
        ? convertReferenceAliases(prompt.trim(), referenceImageUrls.length, referenceVideos.length, referenceAudios.length)
        : prompt.trim();
      const autoDLReferenceImageUrls = mode === "image2video-first"
        ? [images.single]
        : mode === "image2video-first-last"
          ? [images.start, images.end]
          : referenceImageUrls;
      // 两种模型共用同一套输入控件，按模型接口分别组装请求体。
      const body: Record<string, unknown> = provider === "autodl-h3"
        ? {
            prompt: [prompt.trim(), camera.trim() ? `运镜补充：${camera.trim()}` : ""].filter(Boolean).join("\n"),
            mode,
            duration,
            resolution: autoDLResolutionFor(ratio, autoDLQuality, mode),
            referenceImageUrls: autoDLReferenceImageUrls,
            referenceAudioUrls: mode === "reference2video" ? referenceAudios : [],
          }
        : {
            mode,
            prompt: h3Prompt,
            duration,
            resolution: h3Quality,
            videoAspectRatio: ratio,
          };
      if (provider === "h3" && mode === "image2video-first") body.imageUrl = images.single;
      if (provider === "h3" && mode === "image2video-first-last") {
        body.startImageUrl = images.start;
        body.endImageUrl = images.end;
      }
      if (provider === "h3" && mode === "reference2video") {
        body.referenceImageUrls = referenceImageUrls;
        body.referenceVideoUrls = referenceVideos;
        body.referenceAudioUrls = referenceAudios;
      }
      if (provider === "h3" && camera.trim()) body.cameraScript = camera.trim();
      const response = await fetch(provider === "autodl-h3" ? "/api/public/autodl/video" : "/api/public/h3/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await readJsonResponse<{ ok?: boolean; error?: string; taskId?: string }>(response, "视频任务提交失败");
      if (!response.ok || !data.ok || !data.taskId) throw new Error(data.error || "视频任务提交失败");
      await monitorTask(data.taskId, startedAt, provider, audioLanguage, prompt.trim());
    } catch (generationError) {
      stopElapsedTimer();
      setBusy(false);
      setError(generationError instanceof Error ? generationError.message : "视频生成失败");
    }
  }

  function reset() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    stopElapsedTimer();
    startedAtRef.current = null;
    setPrompt("");
    setCamera("");
    setImages(emptyImageSlots());
    setPreviews(emptyImageSlots());
    setReferenceCount(0);
    setReferenceVideos([]);
    setReferenceAudios([]);
    setReferenceMediaNames({});
    setVideoUrl("");
    setAudioVariants({});
    setTaskId("");
    setQueueStatus(null);
    setStatus("");
    setError("");
    setBusy(false);
  }

  const referenceSlot = (slot: ImageSlot, label: string) => (
    <section className="border border-[#1a2744] bg-[#070f24] p-2">
      <div className="mb-2 flex items-center justify-between gap-2 text-sm text-[#c7d8fb]">
        <span>{label}</span>
        {previews[slot] && <button type="button" className="text-[#6f86b6] hover:text-white" onClick={() => clearSlot(slot)}>清除</button>}
      </div>
      <div className="relative flex aspect-video items-center justify-center overflow-hidden border border-dashed border-[#2b416e] bg-[#091127]">
        {previews[slot] ? <img src={previews[slot]} alt="" className="h-full w-full object-contain" /> : <span className="text-xs text-[#60759f]">未选择图片</span>}
        <label className="absolute bottom-2 right-2 cursor-pointer bg-[#12264f] px-2 py-1 text-xs text-[#dbe9ff] hover:bg-[#1b4ea4]">
          上传
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadImage(slot, file);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      <input
        className="mt-2 w-full border border-[#1a2744] bg-[#091127] px-2 py-2 text-xs text-white outline-none placeholder:text-[#52678f] focus:border-[#2c6cff]"
        value={images[slot]?.startsWith("data:") ? "" : images[slot] || ""}
        onChange={(event) => setImageUrl(slot, event.target.value)}
        placeholder="粘贴图片 URL"
      />
    </section>
  );

  const referenceMediaSlot = (kind: "video" | "audio", index: number) => {
    const label = kind === "video" ? `参考视频 @v${index + 1}` : `参考音频 @a${index + 1}`;
    const filename = referenceMediaNames[`${kind}-${index}`];
    return (
      <section className="border border-[#1a2744] bg-[#070f24] p-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-sm text-[#c7d8fb]">
          <span>{label}</span>
          <span className="max-w-44 truncate text-xs text-[#6f86b6]">{filename || "未选择文件"}</span>
        </div>
        <label className="flex min-h-16 cursor-pointer items-center justify-center border border-dashed border-[#2b416e] bg-[#091127] px-3 text-center text-xs text-[#b8cce8] hover:border-[#4c78c7] hover:bg-[#0c1934]">
          {filename ? "重新选择文件" : kind === "video" ? "上传参考视频" : "上传参考音频"}
          <input
            type="file"
            accept={kind === "video" ? "video/mp4,video/webm,video/quicktime" : "audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/aac,audio/ogg"}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadReferenceMedia(kind, index, file);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </section>
    );
  };

  const selectedMode = MODES.find((item) => item.id === mode)!;
  const currentAudioVariant = audioVariants[audioLanguage];
  const displayedVideoUrl = currentAudioVariant?.finalVideoUrl || currentAudioVariant?.sourceVideoUrl || (audioLanguage === DEFAULT_AUDIO_LANGUAGE ? videoUrl : "");
  const currentAudioLabel = audioLanguages.find((item) => item.code === audioLanguage)?.label || audioLanguage;

  return (
    <main className="min-h-screen bg-[#030814] text-white">
      <header className="border-b border-[#1a2744] bg-[#070f24]">
        <div className="mx-auto flex min-h-16 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center border border-[#467cff] bg-[#12306d] text-base font-semibold text-[#e5f0ff]">H3</div>
            <div>
              <div className="text-base font-semibold text-[#f2f7ff]">叮咛短剧 · H3 工作台</div>
              <div className="mt-0.5 text-xs text-[#6f86b6]">MiniMax H3 · AutoDL RTX 5090</div>
            </div>
          </div>
          <div className="hidden items-center gap-2 text-xs text-[#8ecca8] sm:flex">
            <span className="h-2 w-2 bg-[#50c878]" />
            H3 服务已接入
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-3 py-3 sm:px-4 sm:py-4">
        <div className="grid overflow-hidden border border-[#1a2744] bg-[#050c1d] xl:grid-cols-[268px_minmax(0,1fr)_330px]">
          <aside className="border-b border-[#1a2744] bg-[#071027] p-3 xl:border-b-0 xl:border-r">
            <div className="mb-4">
              <label className="mb-2 block text-xs text-[#9fb4df]">视频模型</label>
              {/* 使用模型卡片呈现当前选择，并让默认 AutoDL 状态在页面上清晰可见。 */}
              <div className="space-y-2">
                {VIDEO_PROVIDER_OPTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busy}
                    className={`flex w-full items-start gap-3 border px-3 py-3 text-left transition ${provider === item.id ? "border-[#63c7db] bg-[#0e3441]" : "border-[#1a2744] bg-[#070f24] hover:border-[#315a78]"} disabled:cursor-not-allowed disabled:opacity-60`}
                    onClick={() => {
                      setProvider(item.id);
                      // MiniMax H3 最短 4 秒，切换模型时避免保留不合法的时长值。
                      if (item.id === "h3") setDuration((current) => Math.max(4, current));
                      setError("");
                      setVideoUrl("");
                    }}
                  >
                    <span className={`mt-1 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border ${provider === item.id ? "border-[#4ab4ca] bg-[#4ab4ca]" : "border-[#9fc4d4]"}`}>
                      {provider === item.id && <span className="h-1.5 w-1.5 rounded-full bg-[#071027]" />}
                    </span>
                    <span>
                      <strong className="block text-sm text-[#e7f0ff]">{item.label}</strong>
                      <span className="mt-1 block text-xs leading-5 text-[#6f86b6]">{item.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="mb-4">
              <label className="mb-1 block text-xs text-[#9fb4df]">{provider === "autodl-h3" ? "AutoDL 清晰度" : "H3 清晰度"}</label>
              {provider === "autodl-h3" ? (
                <select
                  value={autoDLQuality}
                  disabled={busy}
                  onChange={(event) => setAutoDLQuality(event.target.value as AutoDLQuality)}
                  className="w-full border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm text-[#e7f0ff] outline-none focus:border-[#2c6cff] disabled:opacity-60"
                >
                  <option value="480p">480p</option>
                  <option value="768p">768p</option>
                </select>
              ) : (
                <select
                  value={h3Quality}
                  disabled={busy}
                  onChange={(event) => setH3Quality(event.target.value as H3Quality)}
                  className="w-full border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm text-[#e7f0ff] outline-none focus:border-[#2c6cff] disabled:opacity-60"
                >
                  <option value="standard">标准</option>
                  <option value="high">高清</option>
                </select>
              )}
            </div>

            <div className="mb-4">
              <label className="mb-1 block text-xs text-[#9fb4df]">生成模式</label>
              <div className="grid grid-cols-2 gap-1">
                {MODES.map((item) => {
                  const unavailable = item.id === "image2video-first";
                  // 单图工作流暂时停用，保留入口位置并通过悬停提示告知用户。
                  return (
                    <div key={item.id} className="group relative">
                      <button
                        type="button"
                        disabled={busy || unavailable}
                        title={unavailable ? "暂不可用" : undefined}
                        className={`w-full px-2 py-2 text-sm ${unavailable ? "cursor-not-allowed bg-[#0d1930] text-[#52678f] opacity-50" : mode === item.id ? "bg-[#1b4ea4] text-white" : "bg-[#12264f] text-[#b8cce8] hover:bg-[#18366d]"}`}
                        onClick={() => {
                          setMode(item.id);
                          setError("");
                          setVideoUrl("");
                        }}
                      >
                        {item.label}
                      </button>
                      {unavailable && (
                        <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap border border-[#315a78] bg-[#071027] px-2 py-1 text-xs text-[#dbe9ff] opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                          暂不可用
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-xs leading-5 text-[#6f86b6]">{selectedMode.hint}</p>
            </div>

            <div className="mb-4">
              <label className="mb-1 block text-xs text-[#9fb4df]">画幅比例</label>
              <div className="flex flex-wrap gap-1">
                {RATIOS.map((item) => (
                  <button key={item} type="button" disabled={provider === "autodl-h3" && mode === "image2video-first-last" && item === "1:1"} className={`px-2 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-40 ${ratio === item ? "bg-[#1b4ea4] text-white" : "bg-[#12264f] text-[#b8cce8] hover:bg-[#18366d]"}`} onClick={() => setRatio(item)}>{item}</button>
                ))}
              </div>
            </div>

            <div className="mb-4">
              <div className="mb-1 flex items-center justify-between text-xs text-[#9fb4df]"><span>时长</span><span>{duration}s</span></div>
              <input type="range" min={provider === "autodl-h3" ? 1 : 4} max={15} value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="w-full accent-[#6fa5ff]" />
              <p className="mt-1 text-xs leading-5 text-[#60759f]">{provider === "autodl-h3" ? "AutoDL 支持 1-15 秒；输出尺寸以工作流为准。" : "H3 支持 4-15 秒；帧数和最终尺寸以工作流为准。"}</p>
            </div>

            <div className="mb-4 border-t border-[#1a2744] pt-3">
              <label className="mb-1 block text-xs text-[#9fb4df]" htmlFor="h3-audio-language">配音语言</label>
              <select
                id="h3-audio-language"
                value={audioLanguage}
                disabled={busy}
                onChange={(event) => setAudioLanguage(event.target.value)}
                className="w-full border border-[#1a2744] bg-[#070f24] px-2 py-2 text-sm text-white outline-none focus:border-[#2c6cff] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {audioLanguages.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
              </select>
              <p className="mt-1 text-xs leading-5 text-[#60759f]">切换语言只切换结果版本，不会自动消耗配音额度。</p>
            </div>

            <div className="border-t border-[#1a2744] pt-3">
              <label className="mb-1 block text-xs text-[#9fb4df]">运镜补充</label>
              <textarea className="h-20 w-full resize-none border border-[#1a2744] bg-[#070f24] p-2 text-sm leading-5 text-white outline-none placeholder:text-[#52678f] focus:border-[#2c6cff]" value={camera} onChange={(event) => setCamera(event.target.value)} placeholder="例如：缓慢推近、侧面跟拍、环绕人物" />
            </div>
          </aside>

          <section className="flex min-h-[620px] flex-col bg-[#050b1a]">
            <div className="flex items-center justify-between border-b border-[#1a2744] bg-[#071027] px-3 py-2">
              <div className="flex items-center gap-2 text-sm"><span className="bg-[#2c6cff] px-2 py-1 text-white">视频生成</span><span className="text-[#8fa5cf]">{providerLabel(provider)} · {selectedMode.label}</span></div>
              {taskId && <span className="max-w-36 truncate text-xs text-[#60759f]">任务 {taskId}</span>}
            </div>
            <div className="flex flex-1 items-center justify-center p-3 sm:p-5">
              <div className="relative flex aspect-video w-full max-w-5xl items-center justify-center overflow-hidden border border-[#1a2744] bg-[#030713] shadow-[0_18px_56px_rgba(0,0,0,0.42)]">
                {displayedVideoUrl ? (
                  <video src={displayedVideoUrl} controls playsInline preload="metadata" className="h-full w-full object-contain" />
                ) : busy ? (
                  <div className="flex flex-col items-center gap-4 text-center">
                    <span className="h-8 w-8 animate-spin border-2 border-[#74a7ff] border-t-transparent" />
                    <div>
                      <p className="text-base text-[#e7f0ff]">{providerLabel(provider)} 正在渲染镜头</p>
                      <p className="mt-1 text-sm text-[#6f86b6]">已运行 {formatElapsed(elapsedSeconds)} · 正在执行当前模型工作流</p>
                      {queueStatus && (
                        <div className="mt-3 grid grid-cols-3 border border-[#2b416e] bg-[#071027] text-xs text-[#b8cce8]">
                          <div className="border-r border-[#2b416e] px-3 py-2"><span className="block text-[#6f86b6]">前方任务</span><strong className="mt-1 block text-base text-white">{queueStatus.ahead ?? "-"}</strong></div>
                          <div className="border-r border-[#2b416e] px-3 py-2"><span className="block text-[#6f86b6]">当前排位</span><strong className="mt-1 block text-base text-white">{queueStatus.isRunning ? "运行中" : queueStatus.position ? `第 ${queueStatus.position} 位` : "同步中"}</strong></div>
                          <div className="px-3 py-2"><span className="block text-[#6f86b6]">队列任务</span><strong className="mt-1 block text-base text-white">{queueStatus.total}</strong></div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="max-w-sm px-6 text-center">
                    <div className="mx-auto grid h-12 w-12 place-items-center border border-[#2b416e] bg-[#091127] text-[#80b2ff]">▶</div>
                    <p className="mt-4 text-base text-[#dbe9ff]">镜头预览区</p>
                    <p className="mt-2 text-sm leading-6 text-[#6f86b6]">填写描述、设置画幅和参考图后，生成结果会在此处播放。</p>
                  </div>
                )}
              </div>
            </div>
            <div className="border-t border-[#1a2744] bg-[#071027] p-3">
              <label className="mb-2 block text-sm text-[#9fb4df]">镜头描述</label>
              <textarea className="h-28 w-full resize-y border border-[#1a2744] bg-[#070f24] p-3 text-base leading-6 text-white outline-none placeholder:text-[#52678f] focus:border-[#2c6cff]" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="描述主体、动作、环境、光线与镜头节奏。例如：黄昏的海边，少女沿着沙滩奔跑，侧面跟拍，发丝被海风吹起，自然电影光。" />
              {status && <div className="mt-2 border border-sky-400/20 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">{status}</div>}
              {error && <div className="mt-2 border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-100">{error}</div>}
            </div>
          </section>

          <aside className="flex h-[calc(100dvh-7rem)] min-h-[520px] flex-col border-t border-[#1a2744] bg-[#071027] p-3 xl:border-l xl:border-t-0">
            <div className="h3-reference-scroll min-h-0 flex-1 overflow-y-scroll pr-1 [scrollbar-gutter:stable]">
              <div className="mb-3 flex items-center justify-between"><span className="text-sm text-[#c7d8fb]">参考图</span><span className="text-xs text-[#60759f]">{mode === "text2video" ? "当前无需图片" : mode === "reference2video" ? `图片 ${referenceCount}/9 · 视频 ${referenceVideos.length}/3 · 音频 ${referenceAudios.length}/3` : "支持上传或 URL"}</span></div>
              {mode === "text2video" && <div className="flex aspect-video items-center justify-center border border-dashed border-[#2b416e] bg-[#070f24] text-xs text-[#60759f]">文生视频模式不需要参考图</div>}
              {mode === "image2video-first" && referenceSlot("single", "单图首帧")}
              {mode === "image2video-first-last" && <div className="space-y-3">{referenceSlot("start", "首帧")}{referenceSlot("end", "尾帧")}</div>}
              {mode === "reference2video" && (
                <div className="space-y-3">
                  <p className="text-xs leading-5 text-[#6f86b6]">至少添加一种参考资源。图片使用 @1 至 @9，视频使用 @v1 至 @v3，音频使用 @a1 至 @a3；标签后须接空格或标点。</p>
                  {Array.from({ length: referenceCount }, (_, index) => referenceSlot(referenceSlotId(index), `参考图 @${index + 1}`))}
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" disabled={referenceCount >= REFERENCE_LIMIT || busy} className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setReferenceCount((count) => Math.min(REFERENCE_LIMIT, count + 1))}>添加参考图</button>
                    <button type="button" disabled={!referenceCount || busy} className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setReferenceCount((count) => Math.max(0, count - 1))}>移除最后一张</button>
                  </div>
                  <div className="border-t border-[#1a2744] pt-3">
                    <div className="mb-2 text-sm text-[#c7d8fb]">参考视频（最多 3 段）</div>
                    <div className="space-y-2">{referenceVideos.map((_, index) => referenceMediaSlot("video", index))}</div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" disabled={referenceVideos.length >= VIDEO_REFERENCE_LIMIT || busy} className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setReferenceVideos((items) => [...items, ""])}>添加视频</button>
                      <button type="button" disabled={!referenceVideos.length || busy} className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setReferenceVideos((items) => items.slice(0, -1))}>移除最后一个</button>
                    </div>
                  </div>
                  <div className="border-t border-[#1a2744] pt-3">
                    <div className="mb-2 text-sm text-[#c7d8fb]">参考音频（最多 3 段）</div>
                    <div className="space-y-2">{referenceAudios.map((_, index) => referenceMediaSlot("audio", index))}</div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" disabled={referenceAudios.length >= AUDIO_REFERENCE_LIMIT || busy} className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setReferenceAudios((items) => [...items, ""])}>添加音频</button>
                      <button type="button" disabled={!referenceAudios.length || busy} className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setReferenceAudios((items) => items.slice(0, -1))}>移除最后一个</button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 shrink-0 border-t border-[#1a2744] pt-3">
              <div className="mb-2 text-sm text-[#c7d8fb]">生成操作</div>
              <button type="button" className="w-full bg-[#2c6cff] px-3 py-2.5 text-base font-medium text-white hover:bg-[#3d78ff] disabled:cursor-not-allowed disabled:bg-[#1a315d] disabled:text-[#7890b8]" disabled={busy} onClick={() => void generate()}>{busy ? `正在生成 ${formatElapsed(elapsedSeconds)}` : "生成视频"}</button>
              <button type="button" className="mt-2 w-full border border-[#3c7b9d] bg-[#0c2639] px-3 py-2 text-sm text-[#c9efff] hover:bg-[#123e5b] disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || !videoUrl} onClick={() => void generateCurrentLanguageAudio()}>
                {busy ? "正在处理配音…" : `生成当前语言配音（${currentAudioLabel}）`}
              </button>
              {currentAudioVariant?.audioStatus === "processing" && <p className="mt-2 text-xs leading-5 text-[#9fc4d4]">当前语言配音处理中，请保持页面打开。</p>}
              {currentAudioVariant?.audioStatus === "failed" && currentAudioVariant.error && <p className="mt-2 text-xs leading-5 text-rose-200">配音失败：{currentAudioVariant.error}</p>}
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-sm text-[#dbe9ff] hover:bg-[#18366d] disabled:opacity-50" disabled={busy} onClick={reset}>清空参数</button>
                {displayedVideoUrl ? <a href={displayedVideoUrl} download className="border border-[#2b416e] bg-[#12264f] px-3 py-2 text-center text-sm text-[#dbe9ff] hover:bg-[#18366d]">下载当前视频</a> : <span className="border border-[#1a2744] bg-[#070f24] px-3 py-2 text-center text-sm text-[#52678f]">等待结果</span>}
              </div>
              {videoUrl && displayedVideoUrl !== videoUrl && <a href={videoUrl} download className="mt-2 block border border-[#1a2744] bg-[#070f24] px-3 py-2 text-center text-xs text-[#8fa5cf] hover:bg-[#12264f]">下载原始画面视频</a>}
            </div>
            <div className="mt-4 border border-[#1a2744] bg-[#070f24] px-3 py-2 text-xs leading-5 text-[#6f86b6]">无需登录。H3 页面会把镜头描述作为一段旁白进行翻译和配音；画面生成与配音合成均通过叮咛短剧服务器完成。</div>
          </aside>
        </div>
      </div>
    </main>
  );
}
