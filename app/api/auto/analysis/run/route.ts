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

function internalAppOrigin(request: NextRequest): string {
  const requestUrl = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0].trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const configuredBaseUrl = process.env.APP_BASE_URL?.trim();
  const isLocalHost = (host: string) => host === "localhost" || host.startsWith("localhost:") || host.startsWith("127.") || host.startsWith("[::1]");

  if (forwardedHost && !isLocalHost(forwardedHost)) {
    return `${forwardedProto || "https"}://${forwardedHost}`;
  }
  if (isLocalHost(requestUrl.host)) {
    if (configuredBaseUrl) {
      try {
        const configuredUrl = new URL(configuredBaseUrl);
        if (!isLocalHost(configuredUrl.host)) return configuredUrl.origin;
      } catch {
        // 配置地址格式错误时继续使用本机 HTTP 回调，并在请求失败时返回统一诊断信息。
      }
    }
    // 反向代理可能把原始 HTTPS 传递成 localhost:3000，但 Next.js 本地端口通常只监听 HTTP。
    return `http://${requestUrl.host}`;
  }
  return requestUrl.origin;
}

async function fetchInternalEndpoint(
  request: NextRequest,
  pathname: string,
  body: Record<string, unknown>,
  stage: string,
): Promise<Response> {
  const endpoint = new URL(pathname, internalAppOrigin(request));
  try {
    return await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    // 后台调用站内接口失败时补充目标地址和网络原因，避免任务只保存 fetch failed。
    throw new Error(`${stage}后台接口无法访问（${endpoint.origin}）；${internalFetchError(error)}。请检查线上域名解析、HTTPS、反向代理和服务端进程状态。`);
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
    try {
      // 已保存角色场景后可从分镜阶段继续，避免租约恢复时重复调用 DeepSeek。
      let entities = task.entities;
      if (!entities) {
        const entityResponse = await fetchInternalEndpoint(
          request,
          "/api/ai/extract-character-scenes",
          { script: task.script },
          "角色与场景识别",
        );
        const entityData = await entityResponse.json().catch(() => null) as EntityResponse | null;
        if (!entityResponse.ok || !entityData) throw endpointError(entityData, "角色与场景识别失败");
        entities = {
          characters: Array.isArray(entityData.characters) ? entityData.characters : [],
          scenes: Array.isArray(entityData.scenes) ? entityData.scenes : [],
          props: Array.isArray(entityData.props) ? entityData.props : [],
        };
        await saveAutoAnalysisEntities(pool, task.id, workerToken, entities);
      }

      const storyboardResponse = await fetchInternalEndpoint(
        request,
        "/api/ai/generate-storyboard",
        {
          script: task.script,
          sceneNames: entities.scenes.map((scene) => String(scene.name || "")).filter(Boolean),
          sceneCatalog: entities.scenes.map((scene) => ({ name: String(scene.name || ""), description: String(scene.description || "") })).filter((scene) => scene.name),
          characterNames: entities.characters.map((character) => String(character.name || "")).filter(Boolean),
          propNames: entities.props.map((prop) => String(prop.name || "")).filter(Boolean),
          maxDurationSec: 15,
          visualMode: task.visualMode,
        },
        "分镜生成",
      );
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
