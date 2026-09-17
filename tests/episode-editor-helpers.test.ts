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

  it("normalizes labels and style descriptions", () => {
    expect(normalizeStoryboardLabel("wide shot", "中景")).toBe("远景");
    expect(stripText2ImageWords("适合文生图：教室")).toBe("：教室");
    expect(appendProjectStyleToDescription("教室", "电影写实")).toBe("教室\n项目风格提示词：电影写实");
    expect(appendProjectStyleToDescription("教室\n项目风格提示词：电影写实", "电影写实")).toBe("教室\n项目风格提示词：电影写实");
  });
});
