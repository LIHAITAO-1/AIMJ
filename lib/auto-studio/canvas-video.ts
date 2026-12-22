import { sceneStatePrompt } from "./storyboard";
import { collectCanvasReferenceMedia } from "./canvas-media";
import { autoDLResolutionFor, isUsableVisualAsset } from "./normalization";
import { resolveAutoDLReferenceImage, resolveReferenceImage } from "./media";
import { type CanvasDocument, type CanvasNode } from "@/lib/episode-editor/canvas";
import type { ModelKey, Shot, StudioProject } from "./types";

export function canvasVideoSettings(project: StudioProject, duration: number) {
  return {
    model: project.model, aspectRatio: project.ratio, duration: Math.min(15, Math.max(1, duration || 5)),
    resolution: project.model === "h3" ? project.h3Quality : project.model === "autodl-h3" ? project.autoDLQuality : "720p",
  };
}

export async function canvasVideoRequest(
  doc: CanvasDocument, node: CanvasNode, shot: Shot, project: StudioProject,
) {
  const mode = node.generationMode || node.toolMode || "first-last";
  const params = node.generationParameters || canvasVideoSettings(project, shot.duration);
  const model = params.model as ModelKey;
  if (!["h3", "autodl-h3", "seedance-mini", "seedance-pro"].includes(model)) throw new Error("请为视频节点重新选择可用模型");
  const inputs = doc.edges.filter((edge) => edge.target === node.id);
  const input = (port: string) => {
    const edge = inputs.find((item) => item.targetPort === port);
    return edge && doc.nodes.find((item) => item.id === edge.source);
  };
  const prompt = (input("prompt")?.text ?? node.text ?? shot.prompt ?? shot.story).trim();
  if (!prompt) throw new Error("请连接有内容的文本提示词");
  const ratio = params.aspectRatio || project.ratio;
  const quality = params.resolution;
  const resolution = model === "autodl-h3"
    ? autoDLResolutionFor(ratio, quality === "480p" || quality === "1080p" ? quality : "768p")
    : model === "h3" ? (quality === "high" || quality === "standard" ? quality : project.h3Quality)
    : model === "seedance-pro" && quality === "1080p" ? "1080p" : "720p";
  const common = {
    prompt: [prompt, sceneStatePrompt(project.shots, shot), shot.directorFrame?.note].filter(Boolean).join("\n"), duration: Math.min(15, Math.max(1, Math.round(params.duration || shot.duration))),
    videoAspectRatio: ratio, resolution,
    ...(model.startsWith("seedance") ? { modelKey: model } : {}),
    ...(model === "h3" ? { workflowProfile: project.h3WorkflowProfile } : {}),
  };
  if (mode === "text-to-video") return { model, body: { ...common, mode: "text2video" } };
  const resolveImage = model === "autodl-h3" ? resolveAutoDLReferenceImage : resolveReferenceImage;
  if (mode === "first-last") {
    const start = input("start-frame")?.url;
    const end = input("end-frame")?.url;
    if (!start || !end || !isUsableVisualAsset(start) || !isUsableVisualAsset(end)) throw new Error("请先生成或连接首帧和尾帧图片");
    const [first, last] = await Promise.all([resolveImage(start), resolveImage(end)]);
    const frames = model === "autodl-h3" ? { referenceImageUrls: [first, last] } : { startImageUrl: first, endImageUrl: last };
    return { model, body: { ...common, mode: "image2video-first-last", ...frames } };
  }
  if (mode !== "reference-to-video" && mode !== "video-to-video") throw new Error("当前视频生成方式不可用");
  const { images, videos } = collectCanvasReferenceMedia(doc, node.id);
  if (mode === "video-to-video" && !videos.length) throw new Error("请先连接输入视频");
  if (!images.length && !videos.length) throw new Error("请先连接参考素材");
  if (images.length > 9 || videos.length > 3) throw new Error("最多支持 9 张参考图和 3 段参考视频");
  if (!images.every(isUsableVisualAsset)) throw new Error("请用实际参考图替换示例图片");
  if (videos.length && model !== "h3") throw new Error("当前参考视频需要选择 H3 模型");
  if (videos.some((url) => !url.startsWith("https://"))) throw new Error("参考视频需要公开 HTTPS 地址，请先上传视频");
  const urls = await Promise.all(images.map(resolveImage));
  if (model.startsWith("seedance")) {
    return { model, body: { ...common, mode: "text2video", referenceImages: urls.map((url) => ({ url, role: "reference_image" })) } };
  }
  return { model, body: { ...common, mode: "reference2video", referenceImageUrls: urls, referenceVideoUrls: videos } };
}
