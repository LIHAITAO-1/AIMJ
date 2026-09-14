import type { Pool } from "pg";
import { randomUUID } from "crypto";
import { isAssistantCommandName, type AssistantAttachment, type AssistantCommand, type AssistantMessage, type AssistantResponse } from "@/lib/auto-assistant";
import { ensureAutoProjectSchema } from "@/lib/server/auto-projects";

type Row = { id: string; role: AssistantMessage["role"]; content: string; thinking_summary: string | null; attachments_json: unknown; commands_json: unknown; created_at: Date | string };

function key(value: unknown) {
  const result = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{20,160}$/.test(result)) throw new Error("INVALID_WORKSPACE_KEY");
  return result;
}

async function assertProjectAccess(pool: Pool, workspaceKey: string, projectId: string) {
  // 对话接口和项目接口使用相同的工作区隔离规则，防止通过项目编号越权读取历史。
  const result = await pool.query("select 1 from auto_projects where id=$1 and workspace_key=$2", [projectId, key(workspaceKey)]);
  if (!result.rowCount) throw new Error("AUTO_PROJECT_ACCESS_DENIED");
}

function parse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return undefined; }
}

function toMessage(row: Row): AssistantMessage {
  const attachments = parse(row.attachments_json);
  const commands = parse(row.commands_json);
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    thinkingSummary: row.thinking_summary || undefined,
    attachments: Array.isArray(attachments) ? attachments as AssistantAttachment[] : [],
    commands: Array.isArray(commands) ? commands as AssistantCommand[] : undefined,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
  };
}

export async function ensureAutoAssistantSchema(pool: Pool) {
  // 首次访问时创建对话表，部署不需要额外执行数据库迁移脚本。
  await ensureAutoProjectSchema(pool);
  await pool.query(`
    create table if not exists auto_assistant_messages (
      id text primary key, workspace_key text not null, project_id text not null,
      role text not null check (role in ('user','assistant','system')),
      content text not null default '', thinking_summary text, attachments_json jsonb not null default '[]'::jsonb,
      commands_json jsonb, created_at timestamptz not null default now()
    );
    create index if not exists auto_assistant_messages_idx on auto_assistant_messages(workspace_key, project_id, created_at);
  `);
  // 已部署项目通过幂等迁移补充摘要字段，历史消息保持可读。
  await pool.query("alter table auto_assistant_messages add column if not exists thinking_summary text");
}

export async function listAssistantMessages(pool: Pool, workspaceKey: string, projectId: string) {
  await ensureAutoAssistantSchema(pool);
  const workspace = key(workspaceKey);
  await assertProjectAccess(pool, workspace, projectId);
  const result = await pool.query<Row>(
    "select id, role, content, thinking_summary, attachments_json, commands_json, created_at from auto_assistant_messages where workspace_key=$1 and project_id=$2 order by created_at asc limit 500",
    [workspace, projectId],
  );
  return result.rows.map(toMessage);
}

export async function saveAssistantMessage(pool: Pool, workspaceKey: string, projectId: string, input: Omit<AssistantMessage, "id" | "createdAt">) {
  await ensureAutoAssistantSchema(pool);
  const workspace = key(workspaceKey);
  await assertProjectAccess(pool, workspace, projectId);
  const id = randomUUID();
  await pool.query(
    "insert into auto_assistant_messages(id,workspace_key,project_id,role,content,thinking_summary,attachments_json,commands_json) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)",
    [id, workspace, projectId, input.role, input.content.slice(0, 100000), input.thinkingSummary?.slice(0, 20000) || null, JSON.stringify(input.attachments || []), input.commands ? JSON.stringify(input.commands) : null],
  );
  const rows = await pool.query<Row>("select id, role, content, thinking_summary, attachments_json, commands_json, created_at from auto_assistant_messages where id=$1", [id]);
  return toMessage(rows.rows[0]);
}

export async function deleteAssistantMessages(pool: Pool, workspaceKey: string, projectId: string) {
  await ensureAutoAssistantSchema(pool);
  const workspace = key(workspaceKey);
  await pool.query("delete from auto_assistant_messages where workspace_key=$1 and project_id=$2", [workspace, projectId]);
}

export function normalizeAssistantResponse(value: unknown): AssistantResponse {
  // 对模型返回值做二次裁剪和类型校验，未知命令直接丢弃。
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const commands = Array.isArray(source.commands) ? source.commands.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const command = item as Record<string, unknown>;
    if (!isAssistantCommandName(command.name)) return [];
    const risk = command.risk === "confirm" ? "confirm" : "none";
    return [{ id: String(command.id || randomUUID()), name: command.name, risk, args: command.args && typeof command.args === "object" ? command.args as Record<string, unknown> : {}, summary: String(command.summary || command.name) } satisfies AssistantCommand];
  }) : [];
  return { answer: String(source.answer || "").slice(0, 100000), commands };
}
