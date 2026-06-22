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
    if (key && process.env[key] === undefined) process.env[key] = value;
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

  create index if not exists members_status_idx on members(status);
  create index if not exists members_created_at_idx on members(created_at desc);
`);

await pool.end();
console.log("Remote member database is ready.");
