import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  normalizeLanguageModel,
  type LanguageModelKey,
} from "@/lib/language-model-types";
import { parseAutoScriptScenes } from "@/lib/auto-storyboard";

export type AutoAnalysisStatus = "queued" | "processing" | "ready" | "failed" | "cancelled";

export type AutoAnalysisEntities = {
  characters: Array<Record<string, unknown>>;
  scenes: Array<Record<string, unknown>>;
  props: Array<Record<string, unknown>>;
};

export type AutoAnalysisResult = {
  entities: AutoAnalysisEntities;
  shots: Array<Record<string, unknown>>;
};

export type AutoAnalysisTask = {
  id: string;
  workspaceKey: string;
  projectId: string;
  script: string;
  visualMode: "live-action" | "anime";
  languageModel: LanguageModelKey;
  status: AutoAnalysisStatus;
  entities?: AutoAnalysisEntities;
  result?: AutoAnalysisResult;
  error?: string;
  startedAt: number;
};

export type AutoAnalysisJobKind = "entities" | "episode" | "scene";
export type AutoAnalysisJobStatus = "queued" | "processing" | "ready" | "failed" | "cancelled";

export type AutoAnalysisJob = {
  id: string;
  taskId: string;
  kind: AutoAnalysisJobKind;
  episodeNo?: number;
  sceneNo?: string;
  sortKey: string;
  script: string;
  status: AutoAnalysisJobStatus;
  result?: { shots?: Array<Record<string, unknown>> };
  error?: string;
};

type TaskRow = {
  id: string;
  workspace_key: string;
  project_id: string;
  script: string;
  visual_mode: "live-action" | "anime";
  language_model: LanguageModelKey;
  status: AutoAnalysisStatus;
  entities_json: unknown;
  result_json: unknown;
  error_message: string | null;
  worker_token: string | null;
  created_at: Date | string;
};

type JobRow = {
  id: string;
  task_id: string;
  kind: AutoAnalysisJobKind;
  episode_no: number | null;
  scene_no: string | null;
  sort_key: string;
  script: string;
  status: AutoAnalysisJobStatus;
  result_json: unknown;
  error_message: string | null;
};

let schemaReady: Promise<void> | null = null;
const activeAnalysisControllers = new Map<string, AbortController>();

export class AutoAnalysisCancelledError extends Error {
  constructor() {
    super("识别任务已取消");
    this.name = "AutoAnalysisCancelledError";
  }
}

export function isAutoAnalysisCancelledError(error: unknown): boolean {
  return error instanceof AutoAnalysisCancelledError;
}

export function registerAutoAnalysisController(taskId: string, controller: AbortController): void {
  activeAnalysisControllers.set(taskId, controller);
}

export function unregisterAutoAnalysisController(taskId: string, controller: AbortController): void {
  if (activeAnalysisControllers.get(taskId) === controller) activeAnalysisControllers.delete(taskId);
}

export function abortAutoAnalysisTask(taskId: string): void {
  activeAnalysisControllers.get(taskId)?.abort();
}

function normalizeWorkspaceKey(value: unknown): string {
  const key = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{20,160}$/.test(key)) throw new Error("INVALID_WORKSPACE_KEY");
  return key;
}

function normalizeProjectId(value: unknown): string {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error("INVALID_AUTO_PROJECT_ID");
  return id;
}

function normalizeTaskId(value: unknown): string {
  const id = String(value || "").trim();
  if (!/^[A-Za-z0-9-]{20,80}$/.test(id)) throw new Error("INVALID_AUTO_ANALYSIS_TASK_ID");
  return id;
}

function parseObject(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string") return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

function parseEntities(value: unknown): AutoAnalysisEntities | undefined {
  const source = parseObject(value);
  if (!source) return undefined;
  return {
    characters: Array.isArray(source.characters) ? source.characters.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))) : [],
    scenes: Array.isArray(source.scenes) ? source.scenes.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))) : [],
    props: Array.isArray(source.props) ? source.props.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))) : [],
  };
}

function parseResult(value: unknown): AutoAnalysisResult | undefined {
  const source = parseObject(value);
  const entities = parseEntities(source?.entities);
  if (!source || !entities || !Array.isArray(source.shots)) return undefined;
  return {
    entities,
    shots: source.shots.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))),
  };
}

function toTask(row: TaskRow): AutoAnalysisTask {
  return {
    id: row.id,
    workspaceKey: row.workspace_key,
    projectId: row.project_id,
    script: row.script,
    visualMode: row.visual_mode === "anime" ? "anime" : "live-action",
    languageModel: normalizeLanguageModel(row.language_model),
    status: row.status,
    entities: parseEntities(row.entities_json),
    result: parseResult(row.result_json),
    error: row.error_message || undefined,
    startedAt: new Date(row.created_at).getTime(),
  };
}

function parseJobResult(value: unknown): AutoAnalysisJob["result"] {
  const source = parseObject(value);
  return source && Array.isArray(source.shots)
    ? { shots: source.shots.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item))) }
    : undefined;
}

function toJob(row: JobRow): AutoAnalysisJob {
  return {
    id: row.id,
    taskId: row.task_id,
    kind: row.kind,
    episodeNo: row.episode_no ?? undefined,
    sceneNo: row.scene_no ?? undefined,
    sortKey: row.sort_key,
    script: row.script,
    status: row.status,
    result: parseJobResult(row.result_json),
    error: row.error_message || undefined,
  };
}

export async function ensureAutoAnalysisSchema(pool: Pool): Promise<void> {
  if (!schemaReady) {
    schemaReady = pool.query(`
      create table if not exists auto_analysis_tasks (
        id text primary key,
        workspace_key text not null,
        project_id text not null,
        script text not null,
        visual_mode text not null default 'live-action',
        language_model text not null default 'deepseek-v4-flash',
        status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'failed', 'cancelled')),
        entities_json jsonb,
        result_json jsonb,
        error_message text,
        worker_token text,
        lease_expires_at timestamptz,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      alter table auto_analysis_tasks drop constraint if exists auto_analysis_tasks_status_check;
      alter table auto_analysis_tasks add constraint auto_analysis_tasks_status_check
        check (status in ('queued', 'processing', 'ready', 'failed', 'cancelled'));
      alter table auto_analysis_tasks add column if not exists language_model text not null default 'deepseek-v4-flash';
      create unique index if not exists auto_analysis_tasks_active_project_idx
        on auto_analysis_tasks(workspace_key, project_id)
        where status in ('queued', 'processing');
      create index if not exists auto_analysis_tasks_lookup_idx
        on auto_analysis_tasks(workspace_key, id);
      create table if not exists auto_analysis_jobs (
        id text primary key,
        task_id text not null references auto_analysis_tasks(id) on delete cascade,
        kind text not null check (kind in ('entities', 'episode', 'scene')),
        episode_no integer,
        scene_no text,
        sort_key text not null,
        script text not null,
        status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'failed', 'cancelled')),
        result_json jsonb,
        error_message text,
        worker_token text,
        lease_expires_at timestamptz,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      alter table auto_analysis_jobs drop constraint if exists auto_analysis_jobs_kind_check;
      alter table auto_analysis_jobs add constraint auto_analysis_jobs_kind_check
        check (kind in ('entities', 'episode', 'scene'));
      alter table auto_analysis_jobs add column if not exists scene_no text;
      create unique index if not exists auto_analysis_jobs_entity_idx
        on auto_analysis_jobs(task_id) where kind = 'entities';
      create unique index if not exists auto_analysis_jobs_episode_idx
        on auto_analysis_jobs(task_id, episode_no) where kind = 'episode';
      create unique index if not exists auto_analysis_jobs_scene_idx
        on auto_analysis_jobs(task_id, scene_no) where kind = 'scene';
      create index if not exists auto_analysis_jobs_claim_idx
        on auto_analysis_jobs(status, kind, sort_key);
    `).then(() => undefined).catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

export async function createAutoAnalysisTask(pool: Pool, input: {
  workspaceKey?: unknown;
  projectId?: unknown;
  script?: unknown;
  visualMode?: unknown;
  languageModel?: unknown;
}): Promise<AutoAnalysisTask> {
  await ensureAutoAnalysisSchema(pool);
  const workspaceKey = normalizeWorkspaceKey(input.workspaceKey);
  const projectId = normalizeProjectId(input.projectId);
  const script = String(input.script || "").trim();
  if (!script) throw new Error("AUTO_ANALYSIS_SCRIPT_EMPTY");
  if (script.length > 5_000_000) throw new Error("AUTO_ANALYSIS_SCRIPT_TOO_LARGE");
  const visualMode = input.visualMode === "anime" ? "anime" : "live-action";
  const languageModel = normalizeLanguageModel(input.languageModel);

  const active = await pool.query<TaskRow>(
    `select id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at
     from auto_analysis_tasks
     where workspace_key = $1 and project_id = $2 and status in ('queued', 'processing')
     limit 1`,
    [workspaceKey, projectId],
  );
  if (active.rows[0]) {
    const task = toTask(active.rows[0]);
    await ensureAutoAnalysisJobs(pool, task);
    return task;
  }

  try {
    const created = await pool.query<TaskRow>(
      `insert into auto_analysis_tasks (id, workspace_key, project_id, script, visual_mode, language_model)
       values ($1, $2, $3, $4, $5, $6)
       returning id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at`,
      [randomUUID(), workspaceKey, projectId, script, visualMode, languageModel],
    );
    const task = toTask(created.rows[0]);
    await ensureAutoAnalysisJobs(pool, task);
    return task;
  } catch (error) {
    // 并发点击时由唯一索引保证只保留一个进行中的任务。
    if ((error as { code?: string }).code !== "23505") throw error;
    const existing = await pool.query<TaskRow>(
      `select id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at
       from auto_analysis_tasks
       where workspace_key = $1 and project_id = $2 and status in ('queued', 'processing')
       limit 1`,
      [workspaceKey, projectId],
    );
    if (!existing.rows[0]) throw error;
    const task = toTask(existing.rows[0]);
    await ensureAutoAnalysisJobs(pool, task);
    return task;
  }
}

export async function getAutoAnalysisTask(pool: Pool, workspaceKeyInput: unknown, taskIdInput: unknown): Promise<AutoAnalysisTask | null> {
  await ensureAutoAnalysisSchema(pool);
  const workspaceKey = normalizeWorkspaceKey(workspaceKeyInput);
  const taskId = normalizeTaskId(taskIdInput);
  const result = await pool.query<TaskRow>(
    `select id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at
     from auto_analysis_tasks where workspace_key = $1 and id = $2`,
    [workspaceKey, taskId],
  );
  return result.rows[0] ? toTask(result.rows[0]) : null;
}

export async function isAutoAnalysisTaskCancelled(pool: Pool, taskIdInput: unknown): Promise<boolean> {
  const taskId = normalizeTaskId(taskIdInput);
  const result = await pool.query<{ status: AutoAnalysisStatus }>(
    `select status from auto_analysis_tasks where id = $1`,
    [taskId],
  );
  return result.rows[0]?.status === "cancelled";
}

export async function cancelAutoAnalysisTask(
  pool: Pool,
  workspaceKeyInput: unknown,
  taskIdInput: unknown,
): Promise<AutoAnalysisTask | null> {
  await ensureAutoAnalysisSchema(pool);
  const workspaceKey = normalizeWorkspaceKey(workspaceKeyInput);
  const taskId = normalizeTaskId(taskIdInput);
  const result = await pool.query<TaskRow>(
    `update auto_analysis_tasks
     set status = 'cancelled', error_message = null, worker_token = null, lease_expires_at = null, updated_at = now()
     where workspace_key = $1 and id = $2 and status in ('queued', 'processing')
     returning id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at`,
    [workspaceKey, taskId],
  );
  if (result.rows[0]) {
    await pool.query(
      `update auto_analysis_jobs set status = 'cancelled', worker_token = null, lease_expires_at = null, updated_at = now()
       where task_id = $1 and status in ('queued', 'processing')`,
      [taskId],
    );
    abortAutoAnalysisTask(taskId);
    return toTask(result.rows[0]);
  }
  return getAutoAnalysisTask(pool, workspaceKey, taskId);
}

export async function claimAutoAnalysisTask(pool: Pool, workspaceKeyInput: unknown, taskIdInput: unknown): Promise<{ task: AutoAnalysisTask; workerToken: string } | null> {
  await ensureAutoAnalysisSchema(pool);
  const workspaceKey = normalizeWorkspaceKey(workspaceKeyInput);
  const taskId = normalizeTaskId(taskIdInput);
  const workerToken = randomUUID();
  // 租约避免服务器重启后留下的“处理中”任务永久无法恢复。
  const result = await pool.query<TaskRow>(
    `update auto_analysis_tasks
     set status = 'processing', worker_token = $3, lease_expires_at = now() + interval '20 minutes', updated_at = now()
     where workspace_key = $1 and id = $2
       and (status = 'queued' or (status = 'processing' and lease_expires_at < now()))
     returning id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at`,
    [workspaceKey, taskId, workerToken],
  );
  return result.rows[0] ? { task: toTask(result.rows[0]), workerToken } : null;
}

export async function saveAutoAnalysisEntities(pool: Pool, taskIdInput: unknown, workerToken: string, entities: AutoAnalysisEntities): Promise<void> {
  const taskId = normalizeTaskId(taskIdInput);
  await pool.query(
    `update auto_analysis_tasks set entities_json = $2::jsonb, updated_at = now()
     where id = $1 and status = 'processing' and worker_token = $3`,
    [taskId, JSON.stringify(entities), workerToken],
  );
}

export async function renewAutoAnalysisLease(pool: Pool, taskIdInput: unknown, workerToken: string): Promise<void> {
  const taskId = normalizeTaskId(taskIdInput);
  await pool.query(
    `update auto_analysis_tasks
     set lease_expires_at = now() + interval '20 minutes', updated_at = now()
     where id = $1 and status = 'processing' and worker_token = $2`,
    [taskId, workerToken],
  );
}

export async function finishAutoAnalysisTask(pool: Pool, taskIdInput: unknown, workerToken: string, result: AutoAnalysisResult): Promise<void> {
  const taskId = normalizeTaskId(taskIdInput);
  await pool.query(
    `update auto_analysis_tasks
     set status = 'ready', result_json = $2::jsonb, error_message = null, worker_token = null, lease_expires_at = null, updated_at = now()
     where id = $1 and status = 'processing' and worker_token = $3`,
    [taskId, JSON.stringify(result), workerToken],
  );
}

export async function failAutoAnalysisTask(pool: Pool, taskIdInput: unknown, workerToken: string, error: unknown): Promise<void> {
  const taskId = normalizeTaskId(taskIdInput);
  const message = error instanceof Error ? error.message.slice(0, 2000) : "识别任务失败";
  await pool.query(
    `update auto_analysis_tasks
     set status = 'failed', error_message = $2, worker_token = null, lease_expires_at = null, updated_at = now()
     where id = $1 and status = 'processing' and worker_token = $3`,
    [taskId, message, workerToken],
  );
}

export async function getAutoAnalysisTaskById(pool: Pool, taskIdInput: unknown): Promise<AutoAnalysisTask | null> {
  await ensureAutoAnalysisSchema(pool);
  const taskId = normalizeTaskId(taskIdInput);
  const result = await pool.query<TaskRow>(
    `select id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at
     from auto_analysis_tasks where id = $1`,
    [taskId],
  );
  return result.rows[0] ? toTask(result.rows[0]) : null;
}

export async function ensureAutoAnalysisJobs(pool: Pool, task: AutoAnalysisTask): Promise<void> {
  await ensureAutoAnalysisSchema(pool);
  const existing = await pool.query<{ kind: AutoAnalysisJobKind }>(
    `select kind from auto_analysis_jobs where task_id = $1 limit 1`,
    [task.id],
  );
  // 已存在的旧 episode 任务保持原流程，新任务才创建按场次任务。
  if (existing.rows.some((row) => row.kind === "episode")) return;
  const scenes = parseAutoScriptScenes(task.script);
  const rows: Array<{ kind: AutoAnalysisJobKind; episodeNo: number | null; sceneNo: string | null; sortKey: string; script: string }> = [
    { kind: "entities", episodeNo: null, sceneNo: null, sortKey: "0000:entities", script: task.script },
    ...scenes.map((scene) => ({
      kind: "scene" as const,
      episodeNo: scene.episodeNo,
      sceneNo: scene.sceneNo,
      sortKey: `${scene.sortKey}:scene`,
      script: task.script,
    })),
  ];
  // 无法解析场次时保留一个兼容任务，避免任务永远没有可执行 job。
  if (scenes.length === 0) rows.push({ kind: "episode", episodeNo: 1, sceneNo: null, sortKey: "0001:episode", script: task.script });
  await Promise.all(rows.map((row) => pool.query(
    `insert into auto_analysis_jobs (id, task_id, kind, episode_no, scene_no, sort_key, script)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict do nothing`,
    [randomUUID(), task.id, row.kind, row.episodeNo, row.sceneNo, row.sortKey, row.script],
  )));
}

export async function listAutoAnalysisJobs(pool: Pool, taskIdInput: unknown): Promise<AutoAnalysisJob[]> {
  await ensureAutoAnalysisSchema(pool);
  const taskId = normalizeTaskId(taskIdInput);
  const result = await pool.query<JobRow>(
    `select id, task_id, kind, episode_no, scene_no, sort_key, script, status, result_json, error_message
     from auto_analysis_jobs where task_id = $1 order by sort_key`,
    [taskId],
  );
  return result.rows.map(toJob);
}

export async function getAutoAnalysisJob(pool: Pool, jobIdInput: unknown): Promise<AutoAnalysisJob | null> {
  await ensureAutoAnalysisSchema(pool);
  const jobId = normalizeTaskId(jobIdInput);
  const result = await pool.query<JobRow>(
    `select id, task_id, kind, episode_no, scene_no, sort_key, script, status, result_json, error_message
     from auto_analysis_jobs where id = $1`,
    [jobId],
  );
  return result.rows[0] ? toJob(result.rows[0]) : null;
}

export async function claimNextAutoAnalysisJob(pool: Pool): Promise<{ job: AutoAnalysisJob; workerToken: string } | null> {
  await ensureAutoAnalysisSchema(pool);
  const workerToken = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("begin");
    // 使用事务锁把并发计数和领取合并，确保全局最多 10 个场次分析同时执行。
    await client.query("select pg_advisory_xact_lock(8612345)");
    const activeScene = await client.query<{ count: string }>(
      `select count(*)::text as count from auto_analysis_jobs where kind = 'scene' and status = 'processing'`,
    );
    const sceneLimitReached = Number(activeScene.rows[0]?.count || 0) >= 10;
    const result = await client.query<JobRow>(
      `with candidate as (
         select jobs.id
         from auto_analysis_jobs jobs
         join auto_analysis_tasks tasks on tasks.id = jobs.task_id
         where tasks.status in ('queued', 'processing')
           and (jobs.status = 'queued' or (jobs.status = 'processing' and jobs.lease_expires_at < now()))
           and (jobs.kind = 'entities' or tasks.entities_json is not null)
           and not ($2 and jobs.kind = 'scene')
         order by case jobs.kind when 'entities' then 0 else 1 end, jobs.sort_key
         for update of jobs skip locked
         limit 1
       )
       update auto_analysis_jobs jobs
       set status = 'processing', worker_token = $1, lease_expires_at = now() + interval '20 minutes', updated_at = now()
       from candidate
       where jobs.id = candidate.id
       returning jobs.id, jobs.task_id, jobs.kind, jobs.episode_no, jobs.scene_no, jobs.sort_key, jobs.script, jobs.status, jobs.result_json, jobs.error_message`,
      [workerToken, sceneLimitReached],
    );
    if (!result.rows[0]) {
      await client.query("commit");
      return null;
    }
    await client.query(`update auto_analysis_tasks set status = 'processing', updated_at = now() where id = $1 and status = 'queued'`, [result.rows[0].task_id]);
    await client.query("commit");
    return { job: toJob(result.rows[0]), workerToken };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function saveAutoAnalysisJobEntities(pool: Pool, jobIdInput: unknown, workerToken: string, entities: AutoAnalysisEntities): Promise<void> {
  const jobId = normalizeTaskId(jobIdInput);
  await pool.query(
    `update auto_analysis_tasks tasks set entities_json = $3::jsonb, updated_at = now()
     from auto_analysis_jobs jobs
     where jobs.id = $1 and jobs.task_id = tasks.id and jobs.kind = 'entities'
       and jobs.status = 'processing' and jobs.worker_token = $2 and tasks.status = 'processing'`,
    [jobId, workerToken, JSON.stringify(entities)],
  );
  await pool.query(
    `update auto_analysis_jobs set status = 'ready', result_json = $3::jsonb, worker_token = null, lease_expires_at = null, updated_at = now()
     where id = $1 and status = 'processing' and worker_token = $2`,
    [jobId, workerToken, JSON.stringify({})],
  );
}

export async function finishAutoAnalysisSceneJob(pool: Pool, jobIdInput: unknown, workerToken: string, result: { shots: Array<Record<string, unknown>> }): Promise<void> {
  const jobId = normalizeTaskId(jobIdInput);
  const client = await pool.connect();
  try {
    await client.query("begin");
    const updated = await client.query<JobRow>(
      `update auto_analysis_jobs set status = 'ready', result_json = $3::jsonb, worker_token = null, lease_expires_at = null, updated_at = now()
       where id = $1 and kind in ('episode', 'scene') and status = 'processing' and worker_token = $2
       returning id, task_id, kind, episode_no, scene_no, sort_key, script, status, result_json, error_message`,
      [jobId, workerToken, JSON.stringify(result)],
    );
    if (!updated.rows[0]) throw new Error("AUTO_ANALYSIS_JOB_CLAIM_LOST");
    const taskId = updated.rows[0].task_id;
    const jobs = await client.query<JobRow>(
       `select id, task_id, kind, episode_no, scene_no, sort_key, script, status, result_json, error_message
       from auto_analysis_jobs where task_id = $1 and kind = $2 order by sort_key`,
      [taskId, updated.rows[0].kind],
    );
    if (jobs.rows.length && jobs.rows.every((job) => job.status === 'ready')) {
      const taskResult = await client.query<TaskRow>(
        `select id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at
         from auto_analysis_tasks where id = $1 for update`,
        [taskId],
      );
      const task = taskResult.rows[0] ? toTask(taskResult.rows[0]) : null;
      if (!task?.entities) throw new Error("AUTO_ANALYSIS_ENTITIES_MISSING");
      const shots = jobs.rows.flatMap((job) => parseJobResult(job.result_json)?.shots || []);
      await client.query(
        `update auto_analysis_tasks set status = 'ready', result_json = $2::jsonb, error_message = null, worker_token = null, lease_expires_at = null, updated_at = now()
         where id = $1 and status = 'processing'`,
        [taskId, JSON.stringify({ entities: task.entities, shots })],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// 保留旧名称给历史接口调用，内部统一支持 scene 和 episode 两种任务。
export const finishAutoAnalysisEpisodeJob = finishAutoAnalysisSceneJob;

export async function failAutoAnalysisJob(pool: Pool, jobIdInput: unknown, workerToken: string, error: unknown): Promise<void> {
  const jobId = normalizeTaskId(jobIdInput);
  const message = error instanceof Error ? error.message.slice(0, 2000) : "识别任务失败";
  const result = await pool.query<{ task_id: string }>(
    `update auto_analysis_jobs set status = 'failed', error_message = $3, worker_token = null, lease_expires_at = null, updated_at = now()
     where id = $1 and status = 'processing' and worker_token = $2 returning task_id`,
    [jobId, workerToken, message],
  );
  if (result.rows[0]) await pool.query(
    `update auto_analysis_tasks set status = 'failed', error_message = $2, worker_token = null, lease_expires_at = null, updated_at = now()
     where id = $1 and status = 'processing'`,
    [result.rows[0].task_id, message],
  );
}
