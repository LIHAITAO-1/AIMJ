import { db } from "./db";
import type { User } from "./types";

const CURRENT_USER_KEY = "aimj_current_user_id";

type CaptchaInput = {
  captchaToken: string;
  captchaAnswer: string;
};

export type AuthStatus = {
  remoteConfigured: boolean;
  message?: string;
};

async function readAuthResponse(response: Response): Promise<User> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data.error || "请求失败"));
  return data.user as User;
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const response = await fetch("/api/auth/status", { cache: "no-store" }).catch(() => null);
  if (!response) {
    return { remoteConfigured: false, message: "认证服务暂时不可用" };
  }

  const data = await response.json().catch(() => ({}));
  return {
    remoteConfigured: Boolean(data.remoteConfigured),
    message: typeof data.message === "string" ? data.message : undefined,
  };
}

export async function register(username: string, password: string, captcha: CaptchaInput): Promise<User> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, ...captcha }),
  });
  const user = await readAuthResponse(response);
  if (typeof window !== "undefined") {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export async function registerLocalOnly(username: string, password: string): Promise<User> {
  const existing = await db.users.where("username").equals(username).first();
  if (existing) throw new Error("用户名已存在");
  const id = crypto.randomUUID();
  const passwordHash = await simpleHash(password);
  const now = new Date().toISOString();
  const user: User = {
    id,
    username,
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

export async function login(username: string, password: string, captcha: CaptchaInput): Promise<User | null> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, ...captcha }),
  });
  if (response.status === 401) return null;

  const user = await readAuthResponse(response);
  if (typeof window !== "undefined") {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export async function loginLocalOnly(username: string, password: string): Promise<User | null> {
  const user = await db.users.where("username").equals(username).first();
  if (!user) return null;
  const hash = await simpleHash(password);
  if (user.passwordHash !== hash) return null;
  if (typeof window !== "undefined") {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export function logout(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(CURRENT_USER_KEY);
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
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(str))
      .then((b) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join(""));
  }
  return Promise.resolve(`hash_${str.length}_${str.slice(0, 8)}`);
}
