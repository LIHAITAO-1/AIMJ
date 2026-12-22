import { AUTO_DIALOGUE_SUBTITLE_RULE, compactStoryboardPrompt } from "@/lib/auto-storyboard";
import { stylePromptFor } from "./constants";
import { autoDLResolutionFor, isUsableVisualAsset } from "./normalization";
import { previousSceneShot } from "./tasks/video";
import type { Character, Prop, Scene, Shot, ShotState, StudioProject, VideoBatch } from "./types";

export function maps(project: Pick<StudioProject, "characters" | "scenes" | "props">) {
  return {
    sceneMap: new Map(project.scenes.map((item) => [item.id, item])),
    characterMap: new Map(project.characters.map((item) => [item.id, item])),
    propMap: new Map(project.props.map((item) => [item.id, item])),
  };
}
export function batchActive(batch?: VideoBatch) {
  return !!batch && batch.state !== "completed" && batch.state !== "cancelled";
}
export const stateNames = {
  wardrobe: "服装与造型",
  position: "站位与视线",
  props: "道具归属",
  surroundings: "环境与光线",
};
export function inheritedState(shots: Shot[], shot: Shot): ShotState {
  const state: ShotState = {};
  for (const item of shots
    .filter((item) => item.sceneNo === shot.sceneNo && item.number <= shot.number)
    .sort((a, b) => a.number - b.number)) {
    for (const key of Object.keys(stateNames) as (keyof ShotState)[]) {
      const stored = item.sceneState?.[key];
      const value = typeof stored === "string" ? stored.trim().slice(0, 240) : "";
      if (value) state[key] = value;
    }
  }
  return state;
}
export function sceneStatePrompt(shots: Shot[], shot: Shot) {
  const state = inheritedState(shots, shot);
  return (Object.keys(stateNames) as (keyof ShotState)[])
    .filter((key) => state[key])
    .map((key) => `${stateNames[key]}：${state[key]}`)
    .join("；");
}

export function assetIssue(shot: Shot, project: StudioProject, resources = maps(project)): string | null {
  const { characterMap, sceneMap, propMap } = resources;
  const { model, shots } = project;
  if (!shot.prompt?.trim() && !shot.story?.trim()) return "缺少镜头描述";
  if (!Number.isFinite(shot.duration) || shot.duration <= 0 || shot.duration > 15) return "时长需在 1–15 秒内";
  const missingCharacters = shot.characterIds
    .map((id) => characterMap.get(id))
    .filter((character): character is Character => Boolean(character))
    .filter((character) => !character.description?.trim() || !isUsableVisualAsset(character.image))
    .map((character) => character.name);
  if (shot.characterIds.some((id) => !characterMap.has(id))) return "关联角色已删除，请重新关联";
  if (shot.propIds.some((id) => !propMap.has(id))) return "关联道具已删除，请重新关联";
  const missingProps = shot.propIds
    .map((id) => propMap.get(id)!)
    .filter((prop) => !isUsableVisualAsset(prop.image));
  if (missingProps.length) return `道具图片未就绪：${missingProps.map((item) => item.name).join("、")}`;
  const count =
    shot.sceneIds.length +
    shot.characterIds.length +
    shot.propIds.length +
    Number(Boolean(shot.continuity && previousSceneShot(shots, shot))) +
    Number(Boolean(shot.directorFrame?.url));
  if ((model === "h3" || model === "autodl-h3") && count > 9)
    return `共 ${count} 张参考图，含衔接帧最多 9 张，请减少绑定`;
  const missingSceneReferences = shot.sceneIds.filter((id) => !sceneMap.has(id));
  const referencedScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
  const missingScenes = referencedScenes
    .filter((scene) => !scene.description?.trim() || !isUsableVisualAsset(scene.image))
    .map((scene) => scene.name);
  if (!referencedScenes.length) return "请至少关联一个已生成图片和提示词的场景";
  if (missingSceneReferences.length) return "关联场景已删除，请重新关联场景资产";
  const reasons = [
    missingCharacters.length ? `角色资产未就绪：${missingCharacters.join("、")}` : "",
    missingScenes.length ? `场景资产未就绪：${missingScenes.join("、")}` : "",
  ].filter(Boolean);
  return reasons.length ? reasons.join("；") : null;
}

export function promptForShot(shot: Shot, project: StudioProject) {
  const { visualMode } = project;
  const { sceneMap, characterMap, propMap } = maps(project);
  const shotScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
  const scene = shotScenes[0];
  const cast = shot.characterIds.map((id) => characterMap.get(id)).filter(Boolean) as Character[];
  const characterPrompt = cast
    .map((item) => `${item.name}：${item.description}。视觉风格：${stylePromptFor(item.style)}`)
    .join("；");
  const propPrompt = shot.propIds
    .map((id) => propMap.get(id))
    .filter(Boolean)
    .map((prop) => `${prop!.name}：${prop!.description}`)
    .join("；");
  const promptBody = compactStoryboardPrompt(
    shot.prompt?.trim() || [shot.story, shot.camera ? `镜头补充：${shot.camera}` : ""].filter(Boolean).join("\n"),
  );
  const visualModePrompt =
    visualMode === "anime"
      ? "二维动漫表现，清晰线稿、赛璐璐光影、稳定角色比例，强调表情、眨眼、口型、发丝和衣物的有限动画，避免真人皮肤和摄影质感。"
      : "电影化视频表现，保持角色形象、服装、空间和光影连续。";
  return [
    `场景基础信息：${shot.time}，${shotScenes.map((item) => item.name).join("、") || "未命名场景"}`,
    `场景环境：${shotScenes.map((item) => `${item.name}：${item.description}`).join("；") || "保持当前环境连续"}`,
    `主要角色资料：${characterPrompt || "根据剧情安排角色出镜"}`,
    `固定道具资料：${propPrompt || "根据当前分镜剧情保持必要道具连续"}`,
    `视觉风格：${stylePromptFor(scene?.style)}。${visualModePrompt}`,
    shot.continuity
      ? "镜头连续性：严格承接上一镜尾帧，保持人物、道具、空间关系、光影、视线和动作方向连续。"
      : "镜头关系：本镜独立建立首帧，但保持角色和场景设定稳定。",
    sceneStatePrompt(project.shots, shot),
    shot.directorFrame
      ? `导演台机位参考：${shot.directorFrame.note}。只参考构图、空间和站位，保留人物设定与画风。`
      : "",
    "分镜正文：",
    promptBody,
    AUTO_DIALOGUE_SUBTITLE_RULE,
  ]
    .filter(Boolean)
    .join("\n");
}

export function preflight(project: StudioProject, all: boolean) {
  const assets = maps(project);
  const targets = project.shots
    .filter((shot) => all || shot.status !== "ready")
    .sort((a, b) => a.number - b.number);
  const blocked = new Map<string, string>();
  for (const shot of targets) {
    const previous = shot.continuity ? previousSceneShot(project.shots, shot) : null;
    const issue =
      assetIssue(shot, project, assets) ||
      (previous && (blocked.has(previous.id) || (!all && previous.status === "ready" && !previous.videoUrl))
        ? `依赖第 ${previous.number} 镜，暂不可生成`
        : null);
    if (issue) blocked.set(shot.id, issue);
  }
  const valid = targets.filter((shot) => !blocked.has(shot.id));
  const seconds = valid.reduce(
    (sum, item) => sum + Math.max(project.model.startsWith("seedance") ? 4 : 1, Math.round(item.duration)),
    0,
  );
  return { targets, valid, blocked, seconds };
}

export async function storyboardRequest(
  shot: Shot,
  project: StudioProject,
  previousFrameUrl: string,
  services: {
    resolve: (image: string) => Promise<string>;
    optimize: (input: Record<string, unknown>) => Promise<string>;
  },
) {
  const { characterMap, sceneMap, propMap } = maps(project);
  const { model, ratio, h3Quality, h3WorkflowProfile, autoDLQuality } = project;
  const isH3 = model === "h3";
  const isAutoDL = model === "autodl-h3";
  const shotScenes = shot.sceneIds.map((id) => sceneMap.get(id)).filter(Boolean) as Scene[];
  const cast = shot.characterIds.map((id) => characterMap.get(id)).filter(Boolean) as Character[];
  const shotProps = shot.propIds.map((id) => propMap.get(id)).filter(Boolean) as Prop[];
  const referenceSources = [
    previousFrameUrl ? { image: previousFrameUrl, label: "上一镜尾帧（本镜首帧）" } : null,
    ...shotScenes
      .filter((item) => Boolean(item.image))
      .map((item) => ({
        image: item.image,
        label: `场景参考图：${item.name}`,
      })),
    ...(shot.directorFrame ? [{ image: shot.directorFrame.url, label: "场景机位：导演台构图与站位" }] : []),
    ...cast.map((character) => ({
      image: character.image,
      label: `角色参考图：${character.name}`,
    })),
    ...shotProps.map((prop) => ({
      image: prop.image,
      label: `道具参考图：${prop.name}`,
    })),
  ].filter((item): item is { image: string; label: string } => Boolean(item?.image));
  const referenceImages = (
    await Promise.all(
      referenceSources.map(async (item) => ({
        url: await services.resolve(item.image),
        label: item.label,
      })),
    )
  ).filter((item) => Boolean(item.url));
  const videoReferenceImages = referenceImages;
  // 明确参考图用途，避免模型把角色设定图的纯色底误认为视频场景。
  const referenceInstructions = videoReferenceImages.length
    ? [
        "参考图使用规则：",
        ...videoReferenceImages.map(
          (item, index) =>
            `${isH3 ? `<Picture ${index + 1}> ` : ""}${item.label}。只提取其中对应的${item.label.startsWith("上一镜") ? "人物、动作、空间和光线的衔接状态" : item.label.startsWith("场景") ? "环境与空间关系" : item.label.startsWith("道具") ? "道具外观、材质、尺寸、颜色和状态" : "人物身份、外貌、服装和动作特征"}。`,
        ),
        "角色参考图中的纯色或白色背景只是参考底色，不属于场景，禁止将其复制为视频背景；视频背景必须以场景描述和场景参考图为准。",
        previousFrameUrl
          ? "上一镜尾帧是本镜头的严格初始画面，必须从该画面自然开始，保持人物身份、服装、位置和光线连续。"
          : "如果没有上一镜尾帧，按当前场景参考图和角色参考图建立新的镜头初始画面。",
      ].join("\n")
    : "";
  const videoPrompt = [promptForShot(shot, project), referenceInstructions].filter(Boolean).join("\n");
  const h3FirstFrame = videoReferenceImages.find((item) => item.label === "上一镜尾帧（本镜首帧）");
  let optimizedH3Prompt = videoPrompt;
  if (isH3) {
    // H3 提交前统一经过六段式全参考提示词改写，避免原始分镜描述遗漏身份锁定和对白格式。
    optimizedH3Prompt = await services.optimize({
      prompt: videoPrompt,
      durationSec: Math.min(15, shot.duration),
      hasFirstFrame: Boolean(h3FirstFrame),
      references: videoReferenceImages.map((item) => ({
        label: item.label,
        kind: item.label.startsWith("场景")
          ? "scene"
          : item.label.startsWith("上一镜")
            ? "frame"
            : item.label.startsWith("道具")
              ? "prop"
              : "character",
        description: item.label.startsWith("场景")
          ? shotScenes.find((entry) => item.label === `场景参考图：${entry.name}`)?.description || item.label
          : item.label.startsWith("道具")
            ? shotProps.find((prop) => item.label === `道具参考图：${prop.name}`)?.description || item.label
            : item.label.startsWith("角色")
              ? cast.find((character) => item.label === `角色参考图：${character.name}`)?.description || item.label
              : "the exact previous-shot composition, identity, clothing, position, and lighting",
      })),
    });
  }
  const h3ExtraReferences = h3FirstFrame
    ? videoReferenceImages.filter((item) => item !== h3FirstFrame)
    : videoReferenceImages;
  const referenceAudioUrls = cast
    .map((character) => character.voiceAsset?.referenceAudioUrl?.trim())
    .filter((url): url is string => Boolean(url))
    .slice(0, 3);
  return isH3
    ? {
        mode:
          h3FirstFrame && !h3ExtraReferences.length
            ? "image2video-first"
            : h3FirstFrame || h3ExtraReferences.length
              ? "reference2video"
              : "text2video",
        prompt: optimizedH3Prompt,
        duration: Math.min(15, shot.duration),
        videoAspectRatio: ratio,
        resolution: h3Quality,
        workflowProfile: h3WorkflowProfile,
        imageUrl: h3FirstFrame?.url,
        startImageUrl: h3FirstFrame?.url,
        referenceImageUrls: h3ExtraReferences.map((item) => item.url),
      }
    : isAutoDL
      ? {
          mode: "storyboard2video",
          prompt: videoPrompt,
          duration: Math.max(1, Math.min(15, Math.round(shot.duration))),
          resolution: autoDLResolutionFor(ratio, autoDLQuality),
          referenceImageUrls: videoReferenceImages.map((item) => item.url),
          referenceAudioUrls,
        }
      : {
          modelKey: model,
          mode: previousFrameUrl ? "image2video-first" : "text2video",
          prompt: videoPrompt,
          duration: Math.min(15, shot.duration),
          videoAspectRatio: ratio,
          imageUrl: previousFrameUrl || undefined,
          referenceImages: videoReferenceImages.map((item) => ({
            url: item.url,
            role: "reference_image",
            label: item.label,
          })),
          generateAudio: project.audioProcessingEnabled,
        };
}
