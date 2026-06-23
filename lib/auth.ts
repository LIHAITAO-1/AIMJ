import { db } from "./db";
import type { PaymentOrder, PointTransaction, User } from "./types";
import { createId } from "@/lib/id";
import { stopCreativeSync } from "@/lib/creative-sync";

const CURRENT_USER_KEY = "aimj_current_user_id";

type CaptchaInput = {
  captchaToken: string;
  captchaAnswer: string;
};

export type AuthStatus = {
  remoteConfigured: boolean;
  message?: string;
};

async function readJson<T>(response: Response, fallbackMessage: string): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String((data as { error?: string }).error || fallbackMessage));
  }
  return data as T;
}

async function readAuthResponse(response: Response): Promise<User> {
  const data = await readJson<{ user: User }>(response, "请求失败");
  return data.user;
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const response = await fetch("/api/auth/status", { cache: "no-store" }).catch(() => null);
  if (!response) {
    return { remoteConfigured: false, message: "认证服务暂时不可用，请稍后再试。" };
  }

  const data = await response.json().catch(() => ({}));
  return {
    remoteConfigured: Boolean(data.remoteConfigured),
    message: typeof data.message === "string" ? data.message : undefined,
  };
}

export async function register(
  username: string,
  email: string,
  password: string,
  captcha: CaptchaInput,
): Promise<User> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, email, password, ...captcha }),
  });
  const user = await readAuthResponse(response);
  if (typeof window !== "undefined") {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export async function registerLocalOnly(username: string, email: string, password: string): Promise<User> {
  const normalizedEmail = email.trim().toLowerCase();
  const existingByName = await db.users.where("username").equals(username).first();
  if (existingByName) throw new Error("用户名已存在。");
  const existingByEmail = await db.users.filter((item) => item.email?.toLowerCase() === normalizedEmail).first();
  if (existingByEmail) throw new Error("邮箱已存在。");

  const id = createId();
  const passwordHash = await simpleHash(password);
  const now = new Date().toISOString();
  const user: User = {
    id,
    username,
    email: normalizedEmail,
    passwordHash,
    isAdmin: false,
    status: "active",
    pointsBalance: 0,
    totalRechargedCents: 0,
    totalBonusPoints: 0,
    createdAt: now,
    updatedAt: now,
  };
  await db.users.add(user);
  return user;
}

export async function login(loginValue: string, password: string, captcha: CaptchaInput): Promise<User | null> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: loginValue, password, ...captcha }),
  });
  if (response.status === 401) return null;

  const user = await readAuthResponse(response);
  if (typeof window !== "undefined") {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export async function loginLocalOnly(loginValue: string, password: string): Promise<User | null> {
  const normalized = loginValue.trim().toLowerCase();
  const user = await db.users
    .filter((item) => item.username.toLowerCase() === normalized || item.email?.toLowerCase() === normalized)
    .first();
  if (!user) return null;
  const hash = await simpleHash(password);
  if (user.passwordHash !== hash) return null;
  if (typeof window !== "undefined") {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export async function requestPasswordReset(email: string): Promise<string> {
  const response = await fetch("/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = await readJson<{ message: string }>(response, "发送重置邮件失败");
  return data.message;
}

export async function resetPassword(token: string, password: string): Promise<string> {
  const response = await fetch("/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, password }),
  });
  const data = await readJson<{ message: string }>(response, "重置密码失败");
  return data.message;
}

export async function validateResetToken(token: string): Promise<boolean> {
  const response = await fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`, {
    cache: "no-store",
  }).catch(() => null);
  if (!response || !response.ok) return false;
  const data = await response.json().catch(() => ({}));
  return Boolean(data.valid);
}

export async function listMyRechargeOrders(): Promise<PaymentOrder[]> {
  const response = await fetch("/api/billing/orders", { cache: "no-store" });
  const data = await readJson<{ orders: PaymentOrder[] }>(response, "加载充值订单失败");
  return data.orders || [];
}

export async function listMyPointTransactions(): Promise<PointTransaction[]> {
  const response = await fetch("/api/billing/transactions", { cache: "no-store" });
  const data = await readJson<{ transactions: PointTransaction[] }>(response, "加载积分流水失败");
  return data.transactions || [];
}

export function logout(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(CURRENT_USER_KEY);
    stopCreativeSync();
    fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  }
}

export function getCurrentUserId(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(CURRENT_USER_KEY);
}

export async function getCurrentUser(): Promise<User | null> {
  if (typeof window !== "undefined") {
    const response = await fetch("/api/auth/me", { cache: "no-store" }).catch(() => null);
    if (response?.ok) {
      const data = await response.json().catch(() => ({}));
      const user = data.user as User | null;
      if (user) localStorage.setItem(CURRENT_USER_KEY, user.id);
      return user;
    }
    if (response?.status === 401) {
      localStorage.removeItem(CURRENT_USER_KEY);
      return null;
    }
  }

  const id = getCurrentUserId();
  if (!id) return null;
  const user = await db.users.get(id);
  return user ?? null;
}

function simpleHash(str: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    return crypto.subtle
      .digest("SHA-256", new TextEncoder().encode(str))
      .then((b) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join(""));
  }
  return Promise.resolve(`hash_${str.length}_${str.slice(0, 8)}`);
}
