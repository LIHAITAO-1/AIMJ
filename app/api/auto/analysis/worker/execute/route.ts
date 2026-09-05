import { NextRequest, NextResponse } from "next/server";
import { POST as extractCharacterScenes } from "@/app/api/ai/extract-character-scenes/route";
import { POST as generateStoryboard } from "@/app/api/ai/generate-storyboard/route";
import {
  failAutoAnalysisJob,
  finishAutoAnalysisSceneJob,
  getAutoAnalysisJob,
  getAutoAnalysisTaskById,
  saveAutoAnalysisJobEntities,
  type AutoAnalysisEntities,
} from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

function authorized(request: NextRequest): boolean {
  const secret = process.env.AUTO_ANALYSIS_WORKER_TOKEN?.trim();
  return !secret || request.headers.get("x-auto-analysis-worker-token") === secret;
}

function endpointError(payload: unknown, fallback: string): Error {
  const source = payload && typeof payload === "object" ? payload as { error?: unknown } : {};
  return new Error(typeof source.error === "string" ? source.error : fallback);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: "WORKER_UNAUTHORIZED" }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { jobId?: string; workerToken?: string };
  if (!body.jobId || !body.workerToken) return NextResponse.json({ ok: false, error: "缺少 jobId 或 workerToken" }, { status: 400 });
  const pool = getPool();
  const job = await getAutoAnalysisJob(pool, body.jobId);
  if (!job || job.status !== "processing") return NextResponse.json({ ok: false, error: "任务未处于可执行状态" }, { status: 409 });
  const task = await getAutoAnalysisTaskById(pool, job.taskId);
  if (!task || task.status === "cancelled") return NextResponse.json({ ok: true, status: "cancelled" });

  try {
    if (job.kind === "entities") {
      const response = await extractCharacterScenes(new NextRequest("http://internal.local/api/ai/extract-character-scenes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: job.script, languageModel: task.languageModel }),
      }));
      const data = await response.json().catch(() => null) as AutoAnalysisEntities | null;
      if (!response.ok || !data) throw endpointError(data, "角色与场景识别失败");
      await saveAutoAnalysisJobEntities(pool, job.id, body.workerToken, {
        characters: Array.isArray(data.characters) ? data.characters : [],
        scenes: Array.isArray(data.scenes) ? data.scenes : [],
        props: Array.isArray(data.props) ? data.props : [],
      });
      return NextResponse.json({ ok: true, status: "ready", kind: job.kind });
    }

    if (!task.entities) throw new Error("角色与场景尚未完成");
    const response = await generateStoryboard(new NextRequest("http://internal.local/api/ai/generate-storyboard", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        script: job.script,
        sceneNo: job.sceneNo,
        sceneNames: task.entities.scenes.map((scene) => String(scene.name || "")).filter(Boolean),
        sceneCatalog: task.entities.scenes.map((scene) => ({ name: String(scene.name || ""), description: String(scene.description || "") })).filter((scene) => scene.name),
        characterNames: task.entities.characters.map((character) => String(character.name || "")).filter(Boolean),
        propNames: task.entities.props.map((prop) => String(prop.name || "")).filter(Boolean),
        maxDurationSec: 15,
        visualMode: task.visualMode,
        languageModel: task.languageModel,
      }),
    }));
    const data = await response.json().catch(() => null) as { shots?: Array<Record<string, unknown>> } | null;
    if (!response.ok || !data) throw endpointError(data, "分镜生成失败");
    await finishAutoAnalysisSceneJob(pool, job.id, body.workerToken, { shots: Array.isArray(data.shots) ? data.shots : [] });
    return NextResponse.json({ ok: true, status: "ready", kind: job.kind });
  } catch (error) {
    await failAutoAnalysisJob(pool, job.id, body.workerToken, error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "任务执行失败" }, { status: 500 });
  }
}
