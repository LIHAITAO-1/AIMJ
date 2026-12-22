import { describe, expect, it } from "vitest";
import { chunkInputArgs, comfyPromptSubmissionError, createFlashVSRChunkRanges, workflowGraphToPrompt } from "@/lib/flashvsr";

const widget = (name: string) => ({ name });

describe("FlashVSR ComfyUI workflow conversion", () => {
  // 覆盖控件值映射、转接连线和编辑用注释节点过滤。
  it("converts widgets, links through reroutes, and omits editor-only notes", () => {
    const graph = {
      nodes: [
        { id: 1, type: "Note", inputs: [], widgets_values: ["note"] },
        { id: 2, type: "Reroute", inputs: [{ name: "", link: 10 }] },
        { id: 192, type: "INTConstant", inputs: [{ name: "value", widget: widget("value"), link: null }], widgets_values: [2] },
        { id: 194, type: "FlashVSRInitPipe", inputs: ["model", "mode", "alt_vae", "force_offload", "precision", "device", "attention_mode"].map((name) => ({ name, widget: widget(name), link: null })), widgets_values: ["FlashVSR-v1.1", "tiny", "none", true, "bf16", "auto", "sparse_sage_attention"] },
        { id: 195, type: "VHS_LoadVideo", inputs: [{ name: "video", widget: widget("video"), link: null }, { name: "force_rate", widget: widget("force_rate"), link: null }], widgets_values: { video: "input.mp4", force_rate: 0 } },
        { id: 196, type: "FlashVSRNodeAdv", inputs: [{ name: "pipe", link: 11 }, { name: "frames", link: 12 }, { name: "scale", widget: widget("scale"), link: 13 }, ...["color_fix", "tiled_vae", "tiled_dit", "tile_size", "tile_overlap", "unload_dit", "sparse_ratio", "kv_ratio", "local_range", "seed"].map((name) => ({ name, widget: widget(name), link: null }))], widgets_values: [2, true, true, true, 256, 24, false, 2, 3, 11, 987654, "randomize"] },
        { id: 204, type: "VHS_VideoCombine", inputs: [{ name: "images", link: 14 }, { name: "filename_prefix", widget: widget("filename_prefix"), link: null }], widgets_values: { filename_prefix: "comfyui" } },
      ],
      links: [
        [10, 195, 0, 2, 0, "IMAGE"],
        [11, 194, 0, 196, 0, "PIPE"],
        [12, 195, 0, 196, 1, "IMAGE"],
        [13, 192, 0, 196, 2, "INT"],
        [14, 196, 0, 204, 0, "IMAGE"],
      ] as Array<[number, number, number, number, number, string]>,
    };

    const prompt = workflowGraphToPrompt(graph);
    expect(prompt["1"]).toBeUndefined();
    expect(prompt["2"]).toBeUndefined();
    expect(prompt["194"].inputs.mode).toBe("tiny");
    expect(prompt["195"].inputs.video).toBe("input.mp4");
    expect(prompt["196"].inputs).toMatchObject({
      pipe: ["194", 0],
      frames: ["195", 0],
      scale: ["192", 0],
      seed: 987654,
    });
    expect(prompt["204"].inputs.images).toEqual(["196", 0]);
  });

  it("rejects a graph without the FlashVSR input and output nodes", () => {
    expect(() => workflowGraphToPrompt({ nodes: [], links: [] })).toThrow(/\u7ed3\u6784/);
  });

  // 验证5090控制面板提供的API格式工作流可直接用于任务提交。
  it("accepts and copies the control-panel API workflow format", () => {
    const apiWorkflow = {
      "192": { class_type: "INTConstant", inputs: { value: 2 } },
      "194": { class_type: "FlashVSRInitPipe", inputs: { mode: "tiny" } },
      "195": { class_type: "VHS_LoadVideo", inputs: { video: "demo.mp4" } },
      "196": { class_type: "FlashVSRNodeAdv", inputs: { seed: 1 } },
      "204": { class_type: "VHS_VideoCombine", inputs: { filename_prefix: "comfyui" } },
    };
    const prompt = workflowGraphToPrompt(apiWorkflow);
    expect(prompt["195"].inputs.video).toBe("demo.mp4");
    expect(prompt["195"]).not.toBe(apiWorkflow["195"]);
  });
});


describe("FlashVSR submission validation", () => {
  // 即使存在 prompt_id，只要 node_errors 非空也应立即报出节点校验错误。
  it("does not accept a prompt with node validation errors", () => {
    const error = comfyPromptSubmissionError({ prompt_id: "task-1", node_errors: { "196": { errors: ["missing node"] } } }, 200);
    expect(error).toContain("missing node");
  });

  it("accepts a valid queued prompt and reports missing task IDs", () => {
    expect(comfyPromptSubmissionError({ prompt_id: "task-1", node_errors: {} }, 200)).toBeNull();
    expect(comfyPromptSubmissionError({ error: "rejected" }, 400)).toContain("rejected");
  });
});

describe("FlashVSR chunk planning", () => {
  it("keeps overlap only as context and covers every source frame once", () => {
    const ranges = createFlashVSRChunkRanges(250, 96, 16);
    expect(ranges).toEqual([
      { start: 0, end: 96, dropLeading: 0 },
      { start: 80, end: 176, dropLeading: 16 },
      { start: 160, end: 250, dropLeading: 16 },
    ]);
    const kept = ranges.flatMap((range) => Array.from({ length: range.end - range.start - range.dropLeading }, (_, index) => range.start + range.dropLeading + index));
    expect(kept).toEqual(Array.from({ length: 250 }, (_, index) => index));
  });

  it("rejects an overlap that is not smaller than the chunk", () => {
    expect(() => createFlashVSRChunkRanges(10, 16, 16)).toThrow(/重叠帧数/);
  });
});

  it("seeks before decoding CFR segments and counts source frames for variable rate footage", () => {
    const range = { start: 240, end: 336, dropLeading: 16 };
    const args = chunkInputArgs({ fps: 24, constantRate: true }, range, "source.mp4");
    expect(args.indexOf("-ss")).toBeLessThan(args.indexOf("-i"));
    expect(Number(args[args.indexOf("-ss") + 1])).toBe(10);
    const variable = chunkInputArgs({ fps: 24, constantRate: false }, range, "source.mp4");
    expect(variable).not.toContain("-ss");
    expect(variable.join(" ")).toContain("start_frame=240:end_frame=336");
    expect(variable[variable.indexOf("-frames:v") + 1]).toBe("96");
  });
