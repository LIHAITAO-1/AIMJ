import { NextRequest, NextResponse } from "next/server";
import { POST as extractCharacterScenes } from "@/app/api/ai/extract-character-scenes/route";
import { POST as generateStoryboard } from "@/app/api/ai/generate-storyboard/route";
import {
  claimAutoAnalysisTask,
  failAutoAnalysisTask,
  finishAutoAnalysisTask,
  getAutoAnalysisTask,
  renewAutoAnalysisLease,
  saveAutoAnalysisEntities,
  isAutoAnalysisTaskCancelled,
  registerAutoAnalysisController,
  unregisterAutoAnalysisController,
  AutoAnalysisCancelledError,
  isAutoAnalysisCancelledError,
  type AutoAnalysisEntities,
} from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

type EntityResponse = AutoAnalysisEntities;

function endpointError(payload: unknown, fallback: string): Error {
  const source = payload && typeof payload === "object" ? payload as { error?: unknown } : {};
  return new Error(typeof source.error === "string" ? source.error : fallback);
}

function internalFetchError(error: unknown): string {
  if (!error || typeof error !== "object") return "未知网络错误";
  const source = error as { cause?: unknown; code?: unknown; errno?: unknown; syscall?: unknown; hostname?: unknown };
  const cause = source.cause && typeof source.cause === "object"
    ? source.cause as { code?: unknown; errno?: unknown; syscall?: unknown; hostname?: unknown }
    : undefined;
  const code = [source.code, source.errno, cause?.code, cause?.errno].find((value) => typeof value === "string") as string | undefined;
  const syscall = [source.syscall, cause?.syscall].find((value) => typeof value === "string") as string | undefined;
  const hostname = [source.hostname, cause?.hostname].find((value) => typeof value === "string") as string | undefined;
  const detail = [code, syscall, hostname].filter(Boolean);
  return detail.length ? detail.join(" / ") : "连接被拒绝、中断或超时";
}

async function callInternalEndpoint(
  pathname: string,
  body: Record<string, unknown>,
  stage: string,
  signal: AbortSignal,
): Promise<Response> {
  try {
    const handler = pathname === "/api/ai/extract-character-scenes"
      ? extractCharacterScenes
      : generateStoryboard;
    // 直接调用同进程处理器，避免长时间 DeepSeek 任务被内部 HTTP 的 headers timeout 中断。
    return await handler(new NextRequest(`http://internal.local${pathname}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }));
  } catch (error) {
    throw new Error(`${stage}处理失败；${internalFetchError(error)}。`);
  }
}

async function throwIfAutoAnalysisCancelled(pool: ReturnType<typeof getPool>, taskId: string, signal: AbortSignal) {
  if (signal.aborted || await isAutoAnalysisTaskCancelled(pool, taskId)) {
    throw new AutoAnalysisCancelledError();
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { workspaceKey?: string; taskId?: string };
  const pool = getPool();
  try {
    const claimed = await claimAutoAnalysisTask(pool, body.workspaceKey, body.taskId);
    if (!claimed) {
      const task = await getAutoAnalysisTask(pool, body.workspaceKey, body.taskId);
      return NextResponse.json({ ok: true, status: task?.status || "missing" });
    }

    const { task, workerToken } = claimed;
    const controller = new AbortController();
    registerAutoAnalysisController(task.id, controller);
    const leaseHeartbeat = setInterval(() => {
      void renewAutoAnalysisLease(pool, task.id, workerToken).catch((error) => {
        console.error("Renew Auto analysis task lease failed:", error);
      });
    }, 60_000);
    try {
      await throwIfAutoAnalysisCancelled(pool, task.id, controller.signal);
      // 已保存角色场景后可从分镜阶段继续，避免租约恢复时重复调用 DeepSeek。
      let entities = task.entities;
      if (!entities) {
        const entityResponse = await callInternalEndpoint(
          "/api/ai/extract-character-scenes",
          { script: task.script, languageModel: task.languageModel },
          "角色与场景识别",
          controller.signal,
        );
        await throwIfAutoAnalysisCancelled(pool, task.id, controller.signal);
        const entityData = await entityResponse.json().catch(() => null) as EntityResponse | null;
        if (!entityResponse.ok || !entityData) throw endpointError(entityData, "角色与场景识别失败");
        entities = {
          characters: Array.isArray(entityData.characters) ? entityData.characters : [],
          scenes: Array.isArray(entityData.scenes) ? entityData.scenes : [],
          props: Array.isArray(entityData.props) ? entityData.props : [],
        };
        await saveAutoAnalysisEntities(pool, task.id, workerToken, entities);
      }

      await throwIfAutoAnalysisCancelled(pool, task.id, controller.signal);
      const storyboardResponse = await callInternalEndpoint(
        "/api/ai/generate-storyboard",
        {
          script: task.script,
          sceneNames: entities.scenes.map((scene) => String(scene.name || "")).filter(Boolean),
          sceneCatalog: entities.scenes.map((scene) => ({ name: String(scene.name || ""), description: String(scene.description || "") })).filter((scene) => scene.name),
          characterNames: entities.characters.map((character) => String(character.name || "")).filter(Boolean),
          propNames: entities.props.map((prop) => String(prop.name || "")).filter(Boolean),
          maxDurationSec: 15,
          visualMode: task.visualMode,
          languageModel: task.languageModel,
        },
        "分镜生成",
        controller.signal,
      );
      await throwIfAutoAnalysisCancelled(pool, task.id, controller.signal);
      const storyboardData = await storyboardResponse.json().catch(() => null) as { shots?: Array<Record<string, unknown>> } | null;
      if (!storyboardResponse.ok || !storyboardData) throw endpointError(storyboardData, "分镜生成失败");
      await finishAutoAnalysisTask(pool, task.id, workerToken, { entities, shots: Array.isArray(storyboardData.shots) ? storyboardData.shots : [] });
      return NextResponse.json({ ok: true, status: "ready" });
    } catch (error) {
      if (controller.signal.aborted || isAutoAnalysisCancelledError(error)) {
        return NextResponse.json({ ok: true, status: "cancelled" });
      }
      await failAutoAnalysisTask(pool, task.id, workerToken, error);
      throw error;
    } finally {
      clearInterval(leaseHeartbeat);
      unregisterAutoAnalysisController(task.id, controller);
    }
  } catch (error) {
    console.error("Run Auto analysis task failed:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "识别任务失败" }, { status: 500 });
  }
}
