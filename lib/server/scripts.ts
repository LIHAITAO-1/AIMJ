import type { Pool } from "pg";
import { randomUUID } from "node:crypto";

export type ScriptSourceFile = {
  id: string;
  name: string;
  path: string;
  extension: string;
  size: number;
  text: string;
  status: "ready" | "error";
};

export type ScriptEpisode = { id: string; title: string; content: string };

export type ScriptProject = {
  id: string;
  title: string;
  updatedAt: string;
  files: ScriptSourceFile[];
  episodes: ScriptEpisode[];
};

type ProjectRow = { id: string; title: string; updated_at: Date | string; };
type FileRow = { id: string; name: string; path: string; extension: string; size_bytes: number; text: string; status: "ready" | "error"; };
type EpisodeRow = { id: string; title: string; content: string; };
export const PUBLIC_SCRIPT_PROJECT_ID = "public-script-library";

let schemaReady: Promise<void> | null = null;

export async function ensureScriptSchema(pool: Pool): Promise<void> {
  if (!schemaReady) {
    schemaReady = pool.query(`
      create table if not exists script_projects (
        id text primary key,
        member_id text references members(id) on delete cascade,
        title text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      alter table script_projects alter column member_id drop not null;
      update script_projects set member_id = null where member_id is not null;
      create index if not exists script_projects_member_idx on script_projects(member_id, updated_at desc);

      create table if not exists script_files (
        id text primary key,
        project_id text not null references script_projects(id) on delete cascade,
        name text not null,
        path text not null,
        extension text not null,
        size_bytes integer not null default 0,
        text text not null default '',
        status text not null default 'ready' check (status in ('ready', 'error')),
        created_at timestamptz not null default now()
      );
      create index if not exists script_files_project_idx on script_files(project_id, created_at asc);

      create table if not exists script_episodes (
        id text primary key,
        project_id text not null references script_projects(id) on delete cascade,
        title text not null,
        content text not null default '',
        episode_order integer not null default 0,
        created_at timestamptz not null default now()
      );
      create index if not exists script_episodes_project_idx on script_episodes(project_id, episode_order asc, created_at asc);
    `).then(() => undefined);
  }
  return schemaReady;
}

function toIso(value: Date | string) { return value instanceof Date ? value.toISOString() : new Date(value).toISOString(); }

export async function listScriptProjects(pool: Pool, memberId: string | null): Promise<ScriptProject[]> {
  await ensureScriptSchema(pool);
  const projects = memberId === null
    ? await pool.query<ProjectRow>("select id, title, updated_at from script_projects where member_id is null order by updated_at desc")
    : await pool.query<ProjectRow>("select id, title, updated_at from script_projects where member_id = $1 order by updated_at desc", [memberId]);
  const result: ScriptProject[] = [];
  const rows = memberId === null ? projects.rows.slice(0, 1) : projects.rows;
  for (const project of rows) {
    result.push(await getScriptProject(pool, memberId, project.id, false));
  }
  return result;
}

export async function getScriptProject(pool: Pool, memberId: string | null, projectId: string, ensure = true): Promise<ScriptProject> {
  if (ensure) await ensureScriptSchema(pool);
  const projectResult = memberId === null
    ? await pool.query<ProjectRow>("select id, title, updated_at from script_projects where id = $1 and member_id is null", [projectId])
    : await pool.query<ProjectRow>("select id, title, updated_at from script_projects where id = $1 and member_id = $2", [projectId, memberId]);
  const project = projectResult.rows[0];
  if (!project) throw new Error("SCRIPT_PROJECT_NOT_FOUND");
  const [files, episodes] = await Promise.all([
    pool.query<FileRow>("select id, name, path, extension, size_bytes, text, status from script_files where project_id = $1 order by created_at asc", [project.id]),
    pool.query<EpisodeRow>("select id, title, content from script_episodes where project_id = $1 order by episode_order asc, created_at asc", [project.id]),
  ]);
  return {
    id: project.id,
    title: project.title,
    updatedAt: toIso(project.updated_at),
    files: files.rows.map((item) => ({ id: item.id, name: item.name, path: item.path, extension: item.extension, size: item.size_bytes, text: item.text, status: item.status })),
    episodes: episodes.rows.map((item) => ({ id: item.id, title: item.title, content: item.content })),
  };
}

export async function saveScriptProject(pool: Pool, memberId: string | null, input: { id?: string; title: string; files: ScriptSourceFile[]; episodes: ScriptEpisode[] }): Promise<ScriptProject> {
  await ensureScriptSchema(pool);
  const title = input.title.trim().slice(0, 200) || "未命名剧本";
  const projectId = memberId === null ? PUBLIC_SCRIPT_PROJECT_ID : input.id?.trim() || randomUUID();
  const files = input.files.slice(0, 500).map((file) => ({ ...file, text: String(file.text || "").slice(0, 2_000_000), name: String(file.name || "未命名文件").slice(0, 500), path: String(file.path || file.name || "").slice(0, 1000), extension: String(file.extension || "file").slice(0, 20), size: Math.max(0, Math.min(Number(file.size) || 0, 2_000_000_000)) }));
  const episodes = input.episodes.slice(0, 500).map((episode) => ({ title: String(episode.title || "未命名一集").slice(0, 200), content: String(episode.content || "").slice(0, 2_000_000) }));
  const client = await pool.connect();
  try {
    await client.query("begin");
    const existing = memberId === null
      ? await client.query("select id from script_projects where id = $1 and member_id is null for update", [projectId])
      : await client.query("select id from script_projects where id = $1 and member_id = $2 for update", [projectId, memberId]);
    if (existing.rows[0]) {
      if (memberId === null) {
        await client.query("update script_projects set title = $2, updated_at = now() where id = $1 and member_id is null", [projectId, title]);
      } else {
        await client.query("update script_projects set title = $3, updated_at = now() where id = $1 and member_id = $2", [projectId, memberId, title]);
      }
      await client.query("delete from script_files where project_id = $1", [projectId]);
      await client.query("delete from script_episodes where project_id = $1", [projectId]);
    } else {
      await client.query("insert into script_projects (id, member_id, title) values ($1, $2, $3)", [projectId, memberId, title]);
    }
    for (const file of files) {
      await client.query("insert into script_files (id, project_id, name, path, extension, size_bytes, text, status) values ($1, $2, $3, $4, $5, $6, $7, $8)", [file.id || randomUUID(), projectId, file.name, file.path, file.extension, file.size, file.text, file.status]);
    }
    for (let index = 0; index < episodes.length; index += 1) {
      const episode = episodes[index];
      await client.query("insert into script_episodes (id, project_id, title, content, episode_order) values ($1, $2, $3, $4, $5)", [randomUUID(), projectId, episode.title, episode.content, index]);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  return getScriptProject(pool, memberId, projectId, false);
}

export async function deleteScriptProject(pool: Pool, memberId: string | null, projectId: string): Promise<void> {
  await ensureScriptSchema(pool);
  const result = memberId === null
    ? await pool.query("delete from script_projects where id = $1 and member_id is null", [projectId])
    : await pool.query("delete from script_projects where id = $1 and member_id = $2", [projectId, memberId]);
  if (!result.rowCount) throw new Error("SCRIPT_PROJECT_NOT_FOUND");
}
