import { Pool } from "pg";
import type { MemberProfile } from "@/lib/types";
import { hashPassword, verifyPassword } from "./password";

type MemberRow = {
  id: string;
  username: string;
  password_hash: string;
  is_admin: boolean;
  status: "active" | "disabled";
  points_balance: number;
  total_recharged_cents: number;
  total_bonus_points: number;
  last_login_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }

  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
  }

  return pool;
}

async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = getPool().query(`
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
    `).then(() => undefined);
  }

  return schemaReady;
}

function toIso(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toProfile(row: MemberRow): MemberProfile {
  return {
    id: row.id,
    username: row.username,
    isAdmin: row.is_admin,
    status: row.status,
    pointsBalance: row.points_balance,
    totalRechargedCents: row.total_recharged_cents,
    totalBonusPoints: row.total_bonus_points,
    lastLoginAt: toIso(row.last_login_at),
    createdAt: toIso(row.created_at) || new Date().toISOString(),
    updatedAt: toIso(row.updated_at) || new Date().toISOString(),
  };
}

export function isRemoteDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export async function createMember(username: string, password: string): Promise<MemberProfile> {
  await ensureSchema();

  const normalized = username.trim();
  const result = await getPool().query<MemberRow>(
    `insert into members (id, username, password_hash, is_admin)
     values ($1, $2, $3, (select count(*) = 0 from members))
     returning *`,
    [crypto.randomUUID(), normalized, hashPassword(password)],
  );

  return toProfile(result.rows[0]);
}

export async function authenticateMember(username: string, password: string): Promise<MemberProfile | null> {
  await ensureSchema();

  const result = await getPool().query<MemberRow>("select * from members where username = $1", [username.trim()]);
  const row = result.rows[0];
  if (!row || row.status === "disabled" || !verifyPassword(password, row.password_hash)) return null;

  const updated = await getPool().query<MemberRow>(
    "update members set last_login_at = now(), updated_at = now() where id = $1 returning *",
    [row.id],
  );
  return toProfile(updated.rows[0]);
}

export async function getMemberById(id: string): Promise<MemberProfile | null> {
  await ensureSchema();

  const result = await getPool().query<MemberRow>("select * from members where id = $1", [id]);
  return result.rows[0] ? toProfile(result.rows[0]) : null;
}

export async function listMembers(): Promise<MemberProfile[]> {
  await ensureSchema();

  const result = await getPool().query<MemberRow>("select * from members order by created_at desc");
  return result.rows.map(toProfile);
}

export async function updateMember(
  id: string,
  values: Partial<Pick<MemberProfile, "isAdmin" | "status" | "pointsBalance" | "totalBonusPoints">>,
): Promise<MemberProfile> {
  await ensureSchema();

  const result = await getPool().query<MemberRow>(
    `update members
     set is_admin = coalesce($2, is_admin),
         status = coalesce($3, status),
         points_balance = coalesce($4, points_balance),
         total_bonus_points = coalesce($5, total_bonus_points),
         updated_at = now()
     where id = $1
     returning *`,
    [id, values.isAdmin, values.status, values.pointsBalance, values.totalBonusPoints],
  );

  if (!result.rows[0]) throw new Error("Member not found");
  return toProfile(result.rows[0]);
}
