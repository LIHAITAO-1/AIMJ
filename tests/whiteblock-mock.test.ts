import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as submitWhiteBlock } from "@/app/api/auto/whiteblock/route";
import { GET as getWhiteBlockStatus } from "@/app/api/auto/whiteblock/[taskId]/route";
import { GET as getWhiteBlockFile } from "@/app/api/auto/whiteblock/file/route";

const previousMode = process.env.BLENDER_WORKER_MODE;
const previousDuration = process.env.BLENDER_MOCK_DURATION_MS;

afterEach(() => {
  if (previousMode === undefined) delete process.env.BLENDER_WORKER_MODE;
  else process.env.BLENDER_WORKER_MODE = previousMode;
  if (previousDuration === undefined) delete process.env.BLENDER_MOCK_DURATION_MS;
  else process.env.BLENDER_MOCK_DURATION_MS = previousDuration;
});

function pngFile() {
  // 路由仅检查 MIME 与尺寸；此处的最小内容用于覆盖上传流程，不参与真实渲染。
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "reference.png", { type: "image/png" });
}

describe("白模 Mock 工作流", () => {
  it("完成提交、轮询、演示产物预览下载及 Range 请求", async () => {
    process.env.BLENDER_WORKER_MODE = "mock";
    process.env.BLENDER_MOCK_DURATION_MS = "25";

    const form = new FormData();
    form.set("prompt", "公交站白模，人物上车后车辆驶离");
    form.set("duration", "6");
    form.set("quality", "draft");
    form.append("images", pngFile());

    const submitResponse = await submitWhiteBlock(new NextRequest("http://localhost/api/auto/whiteblock", { method: "POST", body: form }));
    expect(submitResponse.status).toBe(200);
    const submitted = await submitResponse.json();
    expect(submitted).toMatchObject({ ok: true, status: "queued", mode: "mock" });
    expect(submitted.taskId).toMatch(/^[a-f0-9]{32}$/);

    await new Promise((resolve) => setTimeout(resolve, 35));
    const statusResponse = await getWhiteBlockStatus(
      new NextRequest(`http://localhost/api/auto/whiteblock/${submitted.taskId}`),
      { params: { taskId: submitted.taskId } },
    );
    const status = await statusResponse.json();
    expect(statusResponse.status).toBe(200);
    expect(status).toMatchObject({ ok: true, status: "ready", progress: 100, mode: "mock" });
    expect(status.files.map((file: { name: string }) => file.name)).toEqual([
      "whiteblock-video.mp4", "model.glb", "model.obj", "model.stl", "scene.blend",
    ]);

    for (const file of status.files as Array<{ name: string; url: string }>) {
      const fileUrl = new URL(file.url, "http://localhost");
      const response = await getWhiteBlockFile(new NextRequest(fileUrl, { headers: { Range: "bytes=0-7" } }));
      expect(response.status, file.name).toBe(206);
      expect(response.headers.get("content-range"), file.name).toMatch(/^bytes 0-7\//);
      expect(response.headers.get("content-disposition"), file.name).toContain(file.name === "whiteblock-video.mp4" ? "inline" : "attachment");
      expect((await response.arrayBuffer()).byteLength, file.name).toBe(8);
    }

    const videoUrl = new URL(status.files[0].url, "http://localhost");
    videoUrl.searchParams.set("inline", "1");
    const suffixResponse = await getWhiteBlockFile(new NextRequest(videoUrl, { headers: { Range: "bytes=-12" } }));
    expect(suffixResponse.status).toBe(206);
    expect(suffixResponse.headers.get("content-range")).toMatch(/^bytes \d+-\d+\/\d+$/);
    expect(suffixResponse.headers.get("content-disposition")).toContain("inline");
    expect((await suffixResponse.arrayBuffer()).byteLength).toBe(12);
  });

  it("拒绝空提示词或缺少图片的任务", async () => {
    process.env.BLENDER_WORKER_MODE = "mock";
    const empty = await submitWhiteBlock(new NextRequest("http://localhost/api/auto/whiteblock", { method: "POST", body: new FormData() }));
    expect(empty.status).toBe(400);
  });
});
