import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_AUTO_WORKSPACE_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubBrowser(stored: string | null = null) {
  const getItem = vi.fn(() => stored);
  const setItem = vi.fn();
  vi.stubGlobal("window", { localStorage: { getItem, setItem }, crypto: globalThis.crypto });
  return { getItem, setItem };
}

describe("Auto workspace selection", () => {
  it("allocates and persists a browser-specific key if none is configured or stored", async () => {
    const { setItem } = stubBrowser();
    const { browserAutoWorkspaceKey } = await import("@/lib/auto-studio/workspace");
    const key = browserAutoWorkspaceKey();
    expect(key).toMatch(/^ws-[0-9a-f]{32}$/);
    expect(setItem).toHaveBeenCalledWith("aimj:auto-workspace-key", key);
    expect(browserAutoWorkspaceKey()).toBe(key);
  });

  it("retains existing browser projects and uses the shared workspace only when configured", async () => {
    const stored = "ws-existing-browser-projects";
    const { setItem } = stubBrowser(stored);
    const { browserAutoWorkspaceKey } = await import("@/lib/auto-studio/workspace");
    expect(browserAutoWorkspaceKey()).toBe(stored);

    vi.stubEnv("NEXT_PUBLIC_AUTO_WORKSPACE_KEY", "ws-explicitly-public-demo");
    expect(browserAutoWorkspaceKey()).toBe("ws-explicitly-public-demo");
    expect(setItem).not.toHaveBeenCalled();
  });
});
