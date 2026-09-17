import { pollUntil } from "@/lib/auto-studio/tasks/polling";

export const AUDIO_POLL_INTERVAL_MS = 10_000;
export const AUDIO_POLL_MAX_DURATION_MS = 24 * 60 * 60 * 1000;

type AudioPollResponse = {
  ok?: boolean;
  status?: string;
  audioUrl?: string;
  videoUrl?: string;
  error?: string;
};

async function readAudioResponse(response: Response, fallback: string): Promise<AudioPollResponse> {
  const data = await response.json().catch(() => ({})) as AudioPollResponse;
  if (!response.ok || !data.ok) throw new Error(data.error || fallback);
  return data;
}

export function pollAutoAudioTask(taskId: string): Promise<string> {
  return pollUntil({
    deadline: Date.now() + AUDIO_POLL_MAX_DURATION_MS,
    intervalMs: AUDIO_POLL_INTERVAL_MS,
    timeoutMessage: "AUDIO_POLL_TIMEOUT",
    poll: async () => {
      const data = await readAudioResponse(
        await fetch("/api/auto/audio/tts/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId }),
        }),
        "TTS 状态查询失败",
      );
      if (data.status === "failed") throw new Error(data.error || "TTS 生成失败");
      return data.status === "ready" && typeof data.audioUrl === "string" ? data.audioUrl : undefined;
    },
  });
}

export function pollAutoLipSyncTask(taskId: string): Promise<string> {
  return pollUntil({
    deadline: Date.now() + AUDIO_POLL_MAX_DURATION_MS,
    intervalMs: AUDIO_POLL_INTERVAL_MS,
    timeoutMessage: "AUDIO_POLL_TIMEOUT",
    poll: async () => {
      const data = await readAudioResponse(
        await fetch("/api/auto/video/lipsync/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId }),
        }),
        "口型同步状态查询失败",
      );
      if (data.status === "failed") throw new Error(data.error || "口型同步失败");
      return data.status === "ready" && typeof data.videoUrl === "string" ? data.videoUrl : undefined;
    },
  });
}
