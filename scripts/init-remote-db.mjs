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
`);

await pool.end();
console.log("Remote database schema is ready.");
