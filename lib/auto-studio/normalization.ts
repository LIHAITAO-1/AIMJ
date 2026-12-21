import type { AutoDLVideoResolution } from "@/lib/autodl-comfyui-types";
import { normalizeAutoAudioLanguage, type AutoAudioVariant, type AutoVoiceAsset } from "@/lib/auto-audio";
import { compactStoryboardPrompt, extractScriptSceneAssetNames, parseAutoScriptScenes, type AutoDialogueSegment, type AutoSubshot } from "@/lib/auto-storyboard";
import { normalizeLanguageModel } from "@/lib/language-model-types";
import { DEFAULT_AUTO_DL_QUALITY, DEFAULT_H3_QUALITY, DEFAULT_H3_WORKFLOW_PROFILE, DEFAULT_IMAGE_STYLE, DEFAULT_SCRIPT_FONT_SIZE } from "@/lib/auto-studio/constants";
import type { AutoDLQuality, Character, GeneratedStoryboardShot, H3Quality, H3WorkflowProfile, ModelKey, PendingAnalysisTask, PendingImageTask, Prop, Scene, ScriptFontSize, Shot, ShotStatus, StudioProject, VideoQueueInfo } from "@/lib/auto-studio/types";

export function normalizeImageTask(value: unknown): PendingImageTask | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Partial<PendingImageTask>;
  if (typeof item.taskId !== "string" || !item.taskId || !["character-sheet", "character-text", "scene", "prop"].includes(item.action as string) || typeof item.startedAt !== "number" || !Number.isFinite(item.startedAt)) return undefined;
  return { taskId: item.taskId, action: item.action!, startedAt: item.startedAt };
}

export function normalizeAnalysisTask(value: unknown): PendingAnalysisTask | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Partial<PendingAnalysisTask>;
  if (typeof item.id !== "string" || !/^[A-Za-z0-9-]{20,80}$/.test(item.id) || typeof item.script !== "string" || !item.script.trim() || typeof item.startedAt !== "number" || !Number.isFinite(item.startedAt)) return undefined;
  return { id: item.id, script: item.script, startedAt: item.startedAt, visualMode: item.visualMode === "anime" ? "anime" : "live-action", languageModel: normalizeLanguageModel(item.languageModel), entitiesReady: item.entitiesReady === true };
}

export function generatedCameraDescription(shot: GeneratedStoryboardShot | undefined): string {
  if (!shot) return "";
  const cameraNote = typeof shot.cameraNote === "string" ? shot.cameraNote.trim() : "";
  const details = [shot.shotType, shot.angle, shot.movement, shot.lens].filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  return Array.from(new Set([cameraNote, ...details])).filter(Boolean).join("，");
}

export function safeIdList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : [];
}

export function normalizeSceneIds(value: unknown, legacySceneId: unknown, fallbackId = ""): string[] {
  const sceneIds = safeIdList(value);
  if (sceneIds.length) return sceneIds;
  const legacy = typeof legacySceneId === "string" ? legacySceneId.trim() : "";
  return legacy ? [legacy] : fallbackId ? [fallbackId] : [];
}

export function primarySceneId(shot: Pick<Shot, "sceneId" | "sceneIds">): string {
  return shot.sceneIds[0] || shot.sceneId;
}

export function normalizeShotForRender(shot: Shot): Shot {
  const sceneIds = normalizeSceneIds(shot.sceneIds, shot.sceneId);
  return { ...shot, sceneIds, sceneId: primarySceneId({ ...shot, sceneIds }), characterIds: safeIdList(shot.characterIds), propIds: safeIdList(shot.propIds), error: shot.status === "failed" ? shot.error?.trim() || "视频任务失败，未返回具体原因" : shot.error || "" };
}

export function isGroupCharacter(character?: Pick<Character, "characterType"> | null): boolean {
  return character?.characterType === "group";
}

export function isUsableVisualAsset(value?: string): boolean {
  const source = value?.trim() || "";
  if (!source) return false;
  try { return !new URL(source, "http://auto.local").pathname.startsWith("/styles/"); } catch { return false; }
}

export function autoDLResolutionFor(ratio: string, quality: AutoDLQuality): AutoDLVideoResolution {
  if (ratio === "1:1") return quality === "480p" ? "480p(1:1)" : "768p(1:1)";
  const vertical = ratio === "9:16" || ratio === "3:4";
  if (quality === "480p") return vertical ? "480p竖" : "480p横";
  if (quality === "1080p") return vertical ? "1080p竖" : "1080p横";
  return vertical ? "768p竖" : "768p横";
}

export function generatedMatchesShot(item: GeneratedStoryboardShot, shot: Shot): boolean {
  if (item.sceneNo !== shot.sceneNo) return false;
  const expected = shot.beatIds || [];
  if (expected.length) return Array.isArray(item.beatIds) && JSON.stringify(item.beatIds) === JSON.stringify(expected);
  return Number(item.shotIndex || 0) === Number(shot.shotIndex || 0);
}

export function videoErrorMessage(error: unknown, fallback = "视频生成失败，服务端未返回具体原因"): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

export function isRetryableVideoError(error: unknown): boolean {
  const message = videoErrorMessage(error);
  if (["TASK_STOPPED", "STALE_VIDEO_TASK", "VIDEO_POLL_TIMEOUT"].includes(message)) return false;
  if (error instanceof Error && error.name === "AbortError") return false;
  return !/(参数|校验|缺少|无效|不支持|INVALID|VALIDATION|ABORTED|CANCELLED)/i.test(message);
}

export type VideoApiResponse = { ok?: boolean; error?: string; status?: string; taskId?: string; videoUrl?: string; queue?: VideoQueueInfo };

export async function parseVideoApiResponse(response: Response): Promise<VideoApiResponse> {
  const text = await response.text();
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (data && typeof data === "object" && !Array.isArray(data)) return data as VideoApiResponse;
  } catch {
    // 非 JSON 网关响应时保留原始用户可见错误信息。
  }
  const contentType = response.headers.get("content-type") || "未知响应类型";
  const detail = text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
  throw new Error([`视频接口返回异常：HTTP ${response.status}`, contentType, detail ? `服务端信息：${detail}` : ""].filter(Boolean).join("，"));
}

export function normalizeVoiceAssets(value: unknown): Record<string, AutoVoiceAsset> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, AutoVoiceAsset> = {};
  for (const [language, raw] of Object.entries(value)) {
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(language) || !raw || typeof raw !== "object") continue;
    const item = raw as Partial<AutoVoiceAsset>;
    result[language] = { provider: typeof item.provider === "string" ? item.provider : undefined, voiceId: typeof item.voiceId === "string" ? item.voiceId : undefined, referenceAudioUrl: typeof item.referenceAudioUrl === "string" ? item.referenceAudioUrl : undefined, status: ["processing", "ready", "failed"].includes(item.status as string) ? item.status : undefined, taskId: typeof item.taskId === "string" ? item.taskId : undefined, error: typeof item.error === "string" ? item.error : undefined };
  }
  return result;
}

export function normalizeAudioVariants(item: Partial<Shot>): Record<string, AutoAudioVariant> {
  const result: Record<string, AutoAudioVariant> = {};
  if (item.audioVariants && typeof item.audioVariants === "object") {
    for (const [language, raw] of Object.entries(item.audioVariants)) {
      if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(language) || !raw || typeof raw !== "object") continue;
      const variant = raw as Partial<AutoAudioVariant>;
      result[language] = { language, translatedSegments: Array.isArray(variant.translatedSegments) ? variant.translatedSegments.filter((segment) => Boolean(segment && typeof segment.characterName === "string" && typeof segment.text === "string")).map((segment) => ({ characterName: segment.characterName, text: segment.text, startSec: Number(segment.startSec) || 0, endSec: Number(segment.endSec) || 0 })) : undefined, audioUrl: typeof variant.audioUrl === "string" ? variant.audioUrl : undefined, audioTaskId: typeof variant.audioTaskId === "string" ? variant.audioTaskId : undefined, audioStatus: ["processing", "ready", "failed"].includes(variant.audioStatus as string) ? variant.audioStatus : undefined, finalVideoUrl: typeof variant.finalVideoUrl === "string" ? variant.finalVideoUrl : undefined, sourceVideoUrl: typeof variant.sourceVideoUrl === "string" ? variant.sourceVideoUrl : undefined, lipSyncStatus: ["processing", "ready", "skipped", "failed"].includes(variant.lipSyncStatus as string) ? variant.lipSyncStatus : undefined, audioError: typeof variant.audioError === "string" ? variant.audioError : undefined, sourceDialogueHash: typeof variant.sourceDialogueHash === "string" ? variant.sourceDialogueHash : undefined };
    }
  }
  if (!result["zh-CN"] && (item.audioUrl || item.finalVideoUrl || item.audioTaskId)) result["zh-CN"] = { language: "zh-CN", translatedSegments: item.dialogueSegments, audioUrl: typeof item.audioUrl === "string" ? item.audioUrl : undefined, audioTaskId: typeof item.audioTaskId === "string" ? item.audioTaskId : undefined, audioStatus: item.audioStatus, finalVideoUrl: typeof item.finalVideoUrl === "string" ? item.finalVideoUrl : undefined, sourceVideoUrl: typeof item.videoUrl === "string" ? item.videoUrl : undefined, lipSyncStatus: item.lipSyncStatus, audioError: typeof item.audioError === "string" ? item.audioError : undefined };
  return result;
}

export function audioVariantFor(shot: Shot, language: string): AutoAudioVariant | undefined {
  return shot.audioVariants?.[language] || (language === "zh-CN" && (shot.audioUrl || shot.finalVideoUrl) ? { language, audioUrl: shot.audioUrl, finalVideoUrl: shot.finalVideoUrl, audioStatus: shot.audioStatus, lipSyncStatus: shot.lipSyncStatus, audioError: shot.audioError, audioTaskId: shot.audioTaskId, sourceVideoUrl: shot.videoUrl } : undefined);
}

export function audioVideoUrlFor(shot: Shot, language: string): string {
  const variant = audioVariantFor(shot, language);
  return variant?.finalVideoUrl || (language === "zh-CN" ? shot.finalVideoUrl : "") || shot.videoUrl;
}

export function normalizeProjectDefaults(source: Partial<StudioProject>, fallback: StudioProject): StudioProject {
  return { ...fallback, ...source, id: fallback.id, title: typeof source.title === "string" ? source.title : fallback.title, sourceScript: typeof source.sourceScript === "string" ? source.sourceScript : fallback.sourceScript, script: typeof source.script === "string" ? source.script : fallback.script, model: source.model === "autodl-h3" || source.model === "seedance-mini" || source.model === "seedance-pro" ? source.model : "h3", languageModel: normalizeLanguageModel(source.languageModel), ratio: typeof source.ratio === "string" && source.ratio.trim() ? source.ratio : fallback.ratio, autoDownload: source.autoDownload !== false, inheritPreviousShot: source.inheritPreviousShot === true, audioProcessingEnabled: source.audioProcessingEnabled === true, audioLanguage: normalizeAutoAudioLanguage(source.audioLanguage), visualMode: source.visualMode === "anime" ? "anime" : "live-action", h3Quality: source.h3Quality === "high" || source.h3Quality === "standard" ? source.h3Quality : DEFAULT_H3_QUALITY, h3WorkflowProfile: source.h3WorkflowProfile === "director" ? "director" : DEFAULT_H3_WORKFLOW_PROFILE, autoDLQuality: source.autoDLQuality === "480p" || source.autoDLQuality === "1080p" ? source.autoDLQuality : DEFAULT_AUTO_DL_QUALITY, scriptFontSize: source.scriptFontSize === 14 || source.scriptFontSize === 16 || source.scriptFontSize === 18 || source.scriptFontSize === 20 ? source.scriptFontSize : DEFAULT_SCRIPT_FONT_SIZE, updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : fallback.updatedAt };
}

export function makeEmptyProject(id = `project-${Date.now()}`, projectTitle = "新剧本"): StudioProject {
  return {
    id,
    title: projectTitle,
    sourceScript: "",
    script: "",
    characters: [],
    scenes: [],
    props: [],
    shots: [],
    model: "h3",
    languageModel: "deepseek-v4-flash",
    ratio: "9:16",
    autoDownload: true,
    inheritPreviousShot: false,
    audioProcessingEnabled: false,
    audioLanguage: "zh-CN",
    visualMode: "live-action",
    h3Quality: DEFAULT_H3_QUALITY,
    h3WorkflowProfile: DEFAULT_H3_WORKFLOW_PROFILE,
    autoDLQuality: DEFAULT_AUTO_DL_QUALITY,
    scriptFontSize: DEFAULT_SCRIPT_FONT_SIZE,
    updatedAt: new Date().toISOString(),
  };
}

function normalizedSceneKey(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

export function sceneNamesReferToSameAsset(assetName: string, scriptName: string): boolean {
  const assetKey = normalizedSceneKey(assetName);
  const scriptKey = normalizedSceneKey(scriptName);
  if (!assetKey || !scriptKey) return false;
  if (assetKey === scriptKey) return true;
  return (assetKey.length >= 3 && assetKey.includes(scriptKey)) || (scriptKey.length >= 3 && scriptKey.includes(assetKey));
}

export function mergeScenesWithScriptAssets(script: string, detectedScenes: Scene[]): Scene[] {
  const scriptSceneNames = extractScriptSceneAssetNames(script);
  if (!scriptSceneNames.length) return detectedScenes;
  const usedDetectedIndexes = new Set<number>();
  const canonicalScenes = scriptSceneNames.map((name) => {
    const detectedIndex = detectedScenes.findIndex((scene, index) => !usedDetectedIndexes.has(index) && sceneNamesReferToSameAsset(scene.name, name));
    const detected = detectedIndex >= 0 ? detectedScenes[detectedIndex] : undefined;
    if (detectedIndex >= 0) usedDetectedIndexes.add(detectedIndex);
    const key = normalizedSceneKey(name);
    return { id: detected?.id || "scene-script-" + encodeURIComponent(key).replace(/%/g, ""), name, time: detected?.time || "日 / 内", description: detected?.description || "剧本场次地点“" + name + "”的稳定环境资产，请补充空间结构、材质和光线。", image: detected?.image || "/styles/illustration/02.jpg", style: detected?.style || DEFAULT_IMAGE_STYLE, imageTask: detected?.imageTask };
  });
  return [...canonicalScenes, ...detectedScenes.filter((_, index) => !usedDetectedIndexes.has(index))];
}

export function repairHistoricalSceneAssignments(script: string, scenes: Scene[], shots: Shot[]): { scenes: Scene[]; shots: Shot[] } {
  if (!script.trim()) return { scenes, shots };
  const parsedScenes = parseAutoScriptScenes(script);
  const names = Array.from(new Set(parsedScenes.flatMap((scene) => scene.sceneNames).map((name) => name.trim()).filter((name) => name && name !== "未命名场景")));
  if (!names.length) return { scenes, shots };
  const nextScenes = [...scenes];
  const idsByName = new Map(nextScenes.map((scene) => [normalizedSceneKey(scene.name), scene.id]));
  for (const name of names) {
    const key = normalizedSceneKey(name);
    if (idsByName.has(key)) continue;
    const composite = nextScenes.find((scene) => {
      const sourceKey = normalizedSceneKey(scene.name);
      return sourceKey !== key && sourceKey.includes(key);
    });
    const id = "scene-script-" + encodeURIComponent(key).replace(/%/g, "");
    nextScenes.push({ ...(composite || {}), id, name, time: composite?.time || "日 / 内", description: composite?.description || "请补充场景、光线与材质设定。", image: composite?.image || "/styles/illustration/02.jpg", style: composite?.style || DEFAULT_IMAGE_STYLE, imageTask: composite?.imageTask });
    idsByName.set(key, id);
  }
  const targetIdsBySceneNo = new Map<string, string[]>();
  for (const parsed of parsedScenes) {
    const ids = Array.from(new Set(parsed.sceneNames.map((name) => idsByName.get(normalizedSceneKey(name))).filter((id): id is string => Boolean(id))));
    if (ids.length) targetIdsBySceneNo.set(parsed.sceneNo, ids);
  }
  const nextShots = shots.map((shot) => {
    const sceneIds = targetIdsBySceneNo.get(shot.sceneNo);
    return sceneIds?.length ? { ...shot, sceneIds, sceneId: sceneIds[0] } : shot;
  });
  const referenced = new Set(nextShots.flatMap((shot) => shot.sceneIds));
  const expectedKeys = new Set(names.map(normalizedSceneKey));
  return { scenes: nextScenes.filter((scene) => { const key = normalizedSceneKey(scene.name); return expectedKeys.has(key) || referenced.has(scene.id) || !names.some((name) => key !== normalizedSceneKey(name) && key.includes(normalizedSceneKey(name))); }), shots: nextShots };
}

export function normalizeProject(value: unknown, index: number): StudioProject | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Partial<StudioProject>;
  const fallback = makeEmptyProject(typeof source.id === "string" ? source.id : "project-" + Date.now() + "-" + index);
  const characters = Array.isArray(source.characters) ? source.characters.filter(Boolean).map((value) => { const item = value as Partial<Character>; return { ...item, style: typeof item.style === "string" ? item.style : DEFAULT_IMAGE_STYLE, characterType: item.characterType === "group" ? "group" : "individual", referenceImage: typeof item.referenceImage === "string" ? item.referenceImage : undefined, imageTask: normalizeImageTask(item.imageTask), voiceAsset: item.voiceAsset && typeof item.voiceAsset === "object" ? item.voiceAsset : undefined, voiceAssets: normalizeVoiceAssets(item.voiceAssets) } as Character; }) : [];
  const scenes = Array.isArray(source.scenes) ? source.scenes.filter(Boolean).map((value) => { const item = value as Partial<Scene>; return { ...item, style: typeof item.style === "string" ? item.style : DEFAULT_IMAGE_STYLE, imageTask: normalizeImageTask(item.imageTask) } as Scene; }) : [];
  const props = Array.isArray(source.props) ? source.props.filter(Boolean).map((value) => { const item = value as Partial<Prop>; return { ...item, id: typeof item.id === "string" ? item.id : "prop-migrated-" + Date.now() + "-" + Math.random(), name: typeof item.name === "string" ? item.name : "未命名道具", description: typeof item.description === "string" ? item.description : "保持道具外观、材质、颜色和状态前后一致。", image: typeof item.image === "string" ? item.image : "/styles/illustration/02.jpg", style: typeof item.style === "string" ? item.style : DEFAULT_IMAGE_STYLE, imageTask: normalizeImageTask(item.imageTask) } as Prop; }) : [];
  const shots = Array.isArray(source.shots) ? source.shots.filter(Boolean).map((shot) => { const item = shot as Partial<Shot>; const sceneIds = normalizeSceneIds(item.sceneIds, item.sceneId, scenes[0]?.id || ""); return { ...item, id: typeof item.id === "string" ? item.id : "shot-migrated-" + Date.now() + "-" + Math.random(), number: Number(item.number) || 1, sceneNo: typeof item.sceneNo === "string" ? item.sceneNo : "1-1", shotIndex: typeof item.shotIndex === "number" && Number.isFinite(item.shotIndex) ? item.shotIndex : undefined, shotCount: typeof item.shotCount === "number" && Number.isFinite(item.shotCount) ? item.shotCount : undefined, time: typeof item.time === "string" ? item.time : "日 / 内", sceneIds, sceneId: sceneIds[0] || "", characterIds: safeIdList(item.characterIds), duration: Number(item.duration) || 8, continuity: item.continuity === true, story: typeof item.story === "string" ? item.story : "", beatIds: safeIdList(item.beatIds), camera: typeof item.camera === "string" ? item.camera : "", prompt: typeof item.prompt === "string" && item.prompt.trim() ? compactStoryboardPrompt(item.prompt) : [item.story, item.camera].filter(Boolean).join("\n\n"), subshots: Array.isArray(item.subshots) ? item.subshots as AutoSubshot[] : [], dialogueSegments: Array.isArray(item.dialogueSegments) ? item.dialogueSegments as AutoDialogueSegment[] : [], propIds: safeIdList(item.propIds), error: item.status === "failed" ? typeof item.error === "string" && item.error.trim() ? item.error.trim() : "视频任务失败，未返回具体原因" : typeof item.error === "string" ? item.error : "", status: ["ready", "processing", "queued", "failed", "stopped"].includes(item.status as string) ? item.status : "idle", videoUrl: typeof item.videoUrl === "string" ? item.videoUrl : "", finalVideoUrl: typeof item.finalVideoUrl === "string" ? item.finalVideoUrl : undefined, audioUrl: typeof item.audioUrl === "string" ? item.audioUrl : undefined, audioTaskId: typeof item.audioTaskId === "string" ? item.audioTaskId : undefined, audioStatus: ["processing", "ready", "failed"].includes(item.audioStatus as string) ? item.audioStatus : undefined, lipSyncStatus: ["processing", "ready", "skipped", "failed"].includes(item.lipSyncStatus as string) ? item.lipSyncStatus : undefined, audioError: typeof item.audioError === "string" ? item.audioError : undefined, audioVariants: normalizeAudioVariants(item), lastFrameUrl: typeof item.lastFrameUrl === "string" ? item.lastFrameUrl : undefined, taskId: typeof item.taskId === "string" ? item.taskId : undefined, provider: ["h3", "autodl-h3", "seedance-mini", "seedance-pro"].includes(item.provider as string) ? item.provider : undefined, taskStartedAt: typeof item.taskStartedAt === "number" && Number.isFinite(item.taskStartedAt) ? item.taskStartedAt : undefined } as Shot; }) : [];
  const script = typeof source.script === "string" ? source.script : "";
  // 只在恢复草稿时处理：提交前的 queued 状态在刷新后已没有可继续的本地请求。
  for (const shot of shots) {
    if (shot.status !== "processing" && shot.status !== "queued") continue;
    if (shot.taskId?.trim()) {
      shot.status = "processing";
    } else {
      shot.status = shot.videoUrl ? "ready" : "stopped";
      shot.error = "上次提交中断，未收到任务编号。请先确认服务端是否已接单，再决定是否重试。";
      shot.taskId = shot.provider = shot.taskStartedAt = undefined;
    }
  }
  const repaired = repairHistoricalSceneAssignments(script, scenes, shots);
  return { ...fallback, ...source, id: fallback.id, title: typeof source.title === "string" ? source.title : fallback.title, sourceScript: typeof source.sourceScript === "string" ? source.sourceScript : script, script, characters, scenes: repaired.scenes, props, shots: repaired.shots, analysisTask: normalizeAnalysisTask(source.analysisTask), model: source.model === "autodl-h3" || source.model === "seedance-mini" || source.model === "seedance-pro" ? source.model : "h3", languageModel: normalizeLanguageModel(source.languageModel), ratio: typeof source.ratio === "string" && source.ratio.trim() ? source.ratio : fallback.ratio, autoDownload: source.autoDownload !== false, inheritPreviousShot: source.inheritPreviousShot === true, audioProcessingEnabled: source.audioProcessingEnabled === true, audioLanguage: normalizeAutoAudioLanguage(source.audioLanguage), visualMode: source.visualMode === "anime" ? "anime" : "live-action", h3Quality: source.h3Quality === "high" || source.h3Quality === "standard" ? source.h3Quality : DEFAULT_H3_QUALITY, h3WorkflowProfile: source.h3WorkflowProfile === "director" ? "director" : DEFAULT_H3_WORKFLOW_PROFILE, autoDLQuality: source.autoDLQuality === "480p" || source.autoDLQuality === "1080p" ? source.autoDLQuality : DEFAULT_AUTO_DL_QUALITY, scriptFontSize: source.scriptFontSize === 14 || source.scriptFontSize === 16 || source.scriptFontSize === 18 || source.scriptFontSize === 20 ? source.scriptFontSize : DEFAULT_SCRIPT_FONT_SIZE, updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : fallback.updatedAt };
}

export type { AutoDialogueSegment, AutoSubshot, AutoDLQuality, Character, GeneratedStoryboardShot, H3Quality, H3WorkflowProfile, ModelKey, PendingAnalysisTask, PendingImageTask, Prop, Scene, ScriptFontSize, Shot, ShotStatus, StudioProject };
