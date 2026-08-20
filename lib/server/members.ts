import { Pool } from "pg";
import { randomBytes, randomUUID } from "crypto";
import type { MemberProfile, PaymentOrder, PaymentOrderStatus, PointTransaction } from "@/lib/types";
import { hashPassword, verifyPassword } from "./password";
import { ensureCreativeSchema } from "./creative";

type MemberRow = {
  id: string;
  username: string;
  email: string | null;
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

type PasswordResetRow = {
  id: string;
  member_id: string;
  email: string;
  token: string;
  expires_at: Date | string;
  consumed_at: Date | string | null;
  created_at: Date | string;
};

type PaymentOrderRow = {
  id: string;
  member_id: string;
  member_email: string | null;
  tier_id: string;
  provider: "alipay" | "wechat";
  amount_cents: number;
  base_points: number;
  bonus_points: number;
  total_points: number;
  status: PaymentOrderStatus;
  qr_image_url: string | null;
  receipt_note: string | null;
  submitted_at: Date | string | null;
  paid_at: Date | string | null;
  confirmed_by_admin_id: string | null;
  confirmed_by_admin_email: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type PointTransactionRow = {
  id: string;
  member_id: string;
  type: PointTransaction["type"];
  points: number;
  balance_after: number;
  title: string;
  note: string | null;
  payment_order_id: string | null;
  created_at: Date | string;
};

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

export class InsufficientPointsError extends Error {
  required: number;
  balance: number;

  constructor(required: number, balance: number) {
    super(`积分不足：当前余额 ${balance}，本次需要 ${required} 积分`);
    this.name = "InsufficientPointsError";
    this.required = required;
    this.balance = balance;
  }
}

export function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }

  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
      // 数据库暂时不可用时尽快返回，让前端继续使用本地缓存。
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
  }

  return pool;
}

function toIso(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeUsername(value: string): string {
  return value.trim();
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function getAdminEmail(): string {
  return normalizeEmail(process.env.ADMIN_EMAIL || "2262448419@qq.com");
}

function getAdminUsername(): string {
  return getAdminEmail();
}

export function isRemoteDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = getPool().query(`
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
        status text not null check (status in ('pending', 'submitted', 'paid', 'cancelled')) default 'pending',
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
    `).then(async () => {
      await ensureCreativeSchema(getPool());
      await normalizeAdminMemberRecord();
    });
  }

  return schemaReady;
}

async function normalizeAdminMemberRecord(): Promise<void> {
  const adminEmail = getAdminEmail();
  const adminUsername = getAdminUsername();
  await getPool().query(
    `update members
     set username = $2,
         email = $1,
         is_admin = true,
         updated_at = now()
     where lower(coalesce(email, '')) = $1
        or lower(username) = $1`,
    [adminEmail, adminUsername],
  );
}

function toProfile(row: MemberRow): MemberProfile {
  const email =
    row.email && row.email.trim()
      ? normalizeEmail(row.email)
      : row.username.toLowerCase() === getAdminEmail()
        ? getAdminEmail()
        : undefined;
  const isAdmin = email === getAdminEmail() || row.username.toLowerCase() === getAdminUsername() || row.is_admin;
  return {
    id: row.id,
    username: isAdmin ? getAdminUsername() : row.username,
    email,
    isAdmin,
    status: row.status,
    pointsBalance: row.points_balance,
    totalRechargedCents: row.total_recharged_cents,
    totalBonusPoints: row.total_bonus_points,
    lastLoginAt: toIso(row.last_login_at),
    createdAt: toIso(row.created_at) || new Date().toISOString(),
    updatedAt: toIso(row.updated_at) || new Date().toISOString(),
  };
}

function toOrder(row: PaymentOrderRow): PaymentOrder {
  return {
    id: row.id,
    userId: row.member_id,
    userEmail: row.member_email || undefined,
    tierId: row.tier_id,
    provider: row.provider,
    amountCents: row.amount_cents,
    basePoints: row.base_points,
    bonusPoints: row.bonus_points,
    totalPoints: row.total_points,
    status: row.status,
    qrImageUrl: row.qr_image_url || undefined,
    receiptNote: row.receipt_note || undefined,
    submittedAt: toIso(row.submitted_at),
    paidAt: toIso(row.paid_at),
    confirmedByAdminId: row.confirmed_by_admin_id || undefined,
    confirmedByAdminEmail: row.confirmed_by_admin_email || undefined,
    createdAt: toIso(row.created_at) || new Date().toISOString(),
    updatedAt: toIso(row.updated_at) || new Date().toISOString(),
  };
}

function toTransaction(row: PointTransactionRow): PointTransaction {
  return {
    id: row.id,
    userId: row.member_id,
    type: row.type,
    points: row.points,
    balanceAfter: row.balance_after,
    title: row.title,
    note: row.note || undefined,
    paymentOrderId: row.payment_order_id || undefined,
    createdAt: toIso(row.created_at) || new Date().toISOString(),
  };
}

export async function createMember(username: string, email: string, password: string): Promise<MemberProfile> {
  await ensureSchema();

  const normalizedEmail = normalizeEmail(email);
  const normalizedUsername = normalizedEmail === getAdminEmail() ? getAdminUsername() : normalizeUsername(username);
  const result = await getPool().query<MemberRow>(
    `insert into members (id, username, email, password_hash, is_admin)
     values ($1, $2, $3, $4, $5)
     returning *`,
    [randomUUID(), normalizedUsername, normalizedEmail, hashPassword(password), normalizedEmail === getAdminEmail()],
  );

  return toProfile(result.rows[0]);
}

export async function authenticateMember(login: string, password: string): Promise<MemberProfile | null> {
  await ensureSchema();

  const normalizedLogin = login.trim();
  const normalizedEmail = normalizeEmail(login);
  const result = await getPool().query<MemberRow>(
    `select * from members
     where lower(username) = lower($1) or lower(email) = $2
     limit 1`,
    [normalizedLogin, normalizedEmail],
  );
  const row = result.rows[0];
  if (!row || row.status === "disabled" || !verifyPassword(password, row.password_hash)) return null;

  const updated = await getPool().query<MemberRow>(
    `update members
     set last_login_at = now(),
         updated_at = now(),
         is_admin = case when lower(coalesce(email, '')) = $2 or lower(username) = $2 then true else is_admin end,
         email = case when lower(coalesce(email, '')) = $2 or lower(username) = $2 then $2 else email end,
         username = case when lower(coalesce(email, '')) = $2 or lower(username) = $2 then $3 else username end
     where id = $1
     returning *`,
    [row.id, getAdminEmail(), getAdminUsername()],
  );
  return toProfile(updated.rows[0]);
}

export async function getMemberById(id: string): Promise<MemberProfile | null> {
  await ensureSchema();
  const result = await getPool().query<MemberRow>("select * from members where id = $1", [id]);
  return result.rows[0] ? toProfile(result.rows[0]) : null;
}

export async function getMemberByEmail(email: string): Promise<MemberProfile | null> {
  await ensureSchema();
  const result = await getPool().query<MemberRow>("select * from members where lower(email) = $1", [normalizeEmail(email)]);
  return result.rows[0] ? toProfile(result.rows[0]) : null;
}

export async function listMembers(): Promise<MemberProfile[]> {
  await ensureSchema();
  const result = await getPool().query<MemberRow>("select * from members order by created_at desc");
  return result.rows.map(toProfile);
}

export async function updateMember(
  id: string,
  values: Partial<
    Pick<MemberProfile, "email" | "isAdmin" | "status" | "pointsBalance" | "totalBonusPoints" | "totalRechargedCents">
  > & { password?: string },
): Promise<MemberProfile> {
  await ensureSchema();

  const current = await getPool().query<MemberRow>("select * from members where id = $1", [id]);
  if (!current.rows[0]) throw new Error("Member not found");
  const existing = current.rows[0];
  const nextEmail = values.email ? normalizeEmail(values.email) : existing.email;
  const shouldBeAdmin = nextEmail === getAdminEmail() ? true : values.isAdmin;
  const nextUsername = nextEmail === getAdminEmail() ? getAdminUsername() : existing.username;

  const result = await getPool().query<MemberRow>(
    `update members
     set email = coalesce($2, email),
         username = coalesce($3, username),
         is_admin = coalesce($4, is_admin),
         status = coalesce($5, status),
         points_balance = coalesce($6, points_balance),
         total_bonus_points = coalesce($7, total_bonus_points),
         total_recharged_cents = coalesce($8, total_recharged_cents),
         password_hash = coalesce($9, password_hash),
         updated_at = now()
     where id = $1
     returning *`,
    [
      id,
      values.email ? normalizeEmail(values.email) : undefined,
      nextUsername,
      typeof shouldBeAdmin === "boolean" ? shouldBeAdmin : undefined,
      values.status,
      values.pointsBalance,
      values.totalBonusPoints,
      values.totalRechargedCents,
      values.password ? hashPassword(values.password) : undefined,
    ],
  );

  return toProfile(result.rows[0]);
}

export async function createPasswordReset(email: string): Promise<{ token: string; member: MemberProfile } | null> {
  await ensureSchema();

  const normalizedEmail = normalizeEmail(email);
  const memberResult = await getPool().query<MemberRow>(
    "select * from members where lower(email) = $1 and status = 'active'",
    [normalizedEmail],
  );
  const row = memberResult.rows[0];
  if (!row) return null;

  const token = randomBytes(24).toString("base64url");
  await getPool().query(
    `insert into password_resets (id, member_id, email, token, expires_at)
     values ($1, $2, $3, $4, now() + interval '30 minutes')`,
    [randomUUID(), row.id, normalizedEmail, token],
  );
  return { token, member: toProfile(row) };
}

export async function validatePasswordResetToken(token: string): Promise<MemberProfile | null> {
  await ensureSchema();
  const result = await getPool().query<MemberRow>(
    `select m.*
     from password_resets pr
     join members m on m.id = pr.member_id
     where pr.token = $1
       and pr.consumed_at is null
       and pr.expires_at > now()
     limit 1`,
    [token],
  );
  return result.rows[0] ? toProfile(result.rows[0]) : null;
}

export async function consumePasswordResetToken(token: string, password: string): Promise<MemberProfile | null> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const tokenResult = await client.query<PasswordResetRow>(
      `select * from password_resets
       where token = $1
         and consumed_at is null
         and expires_at > now()
       limit 1
       for update`,
      [token],
    );
    const reset = tokenResult.rows[0];
    if (!reset) {
      await client.query("rollback");
      return null;
    }

    const updated = await client.query<MemberRow>(
      `update members
       set password_hash = $2,
           updated_at = now()
       where id = $1
       returning *`,
      [reset.member_id, hashPassword(password)],
    );
    await client.query("update password_resets set consumed_at = now() where id = $1", [reset.id]);
    await client.query("commit");
    return updated.rows[0] ? toProfile(updated.rows[0]) : null;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function createRechargeOrder(input: {
  member: MemberProfile;
  tierId: string;
  provider: PaymentOrder["provider"];
  amountCents: number;
  basePoints: number;
  bonusPoints: number;
  totalPoints: number;
  qrImageUrl?: string;
}): Promise<PaymentOrder> {
  await ensureSchema();
  const result = await getPool().query<PaymentOrderRow>(
    `insert into recharge_orders (
       id, member_id, member_email, tier_id, provider, amount_cents, base_points, bonus_points, total_points, status, qr_image_url
     )
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10)
     returning *`,
    [
      randomUUID(),
      input.member.id,
      input.member.email || null,
      input.tierId,
      input.provider,
      input.amountCents,
      input.basePoints,
      input.bonusPoints,
      input.totalPoints,
      input.qrImageUrl || null,
    ],
  );
  return toOrder(result.rows[0]);
}

export async function listRechargeOrdersForMember(memberId: string): Promise<PaymentOrder[]> {
  await ensureSchema();
  const result = await getPool().query<PaymentOrderRow>(
    "select * from recharge_orders where member_id = $1 order by created_at desc",
    [memberId],
  );
  return result.rows.map(toOrder);
}

export async function listRechargeOrders(): Promise<PaymentOrder[]> {
  await ensureSchema();
  const result = await getPool().query<PaymentOrderRow>("select * from recharge_orders order by created_at desc");
  return result.rows.map(toOrder);
}

export async function submitRechargeOrder(orderId: string, memberId: string, receiptNote?: string): Promise<PaymentOrder> {
  await ensureSchema();
  const result = await getPool().query<PaymentOrderRow>(
    `update recharge_orders
     set status = case when status = 'pending' then 'submitted' else status end,
         receipt_note = coalesce($3, receipt_note),
         submitted_at = case when status = 'pending' then now() else submitted_at end,
         updated_at = now()
     where id = $1 and member_id = $2
     returning *`,
    [orderId, memberId, receiptNote?.trim() || null],
  );
  if (!result.rows[0]) throw new Error("Order not found");
  return toOrder(result.rows[0]);
}

export async function cancelRechargeOrder(orderId: string, memberId: string): Promise<PaymentOrder> {
  await ensureSchema();
  const result = await getPool().query<PaymentOrderRow>(
    `update recharge_orders
     set status = 'cancelled',
         updated_at = now()
     where id = $1 and member_id = $2 and status in ('pending', 'submitted')
     returning *`,
    [orderId, memberId],
  );
  if (!result.rows[0]) throw new Error("Order not found");
  return toOrder(result.rows[0]);
}

export async function confirmRechargeOrder(orderId: string, admin: MemberProfile): Promise<MemberProfile> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const orderResult = await client.query<PaymentOrderRow>(
      `select * from recharge_orders where id = $1 limit 1 for update`,
      [orderId],
    );
    const order = orderResult.rows[0];
    if (!order) throw new Error("Order not found");

    const memberResult = await client.query<MemberRow>("select * from members where id = $1 limit 1 for update", [order.member_id]);
    const member = memberResult.rows[0];
    if (!member) throw new Error("Member not found");

    if (order.status === "paid") {
      await client.query("commit");
      return toProfile(member);
    }

    const balanceAfter = member.points_balance + order.total_points;
    const updatedMember = await client.query<MemberRow>(
      `update members
       set points_balance = $2,
           total_recharged_cents = total_recharged_cents + $3,
           total_bonus_points = total_bonus_points + $4,
           updated_at = now()
       where id = $1
       returning *`,
      [member.id, balanceAfter, order.amount_cents, order.bonus_points],
    );

    await client.query(
      `update recharge_orders
       set status = 'paid',
           paid_at = now(),
           confirmed_by_admin_id = $2,
           confirmed_by_admin_email = $3,
           updated_at = now()
       where id = $1`,
      [order.id, admin.id, admin.email || null],
    );

    await client.query(
      `insert into point_transactions (
         id, member_id, type, points, balance_after, title, note, payment_order_id
       )
       values ($1, $2, 'recharge', $3, $4, $5, $6, $7)`,
      [
        randomUUID(),
        member.id,
        order.total_points,
        balanceAfter,
        `${order.provider === "alipay" ? "支付宝" : "微信"}充值`,
        `充值 ${order.amount_cents / 100} 元，基础 ${order.base_points} 积分，赠送 ${order.bonus_points} 积分`,
        order.id,
      ],
    );

    await client.query("commit");
    return toProfile(updatedMember.rows[0]);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function listPointTransactionsForMember(memberId: string): Promise<PointTransaction[]> {
  await ensureSchema();
  const result = await getPool().query<PointTransactionRow>(
    "select * from point_transactions where member_id = $1 order by created_at desc",
    [memberId],
  );
  return result.rows.map(toTransaction);
}

export async function spendMemberPoints(input: {
  memberId: string;
  points: number;
  title: string;
  note?: string;
}): Promise<MemberProfile> {
  await ensureSchema();
  const points = Math.max(0, Math.floor(input.points));
  if (!points) {
    const member = await getMemberById(input.memberId);
    if (!member) throw new Error("Member not found");
    return member;
  }

  const client = await getPool().connect();
  try {
    await client.query("begin");
    const memberResult = await client.query<MemberRow>(
      "select * from members where id = $1 limit 1 for update",
      [input.memberId],
    );
    const member = memberResult.rows[0];
    if (!member) throw new Error("Member not found");
    if (member.points_balance < points) {
      throw new InsufficientPointsError(points, member.points_balance);
    }

    const balanceAfter = member.points_balance - points;
    const updated = await client.query<MemberRow>(
      `update members
       set points_balance = $2,
           updated_at = now()
       where id = $1
       returning *`,
      [member.id, balanceAfter],
    );

    await client.query(
      `insert into point_transactions (
         id, member_id, type, points, balance_after, title, note
       )
       values ($1, $2, 'spend', $3, $4, $5, $6)`,
      [
        randomUUID(),
        member.id,
        -points,
        balanceAfter,
        input.title,
        input.note?.trim() || null,
      ],
    );

    await client.query("commit");
    return toProfile(updated.rows[0]);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function refundMemberPoints(input: {
  memberId: string;
  points: number;
  title: string;
  note?: string;
}): Promise<MemberProfile> {
  await ensureSchema();
  const points = Math.max(0, Math.floor(input.points));
  if (!points) {
    const member = await getMemberById(input.memberId);
    if (!member) throw new Error("Member not found");
    return member;
  }

  const client = await getPool().connect();
  try {
    await client.query("begin");
    const memberResult = await client.query<MemberRow>(
      "select * from members where id = $1 limit 1 for update",
      [input.memberId],
    );
    const member = memberResult.rows[0];
    if (!member) throw new Error("Member not found");

    const balanceAfter = member.points_balance + points;
    const updated = await client.query<MemberRow>(
      `update members
       set points_balance = $2,
           updated_at = now()
       where id = $1
       returning *`,
      [member.id, balanceAfter],
    );

    await client.query(
      `insert into point_transactions (
         id, member_id, type, points, balance_after, title, note
       )
       values ($1, $2, 'refund', $3, $4, $5, $6)`,
      [
        randomUUID(),
        member.id,
        points,
        balanceAfter,
        input.title,
        input.note?.trim() || null,
      ],
    );

    await client.query("commit");
    return toProfile(updated.rows[0]);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
