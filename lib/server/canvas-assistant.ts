import type { Pool } from "pg";
import { randomUUID } from "crypto";

export type CanvasAssistantMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  scopeKey?: string;
  createdAt: string;
};

type Row = { id: string; role: CanvasAssistantMessage["role"]; content: string; scope_key: string | null; created_at: Date | string };

function toMessage(row: Row): CanvasAssistantMessage {
  return { id: row.id, role: row.role, content: row.content, scopeKey: row.scope_key || undefined, createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString() };
}
export async function ensureCanvasAssistantSchema(pool: Pool) {
  await pool.query(`
    create table if not exists canvas_assistant_messages (
      id text primary key,
      member_id text not null,
      drama_id text not null,
      chapter_id text not null,
      scope_key text,
      role text not null check (role in ('user','assistant','system')),
      content text not null default '',
      created_at timestamptz not null default now()
    );
    create index if not exists canvas_assistant_messages_idx on canvas_assistant_messages(member_id, drama_id, chapter_id, created_at);
  `);
}

export async function listCanvasAssistantMessages(pool: Pool, memberId: string, dramaId: string, chapterId: string) {
  await ensureCanvasAssistantSchema(pool);
  const result = await pool.query<Row>("select id, role, content, scope_key, created_at from canvas_assistant_messages where member_id=$1 and drama_id=$2 and chapter_id=$3 order by created_at desc limit 100", [memberId, dramaId, chapterId]);
  return result.rows.reverse().map(toMessage);
}

export async function saveCanvasAssistantMessage(pool: Pool, memberId: string, dramaId: string, chapterId: string, input: Omit<CanvasAssistantMessage, "id" | "createdAt">) {
  await ensureCanvasAssistantSchema(pool);
  const result = await pool.query<Row>("insert into canvas_assistant_messages(id,member_id,drama_id,chapter_id,scope_key,role,content) values($1,$2,$3,$4,$5,$6,$7) returning id,role,content,scope_key,created_at", [randomUUID(), memberId, dramaId, chapterId, input.scopeKey || null, input.role, input.content.slice(0, 100000)]);
  return toMessage(result.rows[0]);
}
