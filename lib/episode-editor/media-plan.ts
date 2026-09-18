import type { Character, Scene, Shot } from "@/lib/types";
import {
  coerceResolutionForVideoModel,
  getSeedanceModelKey,
  getVideoProviderByModel,
  isSeedanceVideoModel,
  type JimengMode,
  type ShotAssetState,
  type VideoAspectRatio,
  type VideoGenProvider,
} from "@/lib/episode-editor/helpers";

export type VideoFrameMode = "first-last" | "single";

export type VideoInputPlan = {
  ok: boolean;
  error?: string;
  provider: VideoGenProvider;
  mode?: JimengMode;
  prompt: string;
  duration: number;
  resolution: ShotAssetState["resolution"];
  videoAspectRatio: VideoAspectRatio;
  startImageUrl?: string;
  endImageUrl?: string;
  imageUrl?: string;
  referenceImages: Array<{ url: string; label: string }>;
  requestBody?: Record<string, unknown>;
};

type BuildVideoInput = {
  shot: Shot;
  asset: ShotAssetState;
  prompt: string;
  startImageUrl?: string;
  endImageUrl?: string;
  singleImageUrl?: string;
  referenceImages?: Array<{ url: string; label: string }>;
  cameraScript?: string;
};

/** 将编辑器的统一帧模式转换为供应商请求。 */
export function buildVideoInputPlan(input: BuildVideoInput): VideoInputPlan {
  const { shot, asset } = input;
  const provider = getVideoProviderByModel(asset.videoModel);
  const frameMode: VideoFrameMode = asset.frameMode || (asset.refMode === "single" ? "single" : "first-last");
  const startImageUrl = input.startImageUrl?.trim() || asset.startRefUrl?.trim() || asset.startFrameUrl?.trim() || "";
  const endImageUrl = input.endImageUrl?.trim() || asset.endRefUrl?.trim() || asset.endFrameUrl?.trim() || "";
  const singleImageUrl = input.singleImageUrl?.trim() || asset.singleRefUrl?.trim() || asset.keyframeUrl?.trim() || startImageUrl;
  let mode: JimengMode;

  if (frameMode === "first-last") {
    if (!startImageUrl || !endImageUrl) {
      return {
        ok: false,
        error: "首尾帧模式需要同时准备首帧和尾帧图片。",
        provider,
        prompt: input.prompt,
        duration: asset.durationSec,
        resolution: coerceResolutionForVideoModel(asset.videoModel, asset.resolution),
        videoAspectRatio: asset.videoAspectRatio,
        referenceImages: input.referenceImages || [],
      };
    }
    mode = "image2video-first-last";
  } else if (singleImageUrl) {
    mode = asset.singleImageVideoMode || "image2video-camera";
  } else if (asset.textToVideoEnabled === true) {
    mode = "text2video";
  } else {
    return {
      ok: false,
      error: "单图模式需要准备主参考图，或明确开启文生视频。",
      provider,
      prompt: input.prompt,
      duration: asset.durationSec,
      resolution: coerceResolutionForVideoModel(asset.videoModel, asset.resolution),
      videoAspectRatio: asset.videoAspectRatio,
      referenceImages: input.referenceImages || [],
    };
  }

  const resolution = coerceResolutionForVideoModel(asset.videoModel, asset.resolution);
  const requestBody: Record<string, unknown> = {
    mode,
    prompt: input.prompt,
    duration: asset.durationSec,
    resolution,
    videoAspectRatio: asset.videoAspectRatio,
    cameraScript: input.cameraScript || `景别:${asset.lens}; 运镜:${asset.movement}; 角度:${asset.angle}; 画幅:${asset.videoAspectRatio}; 清晰度:${resolution}`,
  };
  if (mode === "image2video-first-last") {
    requestBody.startImageUrl = startImageUrl;
    requestBody.endImageUrl = endImageUrl;
  } else if (mode === "image2video-first" || mode === "image2video-camera") {
    requestBody.imageUrl = singleImageUrl;
  }
  if (provider === "seedance") {
    requestBody.modelKey = getSeedanceModelKey(asset.videoModel);
    requestBody.referenceImages = (input.referenceImages || []).filter((item) => item.url).map((item) => ({
      url: item.url,
      role: "reference_image",
      label: item.label,
    }));
    requestBody.referenceVideoUrl = asset.referenceVideoUrl || "";
    requestBody.referenceAudioUrl = asset.referenceAudioUrl || "";
    requestBody.generateAudio = asset.generateAudio === true;
  }

  return {
    ok: true,
    provider,
    mode,
    prompt: input.prompt,
    duration: asset.durationSec,
    resolution,
    videoAspectRatio: asset.videoAspectRatio,
    startImageUrl: startImageUrl || undefined,
    endImageUrl: endImageUrl || undefined,
    imageUrl: singleImageUrl || undefined,
    referenceImages: input.referenceImages || [],
    requestBody,
  };
}

export function framePromptPayload(shot: Shot, scene: Scene | undefined, characters: Character[], asset: ShotAssetState) {
  const characterNames = characters.map((character) => character.name).filter(Boolean);
  const sceneText = scene ? `${scene.name}：${scene.description || ""}` : "未绑定场景";
  const base = [
    `镜头 ${shot.order + 1}：${shot.scriptLine}`,
    `场景：${sceneText}`,
    `角色：${characterNames.join("、") || "无"}`,
    `镜头说明：${shot.cameraNote || "中景固定镜头"}`,
    `现有动作提示词：${asset.actionPrompt || ""}`,
  ].join("\n");
  return { shotId: shot.id, base };
}

export function normalizePromptText(value: string): string {
  return value.replace(/\r/g, "").split("\n").map((line) => line.trim()).filter(Boolean).join("\n").slice(0, 4000);
}
