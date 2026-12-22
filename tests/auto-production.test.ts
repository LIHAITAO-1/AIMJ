import { describe, expect, it, vi } from "vitest";
import { makeEmptyProject, normalizeProject } from "@/lib/auto-studio/normalization";
import { executeCanvas, planCanvas } from "@/lib/auto-studio/canvas-runner";
import { chooseTake, replaceVideo } from "@/lib/auto-studio/tasks/video";
import { inheritedState, preflight, storyboardRequest } from "@/lib/auto-studio/storyboard";
import { mergeAutoProjects } from "@/lib/auto-studio/projects";
import type { Shot, VideoBatch } from "@/lib/auto-studio/types";
import type { CanvasDocument, CanvasNode } from "@/lib/episode-editor/canvas";
import { advanceBatch } from "@/lib/server/video-queue";
import { technicalFindings, editList, exportSize } from "@/lib/server/production-edit";
import { trustedMediaUrl } from "@/lib/server/production-media";

const shot = (number: number, sceneNo = "A"): Shot => ({
  id: `shot-${number}`,
  number,
  sceneNo,
  time: "日",
  sceneId: "scene",
  sceneIds: ["scene"],
  propIds: [],
  characterIds: [],
  duration: 6,
  continuity: false,
  story: "她走进屋子",
  prompt: "推镜",
  camera: "中景",
  status: "idle",
  videoUrl: "",
  error: "",
});
function fixture() {
  return {
    ...makeEmptyProject("test"),
    model: "autodl-h3" as const,
    shots: [shot(1), { ...shot(2), continuity: true }, shot(3, "B")],
    scenes: [{ id: "scene", time: "日", name: "家", description: "老屋", image: "https://cdn.test/room.png" }],
  };
}
const batch = (): VideoBatch => ({
  id: "batch",
  ids: fixture().shots.map((s) => s.id),
  index: 0,
  failed: [],
  state: "queued",
});

describe("后台任务计划与恢复", () => {
  it("预检找到丢失素材并阻断连续分镜，不影响其他场次的预计消耗", () => {
    const project = fixture();
    project.shots[0].propIds = ["missing"];
    const report = preflight(project, false);
    expect(report.blocked.size).toBe(2);
    expect(report.seconds).toBe(6);
    expect(report.valid[0].number).toBe(3);
  });
  it("先持久化提交标记，再提交；查询失败后只查原单，第二镜使用新尾帧", async () => {
    const p = fixture(),
      b = batch(),
      calls: string[] = [];
    const persist = vi.fn(async () => {
      calls.push(b.state);
    });
    const request = vi.fn(async (path: string) => {
      calls.push(path);
      return { taskId: "job" };
    });
    await advanceBatch(p, b, persist, request);
    expect(calls).toEqual(["submitting", "/api/public/autodl/video"]);
    await advanceBatch(p, b, persist, async () => {
      throw Error("offline");
    });
    expect(b.taskId).toBe("job");
    expect(b.index).toBe(0);
    await advanceBatch(p, b, persist, async () => ({ status: "ready", videoUrl: "v1" }));
    const tail = vi.fn().mockResolvedValue("https://cdn.test/first.jpg");
    const next = vi.fn().mockResolvedValue({ taskId: "job2" });
    await advanceBatch(p, b, persist, next, tail);
    expect(tail).toHaveBeenCalledWith("v1");
    expect(next.mock.calls[0][1].referenceImageUrls[0]).toBe("https://cdn.test/first.jpg");
  });
  it("提交时重启不重发未知订单，后续依赖镜头跳过，取消后不领取剩余任务", async () => {
    const p = fixture(),
      b = batch(),
      request = vi.fn();
    b.state = "submitting";
    await advanceBatch(p, b, vi.fn(), request);
    await advanceBatch(p, b, vi.fn(), request);
    expect(b.failed).toEqual(["shot-1", "shot-2"]);
    b.cancel = true;
    await advanceBatch(p, b, vi.fn(), request);
    expect(b.state).toBe("cancelled");
    expect(request).not.toHaveBeenCalled();
  });
  it("本机时间较新也不能覆盖已完成的服务端批次", () => {
    const p = fixture();
    const b = batch();
    const local = { ...p, updatedAt: "2026-05-02", videoBatch: b };
    const server = { ...p, updatedAt: "2026-05-01", videoBatch: { ...b, state: "completed" } };
    expect(mergeAutoProjects([server], [local])[0].videoBatch?.state).toBe("completed");
  });
  it("同一场次继承上镜未改的字段，并向模型发送绑定机位", async () => {
    const p = fixture();
    p.shots[0].sceneState = { wardrobe: "蓝外套", props: "甲持钥匙" };
    p.shots[1].sceneState = { props: "乙持钥匙" };
    p.shots[1].directorFrame = { url: "https://cdn.test/cam.png", note: "侧拍，35°" };
    expect(inheritedState(p.shots, p.shots[1])).toEqual({ wardrobe: "蓝外套", props: "乙持钥匙" });
    expect(inheritedState(p.shots, p.shots[2])).toEqual({});
    const req = await storyboardRequest(p.shots[1], p, "", { resolve: async (url) => url, optimize: vi.fn() });
    expect(req.prompt).toContain("35°");
    expect(req.prompt).toContain("乙持钥匙");
    expect(req.referenceImageUrls).toContain("https://cdn.test/cam.png");
  });
  it("在版本间切换时保留原版配音和质检结果，不沿用旧尾帧", () => {
    const original: Shot = {
      ...shot(1),
      videoUrl: "original",
      status: "ready",
      finalVideoUrl: "dub",
      lastFrameUrl: "tail",
      review: { engine: "技术", url: "original", status: "pass", findings: [], checkedAt: "today" },
    };
    const current = { ...original, ...replaceVideo(original, "new", "h3", "take2") };
    const restored = normalizeProject({ ...fixture(), shots: [current] }, 0)!.shots[0];
    expect(restored.takes).toHaveLength(2);
    expect(restored.review).toBeUndefined();
    expect(chooseTake(restored, "original")).toMatchObject({
      videoUrl: "original",
      finalVideoUrl: "dub",
      review: { status: "pass" },
      lastFrameUrl: undefined,
    });
  });
});

function graph(): CanvasDocument {
  const n = (id: string, kind: CanvasNode["kind"]): CanvasNode => ({ id, title: id, kind, x: 0, y: 0 });
  return {
    version: 1,
    mode: "shot",
    scopeId: "A",
    updatedAt: "",
    nodes: [
      n("out", "output"),
      { ...n("v", "video-generate"), generationMode: "first-last" },
      n("a", "image-generate"),
      { ...n("b", "image-generate"), url: "existing" },
      n("scratch", "video-generate"),
    ],
    edges: [
      { id: "1", source: "a", target: "v", targetPort: "start-frame" },
      { id: "2", source: "b", target: "v", targetPort: "end-frame" },
      { id: "3", source: "v", target: "out", targetPort: "input" },
    ],
  };
}
describe("画布执行", () => {
  it("按依赖顺序计算，跳过已完成素材与无关分支，使用上游新结果", async () => {
    const doc = graph(),
      plan = planCanvas(doc);
    expect(plan.map((n) => n.id)).toEqual(["a", "v"]);
    const result = await executeCanvas(doc, plan, new AbortController().signal, async (node, snapshot) => {
      if (node.id === "v") expect(snapshot.nodes.find((n) => n.id === "a")?.url).toBe("made-a");
      return `made-${node.id}`;
    });
    expect(result.nodes.find((n) => n.id === "v")?.url).toBe("made-v");
  });
  it("断线和循环在提交前报错；上游失败停止下游", async () => {
    const doc = graph();
    const execute = vi.fn().mockRejectedValue(new Error("失败"));
    await expect(executeCanvas(doc, planCanvas(doc), new AbortController().signal, execute)).rejects.toThrow(
      "失败",
    );
    expect(execute).toHaveBeenCalledTimes(1);
    doc.edges.shift();
    expect(() => planCanvas(doc)).toThrow("缺少首尾帧");
    const cycle = graph();
    cycle.nodes[2].generationMode = "image-to-image";
    cycle.nodes[3].generationMode = "image-to-image";
    cycle.edges.push(
      { id: "4", source: "a", target: "b", targetPort: "reference-image" },
      { id: "5", source: "b", target: "a", targetPort: "reference-image" },
    );
    expect(() => planCanvas(cycle)).toThrow("循环");
  });
});

describe("检查与成片", () => {
  it("检查黑屏、静帧和时长异常，不把正常短镜误报为异常", () => {
    expect(technicalFindings(5.1, 5, "")).toEqual([]);
    expect(technicalFindings(3, 6, "lavfi.black_start=0 lavfi.freezedetect.freeze_start=1")).toHaveLength(3);
  });
  it("要求完整成片并按镜号选用对应配音，阻止未批准的外部素材地址", () => {
    const p = fixture();
    expect(() => editList(p, "zh-CN")).toThrow(/第 1 镜/);
    for (const item of p.shots) {
      item.status = "ready";
      item.videoUrl = item.id;
    }
    p.shots[0].audioVariants = { en: { language: "en", finalVideoUrl: "dub" } };
    p.shots.reverse();
    expect(editList(p, "en").map((i) => i.url)).toEqual(["dub", "shot-2", "shot-3"]);
    expect(exportSize("9:16")).toEqual([720, 1280]);
    expect(() => trustedMediaUrl("https://unlisted.invalid/file")).toThrow();
  });
});
