import { batchActive } from "@/lib/auto-studio/storyboard";
import type { VideoBatch } from "@/lib/auto-studio/types";
import type { Pool } from "pg";
import {
  normalizeLanguageModel,
  type LanguageModelKey,
} from "@/lib/language-model-types";

export type AutoProjectInput = {
  videoBatch?: VideoBatch;
  id: string;
  title: string;
  sourceScript: string;
  script: string;
  characters: unknown[];
  scenes: unknown[];
  props: unknown[];
  shots: unknown[];
  analysisTask?: {
    id: string;
    script: string;
    startedAt: number;
    visualMode: "live-action" | "anime";
    languageModel: LanguageModelKey;
  };
  model: "h3" | "autodl-h3" | "seedance-mini" | "seedance-pro";
  languageModel: LanguageModelKey;
  ratio: string;
  autoDownload: boolean;
  inheritPreviousShot: boolean;
  audioProcessingEnabled: boolean;
  audioLanguage: string;
  visualMode: "live-action" | "anime";
  autoDLQuality: "480p" | "768p" | "1080p";
  h3Quality?: "standard" | "high";
  h3WorkflowProfile?: "standard" | "director";
  scriptFontSize?: 12 | 14 | 16 | 18 | 20;
  updatedAt?: string;
};

export type AutoProjectRecord = AutoProjectInput & {
  updatedAt: string;
};

type AutoProjectRow = {
  id: string;
  title: string;
  source_script: string;
  script: string;
  characters_json: unknown;
  scenes_json: unknown;
  props_json: unknown;
  shots_json: unknown;
  analysis_task_json: unknown;
  model: AutoProjectInput["model"];
  language_model: LanguageModelKey;
  ratio: string;
  auto_download: boolean;
  inherit_previous_shot: boolean;
  audio_processing_enabled: boolean;
  audio_language: string;
  visual_mode: "live-action" | "anime";
  auto_dl_quality: "480p" | "768p" | "1080p";
  h3_quality: "standard" | "high";
  h3_workflow_profile: "standard" | "director";
  script_font_size: number;
  updated_at: Date | string;
  video_batch?: VideoBatch;
};

let schemaReady: Promise<void> | null = null;

export async function ensureAutoProjectSchema(pool: Pool): Promise<void> {
  if (!schemaReady) {
    schemaReady = pool.query(`
      create table if not exists auto_projects (
        id text primary key,
        workspace_key text not null,
        title text not null default '',
        source_script text not null default '',
        script text not null default '',
        characters_json jsonb not null default '[]'::jsonb,
        scenes_json jsonb not null default '[]'::jsonb,
        props_json jsonb not null default '[]'::jsonb,
        shots_json jsonb not null default '[]'::jsonb,
        model text not null default 'h3',
        language_model text not null default 'deepseek-v4-flash',
        ratio text not null default '9:16',
        auto_download boolean not null default true,
        inherit_previous_shot boolean not null default false,
        audio_processing_enabled boolean not null default false,
        visual_mode text not null default 'live-action',
        -- 保存 AutoDL 视频清晰度，旧项目通过默认值兼容。
        auto_dl_quality text not null default '768p',
        analysis_task_json jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      alter table auto_projects add column if not exists audio_processing_enabled boolean not null default false;
      alter table auto_projects add column if not exists source_script text not null default '';
      alter table auto_projects add column if not exists audio_language text not null default 'zh-CN';
      alter table auto_projects add column if not exists visual_mode text not null default 'live-action';
      alter table auto_projects add column if not exists auto_dl_quality text not null default '768p';
      alter table auto_projects add column if not exists props_json jsonb not null default '[]'::jsonb;
      alter table auto_projects add column if not exists analysis_task_json jsonb;
      alter table auto_projects add column if not exists language_model text not null default 'deepseek-v4-flash';
      alter table auto_projects add column if not exists h3_quality text not null default 'high';
      alter table auto_projects add column if not exists h3_workflow_profile text not null default 'standard';
      alter table auto_projects add column if not exists script_font_size integer not null default 14;
      alter table auto_projects add column if not exists video_batch jsonb;
      alter table auto_projects add column if not exists video_cancel boolean not null default false;
      create table if not exists auto_video_worker (id integer primary key, last_seen timestamptz not null);
      create index if not exists auto_projects_workspace_idx on auto_projects(workspace_key, updated_at desc);
    `).then(() => undefined).catch((error) => {
      // 初始化失败时允许下一次请求重新连接数据库并创建表。
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function parseJsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseAnalysisTask(value: unknown): AutoProjectInput["analysisTask"] {
  const source = typeof value === "string"
    ? (() => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          return undefined;
        }
      })()
    : value;
  if (!source || typeof source !== "object") return undefined;
  const task = source as Partial<NonNullable<AutoProjectInput["analysisTask"]>>;
  return typeof task.id === "string" && /^[A-Za-z0-9-]{20,80}$/.test(task.id) &&
    typeof task.script === "string" && task.script.trim() &&
    typeof task.startedAt === "number" && Number.isFinite(task.startedAt)
    ? {
        id: task.id,
        script: task.script,
        startedAt: task.startedAt,
        visualMode: task.visualMode === "anime" ? "anime" : "live-action",
        languageModel: normalizeLanguageModel(task.languageModel),
      }
    : undefined;
}

export function toProject(row: AutoProjectRow): AutoProjectRecord {
  return {
    id: row.id,
    videoBatch: row.video_batch || undefined,
    title: row.title,
    sourceScript: row.source_script || row.script,
    script: row.script,
    characters: parseJsonArray(row.characters_json),
    scenes: parseJsonArray(row.scenes_json),
    props: parseJsonArray(row.props_json),
    shots: parseJsonArray(row.shots_json),
    analysisTask: parseAnalysisTask(row.analysis_task_json),
    model: row.model === "autodl-h3" || row.model === "seedance-mini" || row.model === "seedance-pro" ? row.model : "h3",
    languageModel: normalizeLanguageModel(row.language_model),
    ratio: row.ratio || "9:16",
    autoDownload: row.auto_download,
    inheritPreviousShot: row.inherit_previous_shot,
    audioProcessingEnabled: row.audio_processing_enabled === true,
    audioLanguage: typeof row.audio_language === "string" && row.audio_language.trim() ? row.audio_language : "zh-CN",
    visualMode: row.visual_mode === "anime" ? "anime" : "live-action",
    autoDLQuality: row.auto_dl_quality === "480p" || row.auto_dl_quality === "1080p" ? row.auto_dl_quality : "768p",
    h3Quality: row.h3_quality === "standard" ? "standard" : "high",
    h3WorkflowProfile: row.h3_workflow_profile === "director" ? "director" : "standard",
    scriptFontSize: [12, 14, 16, 18, 20].includes(Number(row.script_font_size)) ? Number(row.script_font_size) as AutoProjectRecord["scriptFontSize"] : 14,
    updatedAt: iso(row.updated_at),
  };
}

function normalizeKey(value: unknown): string {
  const key = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{20,160}$/.test(key)) throw new Error("INVALID_WORKSPACE_KEY");
  return key;
}

export function normalizeAutoProject(value: unknown): AutoProjectInput {
  if (!value || typeof value !== "object") throw new Error("INVALID_AUTO_PROJECT");
  const source = value as Record<string, unknown>;
  const id = String(source.id || "").trim();
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error("INVALID_AUTO_PROJECT_ID");

  const characters = Array.isArray(source.characters) ? source.characters.slice(0, 500) : [];
  const scenes = Array.isArray(source.scenes) ? source.scenes.slice(0, 500) : [];
  const props = Array.isArray(source.props) ? source.props.slice(0, 500) : [];
  const shots = Array.isArray(source.shots) ? source.shots.slice(0, 3000) : [];
  const sourceScript = String(source.sourceScript || source.script || "").slice(0, 5_000_000);
  const script = String(source.script || "").slice(0, 5_000_000);
  const analysisTask = parseAnalysisTask(source.analysisTask);
  const mediaJsonSize = JSON.stringify({ characters, scenes, props, shots }).length;
  if (mediaJsonSize > 30_000_000) throw new Error("AUTO_PROJECT_TOO_LARGE");

  return {
    id,
    title: String(source.title || "未命名剧本").slice(0, 200),
    sourceScript,
    script,
    characters,
    scenes,
    props,
    shots,
    analysisTask,
    model: source.model === "autodl-h3" || source.model === "seedance-mini" || source.model === "seedance-pro" ? source.model : "h3",
    languageModel: normalizeLanguageModel(source.languageModel),
    ratio: String(source.ratio || "9:16").slice(0, 20),
    autoDownload: source.autoDownload !== false,
    inheritPreviousShot: source.inheritPreviousShot === true,
    audioProcessingEnabled: source.audioProcessingEnabled === true,
    audioLanguage: typeof source.audioLanguage === "string" && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(source.audioLanguage.trim()) ? source.audioLanguage.trim() : "zh-CN",
    visualMode: source.visualMode === "anime" ? "anime" : "live-action",
    autoDLQuality: source.autoDLQuality === "480p" || source.autoDLQuality === "1080p" ? source.autoDLQuality : "768p",
    h3Quality: source.h3Quality === "standard" ? "standard" : "high",
    h3WorkflowProfile: source.h3WorkflowProfile === "director" ? "director" : "standard",
    scriptFontSize: [12, 14, 16, 18, 20].includes(Number(source.scriptFontSize)) ? Number(source.scriptFontSize) as AutoProjectInput["scriptFontSize"] : 14,
    updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : undefined,
  };
}

export async function listAutoProjects(pool: Pool, workspaceKey: string): Promise<AutoProjectRecord[]> {
  await ensureAutoProjectSchema(pool);
  const key = normalizeKey(workspaceKey);
  const result = await pool.query<AutoProjectRow>(
    "select id, title, source_script, script, characters_json, scenes_json, props_json, shots_json, analysis_task_json, model, language_model, ratio, auto_download, inherit_previous_shot, audio_processing_enabled, audio_language, visual_mode, auto_dl_quality, h3_quality, h3_workflow_profile, script_font_size, video_batch, updated_at from auto_projects where workspace_key = $1 order by updated_at desc",
    [key],
  );
  return result.rows.map(toProject);
}

export async function saveAutoProject(pool: Pool, workspaceKey: string, input: unknown): Promise<AutoProjectRecord> {
  await ensureAutoProjectSchema(pool);
  const key = normalizeKey(workspaceKey);
  const project = normalizeAutoProject(input);
  const client = await pool.connect();
  try {
    await client.query("begin");
    const existing = await client.query<{ workspace_key: string; video_batch?: VideoBatch }>("select workspace_key, video_batch from auto_projects where id = $1 for update", [project.id]);
    if (existing.rows[0] && existing.rows[0].workspace_key !== key) throw new Error("AUTO_PROJECT_ACCESS_DENIED");
    const batch = existing.rows[0]?.video_batch;
    // 运行中的批次必须优先保护，避免旧浏览器草稿覆盖 worker 正在推进的镜头。
    // 已完成或已取消的批次仍保留在项目里用于恢复结果，允许没有批次字段的旧客户端继续保存项目。
    if (batch && batchActive(batch)) {
      throw new Error("AUTO_BATCH_CONFLICT");
    }
    await client.query(
      `
        insert into auto_projects (
          id, workspace_key, title, source_script, script, characters_json, scenes_json, props_json, shots_json,
          analysis_task_json, model, language_model, ratio, auto_download, inherit_previous_shot, audio_processing_enabled, audio_language, visual_mode, auto_dl_quality, h3_quality, h3_workflow_profile, script_font_size, updated_at
        ) values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now())
        on conflict (id) do update set
          title = excluded.title,
          source_script = excluded.source_script,
          script = excluded.script,
          characters_json = excluded.characters_json,
          scenes_json = excluded.scenes_json,
          props_json = excluded.props_json,
          shots_json = excluded.shots_json,
          analysis_task_json = excluded.analysis_task_json,
          model = excluded.model,
          language_model = excluded.language_model,
          ratio = excluded.ratio,
          auto_download = excluded.auto_download,
          inherit_previous_shot = excluded.inherit_previous_shot,
          audio_processing_enabled = excluded.audio_processing_enabled,
          audio_language = excluded.audio_language,
          visual_mode = excluded.visual_mode,
          auto_dl_quality = excluded.auto_dl_quality,
          h3_quality = excluded.h3_quality,
          h3_workflow_profile = excluded.h3_workflow_profile,
          script_font_size = excluded.script_font_size,
          updated_at = now()
      `,
      [
        project.id,
        key,
        project.title,
        project.sourceScript,
        project.script,
        JSON.stringify(project.characters),
        JSON.stringify(project.scenes),
        JSON.stringify(project.props),
        JSON.stringify(project.shots),
        project.analysisTask ? JSON.stringify(project.analysisTask) : null,
        project.model,
        project.languageModel,
        project.ratio,
        project.autoDownload,
        project.inheritPreviousShot,
        project.audioProcessingEnabled,
        project.audioLanguage,
        project.visualMode,
        project.autoDLQuality,
        project.h3Quality || "high",
        project.h3WorkflowProfile || "standard",
        project.scriptFontSize || 14,
      ],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }

  const result = await pool.query<AutoProjectRow>(
    "select id, title, source_script, script, characters_json, scenes_json, props_json, shots_json, analysis_task_json, model, language_model, ratio, auto_download, inherit_previous_shot, audio_processing_enabled, audio_language, visual_mode, auto_dl_quality, h3_quality, h3_workflow_profile, script_font_size, video_batch, updated_at from auto_projects where id = $1 and workspace_key = $2",
    [project.id, key],
  );
  if (!result.rows[0]) throw new Error("AUTO_PROJECT_NOT_FOUND");
  return toProject(result.rows[0]);
}

export async function deleteAutoProject(pool: Pool, workspaceKey: string, projectId: string): Promise<void> {
  await ensureAutoProjectSchema(pool);
  const key = normalizeKey(workspaceKey);
  const deleted = await pool.query("delete from auto_projects where id = $1 and workspace_key = $2 and coalesce(video_batch->>'state', 'completed') in ('completed', 'cancelled')", [projectId, key]);
  if (!deleted.rowCount) throw new Error("AUTO_BATCH_CONFLICT");
}
