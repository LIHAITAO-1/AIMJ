import pg from "pg";
import { existsSync, readFileSync } from "node:fs";

const { Pool } = pg;

for (const file of [".env", ".env.local"]) {
  if (!existsSync(file)) continue;

  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key) process.env[key] = value;
  }
}

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
});

await pool.query(`
  create table if not exists members (
    id text primary key,
    username text not null unique,
    email text unique,
    password_hash text not null,
    is_admin boolean not null default false,
    status text not null default 'active' check (status in ('active', 'disabled')),
    points_balance integer not null default 0,
    total_recharged_cents integer not null default 0,
    total_bonus_points integer not null default 0,
    last_login_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  alter table members add column if not exists email text;
  alter table members add column if not exists points_balance integer not null default 0;
  alter table members add column if not exists total_recharged_cents integer not null default 0;
  alter table members add column if not exists total_bonus_points integer not null default 0;
  alter table members add column if not exists last_login_at timestamptz;

  create unique index if not exists members_email_unique_idx on members ((lower(email))) where email is not null;
  create index if not exists members_status_idx on members(status);
  create index if not exists members_created_at_idx on members(created_at desc);

  create table if not exists password_resets (
    id text primary key,
    member_id text not null references members(id) on delete cascade,
    email text not null,
    token text not null unique,
    expires_at timestamptz not null,
    consumed_at timestamptz,
    created_at timestamptz not null default now()
  );

  create index if not exists password_resets_member_idx on password_resets(member_id);
  create index if not exists password_resets_token_idx on password_resets(token);

  create table if not exists recharge_orders (
    id text primary key,
    member_id text not null references members(id) on delete cascade,
    member_email text,
    tier_id text not null,
    provider text not null check (provider in ('alipay', 'wechat')),
    amount_cents integer not null,
    base_points integer not null,
    bonus_points integer not null,
    total_points integer not null,
    status text not null default 'pending' check (status in ('pending', 'submitted', 'paid', 'cancelled')),
    qr_image_url text,
    receipt_note text,
    submitted_at timestamptz,
    paid_at timestamptz,
    confirmed_by_admin_id text,
    confirmed_by_admin_email text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  create index if not exists recharge_orders_member_idx on recharge_orders(member_id, created_at desc);
  create index if not exists recharge_orders_status_idx on recharge_orders(status, created_at desc);

  create table if not exists point_transactions (
    id text primary key,
    member_id text not null references members(id) on delete cascade,
    type text not null check (type in ('recharge', 'spend', 'adjustment', 'refund')),
    points integer not null,
    balance_after integer not null,
    title text not null,
    note text,
    payment_order_id text references recharge_orders(id) on delete set null,
    created_at timestamptz not null default now()
  );

  create index if not exists point_transactions_member_idx on point_transactions(member_id, created_at desc);

  create table if not exists dramas (
    id text primary key,
    user_id text not null references members(id) on delete cascade,
    title text not null,
    cover_url text,
    current_chapter_id text,
    aspect_ratio text,
    genre text,
    art_style_category text,
    art_style_preset_id text,
    art_style_prompt text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists dramas_user_idx on dramas(user_id, updated_at desc);

  create table if not exists chapters (
    id text primary key,
    drama_id text not null references dramas(id) on delete cascade,
    title text not null,
    source_text text not null default '',
    script text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists chapters_drama_idx on chapters(drama_id, created_at asc);

  create table if not exists characters (
    id text primary key,
    drama_id text not null references dramas(id) on delete cascade,
    name text not null,
    description text not null default '',
    style_id text not null default '',
    voice_id text,
    age_group text,
    gender text,
    persona_summary text,
    backstory text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists characters_drama_idx on characters(drama_id, created_at asc);

  create table if not exists character_images (
    id text primary key,
    character_id text not null references characters(id) on delete cascade,
    type text not null,
    url text not null,
    prompt text,
    created_at timestamptz not null default now()
  );
  create index if not exists character_images_character_idx on character_images(character_id, created_at asc);

  create table if not exists scenes (
    id text primary key,
    drama_id text not null references dramas(id) on delete cascade,
    chapter_id text not null references chapters(id) on delete cascade,
    name text not null,
    description text not null default '',
    image_url text,
    prompt text,
    tags_json text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists scenes_drama_idx on scenes(drama_id, created_at asc);
  create index if not exists scenes_chapter_idx on scenes(chapter_id, created_at asc);

  create table if not exists voices (
    id text primary key,
    drama_id text not null references dramas(id) on delete cascade,
    character_id text not null references characters(id) on delete cascade,
    name text not null,
    audio_sample_url text,
    provider_id text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists voices_drama_idx on voices(drama_id, created_at asc);

  create table if not exists shots (
    id text primary key,
    chapter_id text not null references chapters(id) on delete cascade,
    order_index integer not null default 0,
    scene_id text not null default '',
    character_ids_json text not null default '[]',
    script_line text not null default '',
    narration text,
    duration_ms integer not null default 0,
    camera_note text,
    audio_url text,
    video_fragment_url text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists shots_chapter_idx on shots(chapter_id, order_index asc, created_at asc);

  create table if not exists works (
    id text primary key,
    drama_id text not null references dramas(id) on delete cascade,
    chapter_id text not null references chapters(id) on delete cascade,
    title text not null,
    video_url text not null,
    duration_sec integer not null default 0,
    clip_count integer not null default 0,
    status text not null default 'done',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists works_drama_idx on works(drama_id, created_at asc);
  create index if not exists works_chapter_idx on works(chapter_id, created_at asc);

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
`);

await pool.query(
  `update members
   set username = $2,
       is_admin = true,
       updated_at = now()
   where lower(coalesce(email, '')) = $1`,
  [String(process.env.ADMIN_EMAIL || "2262448419@qq.com").trim().toLowerCase(), "2262448419@qq.com"],
);

await pool.end();
console.log("Remote database schema is ready.");
