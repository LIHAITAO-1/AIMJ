import { NextRequest, NextResponse } from "next/server";
import { rejectCrossSite, safeWorkerJson, uploadLimit, workerFetch } from "@/lib/server/blender-worker";
import { requireSignedInMember } from "@/lib/server/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/bmp"]);

export async function POST(request: NextRequest) {
  const blocked = rejectCrossSite(request); if (blocked) return blocked;
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;
  try {
    const length = Number(request.headers.get("content-length") || 0);
    const limits = uploadLimit();
    if (length > limits.total + 1024 * 1024) return NextResponse.json({ ok: false, error: "图片总大小不能超过 48MB" }, { status: 413 });
    const form = await request.formData();
    const prompt = String(form.get("prompt") || "").trim();
    const duration = Number(form.get("duration") || 8);
    const quality = String(form.get("quality") || "standard");
    const images = form.getAll("images").filter((value): value is File => value instanceof File && value.size > 0);
    if (!prompt || prompt.length > 6000) return NextResponse.json({ ok: false, error: "请输入 1–6000 字的场景提示词" }, { status: 400 });
    if (!images.length || images.length > 8) return NextResponse.json({ ok: false, error: "请上传 1–8 张参考图" }, { status: 400 });
    if (![6, 8, 10, 12].includes(duration)) return NextResponse.json({ ok: false, error: "时长请选择 6、8、10 或 12 秒" }, { status: 400 });
    if (quality !== "draft" && quality !== "standard") return NextResponse.json({ ok: false, error: "请选择有效的渲染质量" }, { status: 400 });
    let total = 0;
    const outgoing = new FormData(); outgoing.set("prompt", prompt); outgoing.set("duration", String(duration)); outgoing.set("quality", quality);
    for (const image of images) {
      if (!imageTypes.has(image.type.toLowerCase())) return NextResponse.json({ ok: false, error: `不支持的图片格式：${image.name}` }, { status: 400 });
      if (image.size > limits.image) return NextResponse.json({ ok: false, error: `单张图片不能超过 12MB：${image.name}` }, { status: 413 });
      total += image.size; outgoing.append("images", image, image.name);
    }
    if (total > limits.total) return NextResponse.json({ ok: false, error: "图片总大小不能超过 48MB" }, { status: 413 });
    const response = await workerFetch("/jobs", { method: "POST", body: outgoing, signal: AbortSignal.timeout(120_000) });
    const data = await safeWorkerJson(response);
    if (!response.ok || data.ok !== true || typeof data.taskId !== "string") return NextResponse.json({ ok: false, error: String(data.detail || data.error || "白模任务提交失败") }, { status: response.status || 502 });
    return NextResponse.json({ ok: true, taskId: data.taskId, status: data.status || "queued" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "白模任务提交失败";
    return NextResponse.json({ ok: false, error: message }, { status: /尚未配置|必须使用 HTTPS|有效的 HTTP/i.test(message) ? 503 : 502 });
  }
}
