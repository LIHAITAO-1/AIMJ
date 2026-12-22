import { normalizeProject } from "./normalization";
import type { StudioProject } from "./types";

const localKey = "aimj:auto-projects";

function readStoredProjects(): StudioProject[] {
  const raw: unknown = JSON.parse(window.localStorage.getItem(localKey) || "[]");
  if (!Array.isArray(raw)) throw new Error("项目缓存格式错误");
  return raw;
}

export function cachedAutoProject(id: string) {
  try {
    return normalizeProject(readStoredProjects().find((item) => item?.id === id), 0);
  } catch { return null; }
}

export function cacheAutoProject(project: StudioProject): boolean {
  try {
    const all = readStoredProjects();
    const index = all.findIndex((item) => item?.id === project.id);
    if (index < 0) all.push(project);
    else all[index] = project;
    window.localStorage.setItem(localKey, JSON.stringify(all));
    return true;
  } catch { return false; }
}

export function mergeAutoProjects(remote: unknown[], local: StudioProject[]): StudioProject[] {
  const stored = new Map(local.map((item) => [item.id, item]));
  const result: StudioProject[] = [];
  remote.forEach((row, index) => {
    const project = normalizeProject(row, index);
    if (!project) return;
    const draft = stored.get(project.id);
    const batch = project.videoBatch;
    const serverOwnsBatch = batch && (batch.id !== draft?.videoBatch?.id || batch.state !== draft?.videoBatch?.state || !["completed", "cancelled"].includes(batch.state));
    result.push(!serverOwnsBatch && draft && Date.parse(draft.updatedAt) > Date.parse(project.updatedAt) ? draft : project);
    stored.delete(project.id);
  });
  return result.concat(Array.from(stored.values()));
}

// Serialize changes for the same project so an earlier slow PUT cannot overwrite a newer edit.
const writes = new Map<string, Promise<void>>();
export function saveAutoProject(workspaceKey: string, project: StudioProject): Promise<void> {
  const key = `${workspaceKey}:${project.id}`;
  const previous = writes.get(key);
  const write = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch("/api/auto/projects", {
        method: "PUT", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ workspaceKey, project }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || `项目保存失败（HTTP ${response.status}）`);
    } finally { clearTimeout(timeout); }
  };
  const pending = (previous ? previous.then(write, write) : write()).finally(() => {
    if (writes.get(key) === pending) writes.delete(key);
  });
  writes.set(key, pending);
  return pending;
}
