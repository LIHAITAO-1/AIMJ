import { parseVideoApiResponse, videoErrorMessage, type VideoApiResponse } from "@/lib/auto-studio/normalization";
import { pollUntil } from "./polling";
import type { ModelKey, Shot, Take } from "@/lib/auto-studio/types";

export function videoSubmitEndpoint(model: ModelKey): string {
  if (model === "h3") return "/api/public/h3/video";
  if (model === "autodl-h3") return "/api/public/autodl/video";
  return "/api/public/seedance/video";
}

export function videoResultEndpoint(model: ModelKey): string {
  if (model === "h3") return "/api/public/h3/video/result";
  if (model === "autodl-h3") return "/api/public/autodl/video/result";
  return "/api/public/seedance/video/result";
}

export const VIDEO_POLL_WINDOW = 24 * 60 * 60 * 1000;
export class PendingVideoError extends Error {}

// A failed lookup does not imply a failed render. Only retry the lookup, never the paid submission.
export async function waitForVideo(options: {
  provider: ModelKey;
  taskId: string;
  signal: AbortSignal;
  deadline: number;
  onProgress?: (response: VideoApiResponse) => void;
  intervalMs?: number;
}): Promise<string> {
  const { provider, taskId, signal, deadline } = options;
  let errors = 0;
  try {
    return await pollUntil<string>({
      signal, deadline, intervalMs: options.intervalMs ?? 3500, timeoutMessage: "VIDEO_POLL_TIMEOUT",
      poll: async () => {
        let data: VideoApiResponse;
        const lookup = new AbortController();
        const abort = () => lookup.abort();
        signal.throwIfAborted();
        signal.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(abort, Math.min(60_000, Math.max(1, deadline - Date.now())));
        try {
          const response = await fetch(videoResultEndpoint(provider), {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ taskId }), signal: lookup.signal,
          });
          data = await parseVideoApiResponse(response);
          if (!response.ok || !data.ok || !["processing", "queued", "ready", "failed"].includes(data.status || "")) {
            throw new Error(data.error || `查询异常（HTTP ${response.status}）`);
          }
          if (data.status === "ready" && !data.videoUrl?.trim()) throw new Error("未返回视频地址");
        } catch (error) {
          if (signal.aborted) throw error;
          if (++errors < 3) return;
          throw new PendingVideoError(`查询中断：${videoErrorMessage(error)}。已保留任务，请继续查询`);
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
        }
        signal.throwIfAborted();
        errors = 0;
        if (data.status === "failed") throw new Error(data.error || "视频生成失败");
        if (data.status === "ready") return data.videoUrl;
        options.onProgress?.(data);
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "VIDEO_POLL_TIMEOUT") {
      throw new PendingVideoError("等待超时，已保留任务，请继续查询");
    }
    throw error;
  }
}

const clearTask = { taskId: undefined, taskStartedAt: undefined, provider: undefined, videoNodeId: undefined };

export function videoReadyPatch(videoUrl: string): Partial<Shot> {
  // Only invalidate derived media once the replacement exists, even if a provider reuses the URL.
  return {
    ...clearTask, status: "ready", error: "", videoUrl, lastFrameUrl: undefined, lastFrameSourceUrl: undefined,
    finalVideoUrl: undefined, audioUrl: undefined, audioVariants: undefined, audioTaskId: undefined,
    audioStatus: undefined, lipSyncStatus: undefined, audioError: undefined,
  };
}

// Keep immutable media references, not the entire shot or base64 frames, in each version.
function currentTake(shot: Shot): Take {
  const saved = shot.takes?.find((take) => take.id === shot.takeId);
  return {
    ...saved, id: shot.takeId || "original", createdAt: saved?.createdAt || new Date().toISOString(),
    videoUrl: shot.videoUrl, finalVideoUrl: shot.finalVideoUrl, audioVariants: shot.audioVariants,
    review: shot.review, prompt: saved?.prompt ?? shot.prompt,
  };
}

export function replaceVideo(shot: Shot, url: string, model: ModelKey, takeId: string): Partial<Shot> {
  const previous = shot.videoUrl ? currentTake(shot) : null;
  const takes = (shot.takes || []).filter((item) => item.id !== takeId && item.id !== previous?.id);
  if (previous && previous.id !== takeId) takes.push(previous);
  takes.push({ id: takeId, model, createdAt: new Date().toISOString(), prompt: shot.prompt || shot.story, videoUrl: url });
  return { ...videoReadyPatch(url), takeId, takes, review: undefined };
}

export function chooseTake(shot: Shot, id: string): Partial<Shot> {
  const selected = shot.takes?.find((item) => item.id === id);
  if (!selected || shot.status === "processing" || shot.status === "queued") throw new Error("该版本暂时不可用");
  const current = currentTake(shot);
  return {
    ...videoReadyPatch(selected.videoUrl), takeId: id, review: selected.review,
    takes: shot.takes?.map((item) => item.id === current.id ? current : item),
    finalVideoUrl: selected.finalVideoUrl, audioVariants: selected.audioVariants,
  };
}

export function videoFailurePatch(shot: Shot, error: unknown, stopped = false): Partial<Shot> {
  const message = stopped ? "已停止" : videoErrorMessage(error);
  if (error instanceof PendingVideoError) return { status: "processing", error: message };
  return shot.videoUrl
    ? { ...clearTask, status: "ready", error: `重拍未完成，保留原视频：${message}` }
    : { ...clearTask, status: stopped ? "stopped" : "failed", error: message };
}

export function previousSceneShot(shots: Shot[], shot: Shot): Shot | undefined {
  return shots.reduce<Shot | undefined>((best, other) =>
    other.sceneNo === shot.sceneNo && other.number < shot.number && (!best || best.number < other.number) ? other : best, undefined);
}

export async function runStoryboardBatch(options: {
  targets: Shot[];
  shots: Shot[];
  model: ModelKey;
  cancelled: () => boolean;
  validate: (shot: Shot) => string | null;
  submit: (shot: Shot) => Promise<boolean>;
  skip: (shot: Shot, reason: string) => void;
  progress: (completed: number, skipped: number, failed: number) => void;
}) {
  const groups = new Map<string, Shot[]>();
  const issues = new Map<string, string | null>();
  for (const shot of options.targets) {
    issues.set(shot.id, options.validate(shot));
    const group = groups.get(shot.sceneNo) || [];
    group.push(shot);
    groups.set(shot.sceneNo, group);
  }
  const queue = Array.from(groups.values());
  const unsuccessful = new Set<string>();
  let completed = 0, skipped = 0, failed = 0;
  async function worker() {
    while (!options.cancelled()) {
      const group = queue.shift();
      if (!group) return;
      for (const shot of group.sort((a, b) => a.number - b.number)) {
        if (options.cancelled()) return;
        const previous = shot.continuity && previousSceneShot(options.shots, shot);
        const reason = issues.get(shot.id) || (previous && unsuccessful.has(previous.id)
          ? `第 ${previous.number} 镜未成功，本镜需承接其尾帧` : null);
        if (reason) {
          unsuccessful.add(shot.id);
          skipped++;
          options.skip(shot, reason);
        } else if (await options.submit(shot)) {
          completed++;
        } else {
          unsuccessful.add(shot.id);
          failed++;
        }
        options.progress(completed, skipped, failed);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(groups.size, options.model === "h3" ? 1 : 3) }, worker));
  return { completed, skipped, failed };
}
