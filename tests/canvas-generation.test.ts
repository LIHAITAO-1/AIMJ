import { describe, expect, it } from "vitest";
import {
  canvasNodePorts,
  defaultCanvasGenerationParameters,
  validateCanvasConnection,
  type CanvasNode,
} from "@/lib/episode-editor/canvas";

const node = (patch: Partial<CanvasNode>): CanvasNode => ({
  id: patch.id || "node",
  kind: patch.kind || "text",
  title: patch.title || "节点",
  x: 0,
  y: 0,
  ...patch,
});

describe("镜界生成函数端口", () => {
  it("首尾帧视频函数提供首帧、尾帧和文本输入", () => {
    const ports = canvasNodePorts(node({ kind: "video-generate", generationMode: "first-last" }));

    expect(ports.filter((port) => port.direction === "input").map((port) => port.id)).toEqual([
      "exec-in",
      "start-frame",
      "end-frame",
      "prompt",
    ]);
    expect(ports.find((port) => port.id === "output")?.type).toBe("video");
  });

  it("拒绝图片连接到视频输入", () => {
    const image = node({ id: "image", kind: "image" });
    const video = node({ id: "video", kind: "video-generate", generationMode: "video-to-video" });

    expect(validateCanvasConnection(image, "output", video, "source-video")).toBe("图片输出不能连接到输入视频");
  });

  it("允许文本连接到生成函数的文本输入", () => {
    const text = node({ id: "text", kind: "text" });
    const video = node({ id: "video", kind: "video-generate", generationMode: "text-to-video" });

    expect(validateCanvasConnection(text, "output", video, "prompt")).toBeNull();
  });

  it("新建函数拥有可编辑的默认生成参数", () => {
    expect(defaultCanvasGenerationParameters("first-last")).toMatchObject({
      aspectRatio: "16:9",
      resolution: "768p",
      model: "h3",
      duration: 5,
    });
  });
});
