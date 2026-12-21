const STORAGE_KEY = "aimj:auto-workspace-key";
let fallbackKey: string | undefined;

export function isAutoWorkspaceKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{20,160}$/.test(value);
}

// Deliberately shared only when the operator opts in to a public demo workspace.
export function browserAutoWorkspaceKey(): string {
  const configured = process.env.NEXT_PUBLIC_AUTO_WORKSPACE_KEY?.trim();
  if (isAutoWorkspaceKey(configured)) return configured;

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isAutoWorkspaceKey(stored)) return stored;
  } catch {
    // Browser storage can be unavailable in private or embedded contexts.
  }

  const key = fallbackKey ??= `ws-${Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  try {
    window.localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // Keep this page's workspace usable when storage is unavailable.
  }
  return key;
}
