import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasVideoRequest, canvasVideoSettings } from "@/lib/auto-studio/canvas-video";
import { makeEmptyProject, normalizeProject } from "@/lib/auto-studio/normalization";
import { mergeAutoProjects, saveAutoProject } from "@/lib/auto-studio/projects";
import { PendingVideoError, runStoryboardBatch, videoFailurePatch, videoReadyPatch, waitForVideo } from "@/lib/auto-studio/tasks/video";
import type { Shot } from "@/lib/auto-studio/types";
import type { CanvasDocument, CanvasNode } from "@/lib/episode-editor/canvas";

function shot(number: number, sceneNo = "A", continuity = false): Shot {
  return {
    id: `s${number}`, number, sceneNo, continuity, sceneId: sceneNo, sceneIds: [sceneNo],
    characterIds: [], propIds: [], story: "敲门", camera: "特写", time: "日", duration: 6,
    status: "idle", error: "", videoUrl: "",
  };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("批量生成与重拍", () => {
  it("H3 跨场次串行、同场按镜号处理；上镜失败阻断连续镜但仍处理独立镜", async () => {
    const shots = [shot(2, "A", true), shot(1), shot(3, "A", true), shot(4), shot(5, "B"), shot(6, "C")];
    const submitted: number[] = [];
    const skipped: number[] = [];
    let active = 0;
    const result = await runStoryboardBatch({
      targets: shots, shots, model: "h3", cancelled: () => false, progress: vi.fn(),
      validate: (item) => item.number === 5 ? "缺少道具" : null,
      skip: (item) => skipped.push(item.number),
      submit: async (item) => {
        expect(++active).toBe(1);
        await Promise.resolve();
        submitted.push(item.number);
        active--;
        return item.number !== 1;
      },
    });
    expect(result).toEqual({ completed: 2, failed: 1, skipped: 3 });
    expect(submitted).toEqual([1, 4, 6]);
    expect(skipped).toEqual([2, 3, 5]);
  });

  it("停止后不领取新镜头，保留已完成视频直到替换成功", async () => {
    const shots = [shot(1), shot(2)];
    const submit = vi.fn(async () => true);
    await runStoryboardBatch({ shots, targets: shots, submit, model: "h3", skip: vi.fn(), progress: vi.fn(),
      cancelled: () => submit.mock.calls.length > 0, validate: () => null });
    expect(submit).toHaveBeenCalledTimes(1);
    const before = { ...shots[0], videoUrl: "old", lastFrameUrl: "frame", taskId: "retry", finalVideoUrl: "dubbed", audioVariants: { en: { language: "en", finalVideoUrl: "en" } } };
    expect({ ...before, ...videoFailurePatch(before, "失败") }).toMatchObject({ videoUrl: "old", finalVideoUrl: "dubbed", lastFrameUrl: "frame", status: "ready", taskId: undefined });
    expect({ ...before, ...videoReadyPatch("new") }).toMatchObject({ videoUrl: "new", finalVideoUrl: undefined, lastFrameUrl: undefined, audioVariants: undefined, taskId: undefined });
  });

  it("恢复横屏草稿，保留已接单任务，解除无编号的排队状态", () => {
    const draft = normalizeProject({ ratio: "16:9", shots: [
      { ...shot(1), status: "queued" }, { ...shot(2), status: "queued", taskId: "id-2", provider: "h3" },
      { ...shot(3), status: "processing", videoUrl: "old" },
    ] }, 0)!;
    expect(draft.ratio).toBe("16:9");
    expect(draft.shots.map((item) => item.status)).toEqual(["stopped", "processing", "ready"]);
    expect(draft.shots[1].taskId).toBe("id-2");
  });
});

describe("视频查询", () => {
  const wait = (signal = new AbortController().signal) => waitForVideo({ taskId: "job", provider: "seedance-pro", signal, intervalMs: 1, deadline: Date.now() + 10000 });
  it("网关短时异常后只查询原任务，不重复提交", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      .mockResolvedValueOnce(Response.json({ ok: true, status: "ready", videoUrl: "done" }));
    vi.stubGlobal("fetch", fetcher);
    await expect(wait()).resolves.toBe("done");
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [url, request] of fetcher.mock.calls) {
      expect(url).toBe("/api/public/seedance/video/result");
      expect(JSON.parse(request.body)).toEqual({ taskId: "job" });
    }
  });
  it("连续查询失败保留任务，模型明确拒绝时才结束", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetcher);
    const error = await wait().catch((reason) => reason);
    expect(error).toBeInstanceOf(PendingVideoError);
    expect({ taskId: "job", ...videoFailurePatch(shot(1), error) }).toMatchObject({ status: "processing", taskId: "job" });
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, status: "failed", error: "模型拒绝" }));
    await expect(wait()).rejects.toThrow("模型拒绝");
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it("等待期间取消不会再次查询", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const controller = new AbortController();
    const request = wait(controller.signal);
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("画布交接", () => {
  it("按端口而非连线顺序取首尾帧，尊重节点选择的模型与画幅", async () => {
    vi.stubGlobal("window", { location: { origin: "https://studio.test" } });
    const project = { ...makeEmptyProject(), ratio: "16:9", model: "seedance-pro" as const };
    const node: CanvasNode = { id: "render", title: "视频", x: 0, y: 0, kind: "video-generate", generationMode: "first-last",
      generationParameters: { ...canvasVideoSettings(project, 6), resolution: "1080p", model: "autodl-h3" } };
    const inputs: CanvasNode[] = ["end-frame", "start-frame"].map((id) => ({ id, x: 0, y: 0, kind: "image", title: id, url: `https://cdn.test/${id}` }));
    const doc: CanvasDocument = { version: 1, mode: "shot", scopeId: "s1", updatedAt: "", nodes: [node, ...inputs],
      edges: inputs.map(({ id }) => ({ id, source: id, target: node.id, targetPort: id })) };
    const result = await canvasVideoRequest(doc, node, shot(1), project);
    expect(result).toMatchObject({ model: "autodl-h3", body: { resolution: "1080p横", referenceImageUrls: ["https://cdn.test/start-frame", "https://cdn.test/end-frame"] } });
    node.generationParameters!.model = "h3";
    expect(await canvasVideoRequest(doc, node, shot(1), project)).toMatchObject({ model: "h3", body: { startImageUrl: inputs[1].url, endImageUrl: inputs[0].url } });
    doc.edges.pop();
    await expect(canvasVideoRequest(doc, node, shot(1), project)).rejects.toThrow("首帧");
  });

  it("旧的远端副本不能覆盖较新的本机任务；同一项目的保存请求不会乱序", async () => {
    const local = { ...makeEmptyProject("a"), updatedAt: "2026-01-02", shots: [{ ...shot(1), taskId: "new" }] };
    const remote = { ...local, updatedAt: "2026-01-01", shots: [] };
    expect(mergeAutoProjects([remote], [local])[0].shots[0].taskId).toBe("new");
    let finish!: (value: Response) => void;
    const fetcher = vi.fn().mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve; })).mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    const first = saveAutoProject("ws", remote);
    const second = saveAutoProject("ws", local);
    expect(fetcher).toHaveBeenCalledTimes(1);
    finish(Response.json({ error: "项目过大" }, { status: 413 }));
    await expect(first).rejects.toThrow("项目过大");
    await second;
    expect(JSON.parse(fetcher.mock.calls[1][1].body).project.shots[0].taskId).toBe("new");
  });
});
