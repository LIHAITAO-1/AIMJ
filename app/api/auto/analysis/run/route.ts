import { NextRequest, NextResponse } from "next/server";
import {
  claimAutoAnalysisTask,
  failAutoAnalysisTask,
  finishAutoAnalysisTask,
  getAutoAnalysisTask,
  saveAutoAnalysisEntities,
  type AutoAnalysisEntities,
} from "@/lib/server/auto-analysis";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

type EntityResponse = AutoAnalysisEntities;

function endpointError(payload: unknown, fallback: string): Error {
  const source = payload && typeof payload === "object" ? payload as { error?: unknown } : {};
  return new Error(typeof source.error === "string" ? source.error : fallback);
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
    try {
      // 已保存角色场景后可从分镜阶段继续，避免租约恢复时重复调用 DeepSeek。
      let entities = task.entities;
      if (!entities) {
        const entityResponse = await fetch(new URL("/api/ai/extract-character-scenes", request.url), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ script: task.script }),
        });
        const entityData = await entityResponse.json().catch(() => null) as EntityResponse | null;
        if (!entityResponse.ok || !entityData) throw endpointError(entityData, "角色与场景识别失败");
        entities = {
          characters: Array.isArray(entityData.characters) ? entityData.characters : [],
          scenes: Array.isArray(entityData.scenes) ? entityData.scenes : [],
          props: Array.isArray(entityData.props) ? entityData.props : [],
        };
        await saveAutoAnalysisEntities(pool, task.id, workerToken, entities);
      }

      const storyboardResponse = await fetch(new URL("/api/ai/generate-storyboard", request.url), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          script: task.script,
          sceneNames: entities.scenes.map((scene) => String(scene.name || "")).filter(Boolean),
          sceneCatalog: entities.scenes.map((scene) => ({ name: String(scene.name || ""), description: String(scene.description || "") })).filter((scene) => scene.name),
          characterNames: entities.characters.map((character) => String(character.name || "")).filter(Boolean),
          propNames: entities.props.map((prop) => String(prop.name || "")).filter(Boolean),
          maxDurationSec: 15,
          visualMode: task.visualMode,
        }),
      });
      const storyboardData = await storyboardResponse.json().catch(() => null) as { shots?: Array<Record<string, unknown>> } | null;
      if (!storyboardResponse.ok || !storyboardData) throw endpointError(storyboardData, "分镜生成失败");
      await finishAutoAnalysisTask(pool, task.id, workerToken, { entities, shots: Array.isArray(storyboardData.shots) ? storyboardData.shots : [] });
      return NextResponse.json({ ok: true, status: "ready" });
    } catch (error) {
      await failAutoAnalysisTask(pool, task.id, workerToken, error);
      throw error;
    }
  } catch (error) {
    console.error("Run Auto analysis task failed:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "识别任务失败" }, { status: 500 });
  }
}
