import { describe, expect, it } from "vitest";
import {
  appendProjectStyleToDescription,
  coerceResolutionForVideoModel,
  getSeedanceModelKey,
  getVideoProviderByModel,
  isSeedanceVideoModel,
  migrateShotAssetsFromStorage,
  normalizeStoryboardLabel,
  snapH3UiDurationSec,
  snapJimengUiDurationSec,
  snapMiniMaxUiDurationSec,
  snapSeedanceUiDurationSec,
  stripText2ImageWords,
} from "@/lib/episode-editor/helpers";
import { videoResultEndpoint, videoSubmitEndpoint } from "@/lib/episode-editor/tasks/video";
import { buildVideoInputPlan } from "@/lib/episode-editor/media-plan";
import { canMergeShots, mergeDurationMs, mergeShotAssets, mergeShotContent } from "@/lib/episode-editor/shot-operations";
import legacyShotAssets from "./fixtures/legacy-shot-assets.json";

describe("episode editor helpers", () => {
  it("preserves provider and model mapping", () => {
    expect(getVideoProviderByModel("MiniMax视频")).toBe("minimax");
    expect(getVideoProviderByModel("MiniMax H3 (本地 RTX 4090)")).toBe("minimax-h3");
    expect(getVideoProviderByModel("Seedance 2.0")).toBe("seedance");
    expect(getSeedanceModelKey("Seedance 2.0")).toBe("seedance-pro");
    expect(isSeedanceVideoModel("Seedance 2 mini")).toBe(true);
    expect(videoSubmitEndpoint("jimeng")).toBe("/api/jimeng/video");
    expect(videoResultEndpoint("minimax-h3")).toBe("/api/minimax-h3/video/result");
  });

  it("keeps the existing duration and resolution compatibility rules", () => {
    expect(snapJimengUiDurationSec(4)).toBe(5);
    expect(snapMiniMaxUiDurationSec(8)).toBe(6);
    expect(snapSeedanceUiDurationSec(20)).toBe(15);
    expect(snapH3UiDurationSec(2)).toBe(4);
    expect(coerceResolutionForVideoModel("MiniMax视频", "480p")).toBe("768p");
    expect(coerceResolutionForVideoModel("MiniMax H3 (本地 RTX 4090)", "1080p")).toBe("768p");
  });

  it("migrates persisted shot assets without dropping unknown fields", () => {
    const migrated = migrateShotAssetsFromStorage(legacyShotAssets as never);
    expect(migrated["shot-fixture"]).toMatchObject({ durationSec: 4, resolution: "720p", singleImageVideoMode: "image2video-camera", legacyField: "keep" });
  });

  it("defaults new frame assets to first-last while preserving explicit legacy single mode", () => {
    const migrated = migrateShotAssetsFromStorage({
      fresh: { ...legacyShotAssets["shot-fixture" as keyof typeof legacyShotAssets], refMode: undefined } as never,
      single: { ...legacyShotAssets["shot-fixture" as keyof typeof legacyShotAssets], refMode: "single" } as never,
    });
    expect(migrated.fresh.frameMode).toBe("first-last");
    expect(migrated.single.frameMode).toBe("single");
  });

  it("normalizes labels and style descriptions", () => {
    expect(normalizeStoryboardLabel("wide shot", "中景")).toBe("远景");
    expect(stripText2ImageWords("适合文生图：教室")).toBe("：教室");
    expect(appendProjectStyleToDescription("教室", "电影写实")).toBe("教室\n项目风格提示词：电影写实");
    expect(appendProjectStyleToDescription("教室\n项目风格提示词：电影写实", "电影写实")).toBe("教室\n项目风格提示词：电影写实");
  });
});

describe("episode media plan and shot operations", () => {
  const baseAsset = {
    keyframePrompt: "关键帧",
    startFramePrompt: "首帧",
    endFramePrompt: "尾帧",
    videoPrompt: "动作",
    actionPrompt: "动作",
    sfx: "风声",
    bgm: "音乐",
    dialogue: "台词",
    imageModel: "即梦",
    videoModel: "Seedance 2 mini",
    lens: "中景",
    movement: "静止",
    angle: "平视",
    frameMode: "first-last" as const,
    refMode: "first-last" as const,
    singleImageVideoMode: "image2video-camera" as const,
    resolution: "720p" as const,
    videoAspectRatio: "16:9" as const,
    durationSec: 5,
  };
  const shot = { id: "s1", chapterId: "c1", order: 0, sceneId: "scene", characterIds: ["a"], scriptLine: "动作", durationMs: 5000, createdAt: "", updatedAt: "" };

  it("builds first-last and single-image plans without silent text fallback", () => {
    const firstLast = buildVideoInputPlan({ shot, asset: baseAsset, prompt: "视频", startImageUrl: "start.png", endImageUrl: "end.png" });
    expect(firstLast).toMatchObject({ ok: true, mode: "image2video-first-last" });
    expect(firstLast.requestBody).toMatchObject({ startImageUrl: "start.png", endImageUrl: "end.png" });
    const missing = buildVideoInputPlan({ shot, asset: baseAsset, prompt: "视频", startImageUrl: "start.png" });
    expect(missing).toMatchObject({ ok: false, error: expect.stringContaining("首帧和尾帧") });
    const single = buildVideoInputPlan({ shot, asset: { ...baseAsset, frameMode: "single", refMode: "single" }, prompt: "视频", singleImageUrl: "image.png" });
    expect(single).toMatchObject({ ok: true, mode: "image2video-camera" });
  });

  it("merges only adjacent shots in one scene and deduplicates content", () => {
    const second = { ...shot, id: "s2", order: 1, characterIds: ["a", "b"], scriptLine: "动作\n反应", durationMs: 6000 };
    expect(canMergeShots(shot, second, "next")).toBe(true);
    expect(canMergeShots(shot, { ...second, sceneId: "other" }, "next")).toBe(false);
    expect(mergeDurationMs(shot, second)).toEqual({ durationMs: 11000, exceedsLimit: false });
    const merged = mergeShotContent(shot, second);
    expect(merged).toMatchObject({ id: "s1", characterIds: ["a", "b"], durationMs: 11000 });
    expect(merged.scriptLine).toBe("动作\n反应");
    expect(mergeShotAssets(baseAsset, { ...baseAsset, actionPrompt: "动作\n新动作", selectedCharacterIds: ["b"] }, 11)).toMatchObject({ durationSec: 11, selectedCharacterIds: ["b"] });
  });
});
