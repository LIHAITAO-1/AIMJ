import { db } from './db';
import type { User } from './types';

const CURRENT_USER_KEY = 'aimj_current_user_id';

export async function register(username: string, password: string): Promise<User> {
  const existing = await db.users.where('username').equals(username).first();
  if (existing) throw new Error('用户名已存在');
  const id = crypto.randomUUID();
  const passwordHash = await simpleHash(password);
  const now = new Date().toISOString();
  const user: User = {
    id,
    username,
    passwordHash,
    isAdmin: false,
    createdAt: now,
    updatedAt: now,
  };
  await db.users.add(user);
  return user;
}

export async function login(username: string, password: string): Promise<User | null> {
  const user = await db.users.where('username').equals(username).first();
  if (!user) return null;
  const hash = await simpleHash(password);
  if (user.passwordHash !== hash) return null;
  if (typeof window !== 'undefined') {
    localStorage.setItem(CURRENT_USER_KEY, user.id);
  }
  return user;
}

export function logout(): void {
  if (typeof window !== 'undefined') {
    localStorage.removeItem(CURRENT_USER_KEY);
  }
}

export function getCurrentUserId(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(CURRENT_USER_KEY);
}

export async function getCurrentUser(): Promise<User | null> {
  const id = getCurrentUserId();
  if (!id) return null;
  const user = await db.users.get(id);
  return user ?? null;
}

function simpleHash(str: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))
      .then((b) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join(''));
  }
  return Promise.resolve('hash_' + str.length + '_' + str.slice(0, 8));
}
