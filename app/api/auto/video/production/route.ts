import { NextResponse } from "next/server";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { normalizeProject } from "@/lib/auto-studio/normalization";
import { batchActive } from "@/lib/auto-studio/storyboard";
import { listAutoProjects } from "@/lib/server/auto-projects";
import { getPool } from "@/lib/server/members";
import { assembleCut, reviewVideo } from "@/lib/server/production-edit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let rendering = false;
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "不允许跨站请求" }, { status: 403 });
  if (process.env.AUTO_MEDIA_ENABLED !== "true")
    return NextResponse.json(
      { error: "服务端需配置 AUTO_MEDIA_ENABLED=true，并安装 FFmpeg 和 ffprobe" },
      { status: 503 },
    );
  const body = await request.json().catch(() => null);
  if (!body?.workspaceKey || !body.projectId || !["review", "edit"].includes(body.action))
    return NextResponse.json({ error: "请选择有效项目" }, { status: 400 });
  if (rendering) return NextResponse.json({ error: "服务器正在处理其他媒体，请稍后再试" }, { status: 409 });
  rendering = true;
  let dir: string | undefined;
  try {
    const rows = await listAutoProjects(getPool(), body.workspaceKey);
    const project = normalizeProject(
      rows.find((item) => item.id === body.projectId),
      0,
    );
    if (!project || batchActive(project.videoBatch)) throw new Error("项目未保存或后台任务尚未完成");
    if (body.action === "review") {
      const shot = project.shots.find((s) => s.id === body.shotId);
      if (!shot || shot.videoUrl !== body.url) throw new Error("视频版本已变更，请刷新后重试");
      return NextResponse.json({ review: await reviewVideo(project, shot, body.vision === true) });
    }
    dir = await mkdtemp(join(tmpdir(), "aimj-export-"));
    const path = await assembleCut(project, project.audioLanguage, dir, request.signal);
    const size = (await stat(path)).size;
    const stream = createReadStream(path);
    const folder = dir;
    stream.on("close", () => {
      void rm(folder, { recursive: true, force: true }).catch(() => undefined);
    });
    dir = undefined;
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(size),
        "Content-Disposition": "attachment; filename=episode.mp4",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error && /[一-龥]/.test(error.message)
            ? error.message
            : "媒体处理失败，请检查数据库、源文件和服务配置",
      },
      { status: 422 },
    );
  } finally {
    rendering = false;
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
