import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  normalizeLanguageModel,
  type LanguageModelKey,
} from "@/lib/language-model-types";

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
  if (active.rows[0]) return toTask(active.rows[0]);

  try {
    const created = await pool.query<TaskRow>(
      `insert into auto_analysis_tasks (id, workspace_key, project_id, script, visual_mode, language_model)
       values ($1, $2, $3, $4, $5, $6)
       returning id, workspace_key, project_id, script, visual_mode, language_model, status, entities_json, result_json, error_message, worker_token, created_at`,
      [randomUUID(), workspaceKey, projectId, script, visualMode, languageModel],
    );
    return toTask(created.rows[0]);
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
    return toTask(existing.rows[0]);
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
