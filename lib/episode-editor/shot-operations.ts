import type { Shot } from "@/lib/types";
import type { ShotAssetState } from "@/lib/episode-editor/helpers";

export type ShotMergeDirection = "previous" | "next";

export function canMergeShots(current: Shot, neighbor: Shot | undefined, direction: ShotMergeDirection): boolean {
  if (!neighbor || current.chapterId !== neighbor.chapterId || current.sceneId !== neighbor.sceneId) return false;
  return direction === "previous" ? neighbor.order < current.order : neighbor.order > current.order;
}

export function dedupeTextBlocks(...values: Array<string | undefined>): string {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    for (const block of (value || "").replace(/\r/g, "").split(/\n+/)) {
      const text = block.trim();
      const key = text.replace(/\s+/g, " ").toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.add(key);
      result.push(text);
    }
  }
  return result.join("\n");
}

export function mergeShotContent(target: Shot, source: Shot, capAt15Seconds = false): Shot {
  if (target.sceneId !== source.sceneId) throw new Error("不能跨场景合并镜头");
  return {
    ...target,
    scriptLine: dedupeTextBlocks(target.scriptLine, source.scriptLine),
    narration: dedupeTextBlocks(target.narration, source.narration),
    cameraNote: dedupeTextBlocks(target.cameraNote, source.cameraNote),
    characterIds: Array.from(new Set([...(target.characterIds || []), ...(source.characterIds || [])])),
    durationMs: capAt15Seconds ? 15000 : target.durationMs + source.durationMs,
    videoFragmentUrl: "",
    videoTask: undefined,
    audioUrl: "",
    updatedAt: new Date().toISOString(),
  };
}

export function mergeShotAssets(target: ShotAssetState, source: ShotAssetState, durationSec: number): ShotAssetState {
  return {
    ...target,
    frameMode: "first-last",
    refMode: "first-last",
    keyframePrompt: dedupeTextBlocks(target.keyframePrompt, source.keyframePrompt),
    startFramePrompt: dedupeTextBlocks(target.startFramePrompt, source.startFramePrompt),
    endFramePrompt: dedupeTextBlocks(target.endFramePrompt, source.endFramePrompt),
    videoPrompt: dedupeTextBlocks(target.videoPrompt, source.videoPrompt),
    actionPrompt: dedupeTextBlocks(target.actionPrompt, source.actionPrompt),
    sfx: dedupeTextBlocks(target.sfx, source.sfx),
    bgm: dedupeTextBlocks(target.bgm, source.bgm),
    dialogue: dedupeTextBlocks(target.dialogue, source.dialogue),
    selectedCharacterIds: Array.from(new Set([...(target.selectedCharacterIds || []), ...(source.selectedCharacterIds || [])])),
    durationSec,
    keyframeUrl: undefined,
    singleRefUrl: undefined,
    startFrameUrl: undefined,
    startRefUrl: undefined,
    endFrameUrl: undefined,
    endRefUrl: undefined,
    frameGenerationStatus: "idle",
    frameGenerationError: "合并镜头后需要重新生成首尾帧。",
  };
}

export function mergeDurationMs(target: Shot, source: Shot) {
  const durationMs = target.durationMs + source.durationMs;
  return { durationMs, exceedsLimit: durationMs > 15000 };
}

export function normalizeShotOrder(shots: Shot[]): Shot[] {
  return [...shots].sort((a, b) => a.order - b.order).map((shot, index) => ({ ...shot, order: index }));
}
