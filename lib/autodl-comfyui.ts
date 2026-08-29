import type { AutoDLVideoResolution } from "./autodl-comfyui-types";

type AutoDLResponse = {
  code?: unknown;
  msg?: unknown;
  data?: unknown;
  request_id?: unknown;
};

type AutoDLTask = {
  task_id?: unknown;
  status?: unknown;
  results?: unknown;
};

export type AutoDLVideoMode =
  | "text2video"
  | "image2video-first"
  | "image2video-first-last"
  | "reference2video"
  | "storyboard2video";

export type AutoDLVideoRequest = {
  mode?: AutoDLVideoMode;
  prompt: string;
  duration?: number;
  resolution?: AutoDLVideoResolution;
  referenceImageUrls?: string[];
  referenceAudioUrls?: string[];
};

export type AutoDLVideoSubmitResult = {
  raw: unknown;
  taskId: string | null;
  error?: string;
};

export type AutoDLVideoPollResult = {
  raw: unknown;
  status: "processing" | "ready" | "failed";
  taskId: string;
  sourceUrl: string | null;
  error?: string;
};

// Token 和工作流地址只从服务端环境变量读取，浏览器永远不会接触鉴权信息。
function getApiBaseUrl(): string {
  return (
    process.env.AUTODL_COMFYUI_API_URL?.trim()
    || "https://autodl.art/api/v1/comfyui/comfyui_workflow"
  ).replace(/\/$/, "");
}

function getApiToken(): string {
  const token = process.env.AUTODL_COMFYUI_API_TOKEN?.trim();
  if (!token) throw new Error("未配置 AUTODL_COMFYUI_API_TOKEN");
  return token;
}

function getWorkflowId(input: AutoDLVideoRequest): string {
  // 公共 H3 页面的多媒体参考与自动分镜共用 15 秒图像音频工作流。
  if (input.mode === "storyboard2video" || input.mode === "reference2video") {
    return process.env.AUTODL_COMFYUI_STORYBOARD_WORKFLOW_ID?.trim()
      || "minimax_h3_image_audio_to_video_v2_15s";
  }
  if (input.mode === "text2video") {
    return process.env.AUTODL_COMFYUI_TEXT2VIDEO_WORKFLOW_ID?.trim()
      || "minimax_h3_lightx2v_no_pic";
  }
  if (input.mode === "image2video-first-last") {
    return process.env.AUTODL_COMFYUI_FIRST_LAST_WORKFLOW_ID?.trim()
      || "minimax_h3_lightx2v";
  }
  if (input.referenceAudioUrls?.length) {
    return process.env.AUTODL_COMFYUI_AUDIO_WORKFLOW_ID?.trim()
      || "minimax_h3_image_audio_to_video_v2";
  }
  return process.env.AUTODL_COMFYUI_WORKFLOW_ID?.trim() || "minimax_h3_lightx2v_v5";
}

function readableResponse(data: AutoDLResponse, fallback: string): string {
  const detail = typeof data.msg === "string" ? data.msg.trim() : "";
  return detail || fallback;
}

function submissionDiagnostic(response: Response, data: AutoDLResponse, workflowId: string): string {
  const requestId = typeof data.request_id === "string" ? data.request_id.trim() : "";
  const code = typeof data.code === "string" ? data.code.trim() : "";
  const detail = readableResponse(data, "AutoDL 视频任务提交失败，未返回 task_id");
  return [
    detail,
    `HTTP ${response.status}`,
    `workflow=${workflowId}`,
    code && `code=${code}`,
    requestId && `request_id=${requestId}`,
  ].filter(Boolean).join("；");
}

async function parseResponse(response: Response): Promise<AutoDLResponse> {
  const text = await response.text();
  try {
    const json = JSON.parse(text) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) {
      return json as AutoDLResponse;
    }
  } catch {
    // 保留统一错误信息，避免上游 HTML 页面覆盖真实接口状态。
  }
  return { msg: text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500) };
}

function taskFromResponse(data: AutoDLResponse): AutoDLTask | null {
  return data.data && typeof data.data === "object" && !Array.isArray(data.data)
    ? data.data as AutoDLTask
    : null;
}

function resultVideoUrl(task: AutoDLTask): string | null {
  if (!Array.isArray(task.results)) return null;
  const item = task.results.find((value) => {
    if (!value || typeof value !== "object") return false;
    const result = value as Record<string, unknown>;
    return result.type === "video" && typeof result.url === "string" && result.url.trim();
  });
  return item && typeof (item as { url?: unknown }).url === "string"
    ? (item as { url: string }).url.trim()
    : null;
}

function normalizedStatus(value: unknown): "processing" | "ready" | "failed" {
  const status = String(value || "").trim().toUpperCase();
  if (status === "SUCCESS" || status === "COMPLETED") return "ready";
  if (status === "FAILED" || status === "FAILURE" || status === "ERROR") return "failed";
  return "processing";
}

function requestHeaders(): HeadersInit {
  return {
    Authorization: getApiToken(),
    "Content-Type": "application/json",
  };
}

export async function submitAutoDLVideo(input: AutoDLVideoRequest): Promise<AutoDLVideoSubmitResult> {
  const prompt = input.prompt.trim();
  if (!prompt) return { raw: null, taskId: null, error: "AutoDL 视频提示词不能为空" };
  if (prompt.length > 10000) return { raw: null, taskId: null, error: "AutoDL 视频提示词不能超过 10000 个字符" };

  const body: Record<string, unknown> = {
    prompt,
    duration: Math.max(1, Math.min(15, Math.round(input.duration || 5))),
    resolution: input.resolution || "768p竖",
  };
  const images = (input.referenceImageUrls || []).slice(0, 9);
  if (input.mode === "image2video-first-last") {
    if (images.length !== 2) {
      return { raw: null, taskId: null, error: "AutoDL 首尾帧模式需要首帧和尾帧图片" };
    }
    body.first_frame = images[0];
    body.last_frame = images[1];
  } else {
    images.forEach((url, index) => {
      body[`ref_image_${index}`] = url;
    });
    (input.referenceAudioUrls || []).slice(0, 3).forEach((url, index) => {
      body[`ref_audio_${index}`] = url;
    });
  }

  const selectedWorkflowId = getWorkflowId(input);
  const response = await fetch(
    getApiBaseUrl() + "/" + encodeURIComponent(selectedWorkflowId),
    {
    method: "POST",
    headers: requestHeaders(),
    body: JSON.stringify(body),
    cache: "no-store",
    },
  );
  const data = await parseResponse(response);
  const task = taskFromResponse(data);
  const taskId = typeof task?.task_id === "string" ? task.task_id.trim() : "";
  if (!response.ok || data.code !== "Success" || !taskId) {
    console.error("AutoDL video submission failed", {
      httpStatus: response.status,
      workflowId: selectedWorkflowId,
      responseCode: data.code,
      requestId: data.request_id,
      dataKeys: task ? Object.keys(task) : [],
    });
    return {
      raw: data,
      taskId: null,
      error: submissionDiagnostic(response, data, selectedWorkflowId),
    };
  }
  return { raw: data, taskId };
}

export async function queryAutoDLVideo(taskId: string): Promise<AutoDLVideoPollResult> {
  const response = await fetch(
    getApiBaseUrl() + "/result/" + encodeURIComponent(taskId),
    { headers: requestHeaders(), cache: "no-store" },
  );
  const data = await parseResponse(response);
  const task = taskFromResponse(data);
  const responseTaskId = typeof task?.task_id === "string" ? task.task_id : taskId;
  if (!response.ok || data.code !== "Success" || !task) {
    return {
      raw: data,
      status: "failed",
      taskId: responseTaskId,
      sourceUrl: null,
      error: readableResponse(data, "AutoDL 视频任务查询失败"),
    };
  }

  const status = normalizedStatus(task.status);
  const sourceUrl = resultVideoUrl(task);
  if (status === "ready" && !sourceUrl) {
    return {
      raw: data,
      status: "failed",
      taskId: responseTaskId,
      sourceUrl: null,
      error: "AutoDL 任务已完成，但没有返回视频地址",
    };
  }
  return {
    raw: data,
    status,
    taskId: responseTaskId,
    sourceUrl,
    error: status === "failed" ? "AutoDL 视频工作流执行失败" : undefined,
  };
}

export async function fetchAutoDLVideoSource(sourceUrl: string): Promise<Response> {
  return fetch(sourceUrl, {
    headers: { Authorization: getApiToken() },
    cache: "no-store",
  });
}
