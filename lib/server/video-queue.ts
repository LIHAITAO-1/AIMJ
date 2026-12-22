import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { ensureAutoProjectSchema, toProject } from "./auto-projects";
import { captureTail, downloadMedia, studioOrigin, withMediaDir } from "./production-media";
import { assetIssue, batchActive, preflight, storyboardRequest } from "@/lib/auto-studio/storyboard";
import { normalizeProject } from "@/lib/auto-studio/normalization";
import {
  previousSceneShot,
  replaceVideo,
  videoFailurePatch,
  videoResultEndpoint,
  videoSubmitEndpoint,
  VIDEO_POLL_WINDOW,
} from "@/lib/auto-studio/tasks/video";
import type { StudioProject, VideoBatch } from "@/lib/auto-studio/types";

export async function queueProject(
  pool: Pool,
  workspace: string,
  projectId: string,
  action: "start" | "status" | "cancel",
  all = false,
) {
  await ensureAutoProjectSchema(pool);
  if (!workspace || !projectId) throw new Error("缺少项目或工作区");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const row = (
      await client.query("select * from auto_projects where id=$1 and workspace_key=$2 for update", [
        projectId,
        workspace,
      ])
    ).rows[0];
    if (!row) throw new Error("未找到已保存的项目");
    const project = normalizeProject(toProject(row), 0)!;
    let batch = project.videoBatch;
    if (action === "start" && !batchActive(batch)) {
      const live = await client.query(
        "select 1 from auto_video_worker where last_seen > now() - interval '5 minutes'",
      );
      if (!live.rows.length) throw new Error("后台视频 worker 未就绪，请启动后重试或使用前台生成");
      const report = preflight(project, all);
      if (
        !report.valid.length ||
        report.blocked.size ||
        project.shots.some((s) => s.status === "processing" || s.status === "queued")
      )
        throw new Error("请先处理预检问题或等待正在运行的任务");
      batch = { id: randomUUID(), state: "queued", ids: report.valid.map((s) => s.id), index: 0, failed: [] };
      await client.query(
        "update auto_projects set video_batch=$2::jsonb, video_cancel=false, updated_at=now() where id=$1",
        [projectId, JSON.stringify(batch)],
      );
    } else if (action === "cancel" && batchActive(batch)) {
      await client.query("update auto_projects set video_cancel=true where id=$1", [projectId]);
      row.video_cancel = true;
    }
    if (!batch) throw new Error("暂无后台批次");
    await client.query("commit");
    return {
      batch: { ...batch, cancel: row.video_cancel === true && action !== "start" },
      shots: batchActive(batch) ? undefined : project.shots,
    };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function post(path: string, body: unknown) {
  const response = await fetch(new URL(path, studioOrigin()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  const data = await response.json();
  if (!response.ok || data.ok === false) throw new Error(data.error || `视频服务响应异常 ${response.status}`);
  return data;
}
async function imageForWorker(url: string, autoDL: boolean) {
  if (url.startsWith("/"))
    url = await withMediaDir(async (dir) => {
      const path = join(dir, "image");
      await downloadMedia(url, path, 20000000);
      const buffer = await readFile(path);
      return `data:image/${buffer[0] === 137 ? "png" : buffer[0] === 82 ? "webp" : "jpeg"};base64,${buffer.toString("base64")}`;
    });
  if (autoDL && url.startsWith("data:image/"))
    return (await post("/api/storage/upload", { dataUrl: url, filename: `shot-${randomUUID()}.jpg` }))
      .url as string;
  if (!/^https:\/\//.test(url) && !url.startsWith("data:image/"))
    throw new Error("后台参考图需为 HTTPS 或已上传的图片");
  return url;
}

// 每次 tick 只推进一个阶段。提交阶段崩溃后不能确定外部订单状态，不自动重复扣费。
export async function advanceBatch(
  project: StudioProject,
  batch: VideoBatch,
  persistSubmission: () => Promise<void>,
  request = post,
  tail = captureTail,
) {
  const shot = project.shots.find((s) => s.id === batch.ids[batch.index]);
  if (!shot) throw new Error("后台批次镜头缺失");
  const finish = (error?: string) => {
    if (error) {
      batch.failed.push(shot.id);
      Object.assign(shot, videoFailurePatch(shot, error));
    }
    batch.index++;
    batch.state = batch.index === batch.ids.length ? "completed" : "queued";
    delete batch.taskId;
    delete batch.since;
    batch.message = error;
  };
  if (batch.cancel && !batch.taskId) {
    batch.state = "cancelled";
    return;
  }
  if (batch.state === "submitting") {
    finish("服务在提交时中断，请先到供应商确认是否已接单");
    return;
  }
  if (batch.taskId) {
    const requestId = batch.taskId;
    try {
      const reply = await request(videoResultEndpoint(project.model), { taskId: requestId });
      if (reply.status === "failed") finish(reply.error || "生成失败");
      else if (reply.status === "ready" && reply.videoUrl) {
        Object.assign(shot, replaceVideo(shot, reply.videoUrl, project.model, `${batch.id}-${batch.index}`));
        finish();
      } else batch.message = "等待模型返回视频";
    } catch {
      batch.message = "查询中断，稍后只重试查询";
    }
    if (batch.taskId && Date.now() - (batch.since || 0) > VIDEO_POLL_WINDOW) {
      finish("后台等待超时");
      Object.assign(shot, {
        status: "processing",
        taskId: requestId,
        provider: project.model,
        error: "请在分镜表继续查询",
      });
    }
    return;
  }
  try {
    const issue = assetIssue(shot, project);
    if (issue) throw new Error(issue);
    const prior = shot.continuity && previousSceneShot(project.shots, shot);
    let frame = "";
    if (prior) {
      if (batch.failed.includes(prior.id) || prior.status !== "ready" || !prior.videoUrl)
        throw new Error(`第 ${prior.number} 镜未完成，已跳过衔接镜头`);
      frame = (prior.lastFrameSourceUrl === prior.videoUrl && prior.lastFrameUrl) || (await tail(prior.videoUrl));
    }
    const body = await storyboardRequest(shot, project, frame, {
      resolve: (url) => imageForWorker(url, project.model === "autodl-h3"),
      optimize: async (input) => (await request("/api/ai/optimize-h3-video-prompt", input)).prompt,
    });
    batch.state = "submitting";
    await persistSubmission();
    const data = await request(videoSubmitEndpoint(project.model), body);
    if (!data.taskId) throw new Error("未收到任务编号，请核对服务端记录");
    batch.taskId = data.taskId;
    batch.since = Date.now();
    batch.state = "processing";
    batch.message = "已提交，正在生成";
  } catch (error) {
    finish(error instanceof Error ? error.message.slice(0, 400) : "提交失败");
  }
}

export async function workerStep(pool: Pool) {
  await ensureAutoProjectSchema(pool);
  const client = await pool.connect();
  let locked = false;
  try {
    // 会话锁只保护 worker，查询进度不必等待耗时的模型调用。
    locked = (await client.query("select pg_try_advisory_lock(127881, 17) as locked")).rows[0].locked;
    if (!locked) return false;
    await client.query(
      "insert into auto_video_worker(id,last_seen) values(1,now()) on conflict(id) do update set last_seen=now()",
    );
    const row = (
      await client.query(`select * from auto_projects where video_batch->>'state' in ('processing','submitting','queued')
      order by case when video_batch->>'state'='queued' then 1 else 0 end, updated_at limit 1`)
    ).rows[0];
    if (!row) return false;
    const batch: VideoBatch = { ...row.video_batch, cancel: row.video_cancel };
    const project = normalizeProject(toProject(row), 0)!;
    await advanceBatch(project, batch, async () => {
      const result = await client.query(
        "update auto_projects set video_batch=$2::jsonb where id=$1 and not video_cancel and video_batch->>'id'=$3",
        [row.id, JSON.stringify(batch), batch.id],
      );
      if (!result.rowCount) throw new Error("批次已停止");
    });
    const changed = batch.index !== row.video_batch.index;
    await client.query(
      `update auto_projects set video_batch=$2::jsonb, shots_json=coalesce($3::jsonb, shots_json), updated_at=now()
      where id=$1 and video_batch->>'id'=$4`,
      [row.id, JSON.stringify(batch), changed ? JSON.stringify(project.shots) : null, batch.id],
    );
    return true;
  } finally {
    try {
      if (locked) await client.query("select pg_advisory_unlock(127881, 17)");
    } finally {
      client.release();
    }
  }
}
