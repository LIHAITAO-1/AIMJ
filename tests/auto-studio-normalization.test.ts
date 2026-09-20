import { describe, expect, it } from "vitest";
import {
  audioVariantFor,
  generatedCameraDescription,
  generatedMatchesShot,
  isRetryableVideoError,
  normalizeAnalysisTask,
  normalizeImageTask,
  normalizeProject,
  normalizeShotForRender,
  sceneNamesReferToSameAsset,
  safeIdList,
} from "@/lib/auto-studio/normalization";
import type { Shot } from "@/lib/auto-studio/types";
import { videoResultEndpoint, videoSubmitEndpoint } from "@/lib/auto-studio/tasks/video";
import { collectCanvasReferenceMedia, isReferenceVideoNode } from "@/lib/auto-studio/canvas-media";
import { pollUntil } from "@/lib/auto-studio/tasks/polling";
import { vi } from "vitest";
import legacyProject from "./fixtures/legacy-project.json";

const shot = (overrides: Partial<Shot> = {}): Shot => ({
  id: "shot-1",
  number: 1,
  sceneNo: "1-1",
  time: "日 / 内",
  sceneId: "scene-1",
  sceneIds: ["scene-1"],
  characterIds: ["character-1"],
  propIds: [],
  duration: 5,
  continuity: false,
  story: "镜头",
  camera: "中景",
  status: "idle",
  videoUrl: "",
  error: "",
  ...overrides,
});

describe("Auto Studio normalization", () => {
  it("accepts valid persisted tasks and rejects malformed tasks", () => {
    expect(normalizeImageTask({ taskId: "task-1", action: "scene", startedAt: 10 })).toEqual({ taskId: "task-1", action: "scene", startedAt: 10 });
    expect(normalizeImageTask({ taskId: "task-1", action: "unknown", startedAt: 10 })).toBeUndefined();
    expect(normalizeAnalysisTask({ id: "analysis-task-1234567890", script: "剧本", startedAt: 10, visualMode: "anime", languageModel: "unknown" })).toMatchObject({ id: "analysis-task-1234567890", visualMode: "anime", entitiesReady: false });
    expect(normalizeAnalysisTask({ id: "short", script: "剧本", startedAt: 10 })).toBeUndefined();
  });

  it("normalizes legacy shot references without changing content", () => {
    expect(safeIdList(["a", "", 2, "b"])).toEqual(["a", "b"]);
    expect(normalizeShotForRender(shot({ sceneIds: [], sceneId: "legacy-scene", characterIds: undefined as never, status: "failed", error: "" }))).toMatchObject({ sceneIds: ["legacy-scene"], sceneId: "legacy-scene", characterIds: [], error: "视频任务失败，未返回具体原因" });
  });

  it("matches generated shots by beat ids before legacy shot index", () => {
    expect(generatedMatchesShot({ sceneNo: "1-1", beatIds: ["b1"] }, shot({ beatIds: ["b1"] }))).toBe(true);
    expect(generatedMatchesShot({ sceneNo: "1-1", beatIds: ["b2"] }, shot({ beatIds: ["b1"] }))).toBe(false);
    expect(generatedMatchesShot({ sceneNo: "1-1", shotIndex: 2 }, shot({ shotIndex: 2 }))).toBe(true);
    expect(generatedCameraDescription({ cameraNote: "推近", shotType: "特写", angle: "平视", movement: "推近" })).toBe("推近，特写，平视");
  });

  it("matches scene assets by normalized exact or specific containing names", () => {
    expect(sceneNamesReferToSameAsset("赵辰的香港公寓", "香港公寓")).toBe(true);
    expect(sceneNamesReferToSameAsset("香港公寓", "学校")).toBe(false);
  });

  it("keeps only retryable video failures retryable", () => {
    expect(isRetryableVideoError("TASK_STOPPED")).toBe(false);
    expect(isRetryableVideoError("参数无效")).toBe(false);
    expect(isRetryableVideoError("服务暂时不可用")).toBe(true);
  });

  it("reads the zh-CN compatibility variant from legacy shot fields", () => {
    expect(audioVariantFor(shot({ audioUrl: "audio.mp3", finalVideoUrl: "final.mp4" }), "zh-CN")).toMatchObject({ language: "zh-CN", audioUrl: "audio.mp3", finalVideoUrl: "final.mp4" });
    expect(audioVariantFor(shot(), "en-US")).toBeUndefined();
  });

  it("normalizes a persisted project while retaining project and media fields", () => {
    const project = normalizeProject(legacyProject, 0);
    expect(project).toMatchObject({ id: "project-legacy-fixture", title: "旧项目样本", sourceScript: expect.stringContaining("教室"), model: "h3", characters: [{ image: "legacy-character.png" }], shots: [{ videoUrl: "legacy-video.mp4", error: "视频任务失败，未返回具体原因" }] });
  });

  it("keeps Auto video endpoints stable for every model", () => {
    expect(videoSubmitEndpoint("h3")).toBe("/api/public/h3/video");
    expect(videoSubmitEndpoint("autodl-h3")).toBe("/api/public/autodl/video");
    expect(videoSubmitEndpoint("seedance-pro")).toBe("/api/public/seedance/video");
    expect(videoResultEndpoint("seedance-mini")).toBe("/api/public/seedance/video/result");
  });

  it("collects connected image and video outputs for a reference video node", () => {
    const document = {
      version: 1 as const,
      mode: "shot" as const,
      scopeId: "shot-1",
      updatedAt: "",
      nodes: [
        { id: "image-output", kind: "image-generate" as const, title: "图片", x: 0, y: 0, url: "https://cdn.test/image.png" },
        { id: "video-output", kind: "output" as const, title: "视频", x: 0, y: 0, url: "https://cdn.test/video.mp4" },
        { id: "reference-video", kind: "video-generate" as const, title: "参考生视频", x: 0, y: 0, toolMode: "reference-to-video" },
      ],
      edges: [
        { id: "image-edge", source: "image-output", target: "reference-video" },
        { id: "video-edge", source: "video-output", target: "reference-video" },
        { id: "duplicate-image-edge", source: "image-output", target: "reference-video" },
      ],
    };

    expect(isReferenceVideoNode(document.nodes[2])).toBe(true);
    expect(collectCanvasReferenceMedia(document, "reference-video")).toEqual({
      images: ["https://cdn.test/image.png"],
      videos: ["https://cdn.test/video.mp4"],
    });
  });

  it("polls until ready and clears its timer after completion", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const promise = pollUntil({
      deadline: Date.now() + 1_000,
      intervalMs: 10,
      timeoutMessage: "TIMEOUT",
      poll: async () => (++calls >= 2 ? "ready" : undefined),
    });
    await vi.advanceTimersByTimeAsync(20);
    await expect(promise).resolves.toBe("ready");
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("supports cancellation without leaving a timer behind", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const promise = pollUntil({ deadline: Date.now() + 1_000, intervalMs: 100, timeoutMessage: "TIMEOUT", poll: async () => undefined, signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("propagates task failures and times out pending tasks", async () => {
    await expect(pollUntil({ deadline: Date.now() + 100, intervalMs: 0, timeoutMessage: "TIMEOUT", poll: async () => { throw new Error("REMOTE_FAILED"); } })).rejects.toThrow("REMOTE_FAILED");

    vi.useFakeTimers();
    const promise = pollUntil({ deadline: Date.now() + 10, intervalMs: 5, timeoutMessage: "TIMEOUT", poll: async () => undefined });
    const timeoutExpectation = expect(promise).rejects.toThrow("TIMEOUT");
    await vi.advanceTimersByTimeAsync(15);
    await timeoutExpectation;
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
