import type { VideoGenProvider } from "@/lib/episode-editor/helpers";

export function videoSubmitEndpoint(provider: VideoGenProvider): string {
  if (provider === "minimax") return "/api/minimax/video";
  if (provider === "minimax-h3") return "/api/minimax-h3/video";
  if (provider === "seedance") return "/api/seedance/video";
  return "/api/jimeng/video";
}

export function videoResultEndpoint(provider: VideoGenProvider): string {
  if (provider === "minimax") return "/api/minimax/video/result";
  if (provider === "minimax-h3") return "/api/minimax-h3/video/result";
  if (provider === "seedance") return "/api/seedance/video/result";
  return "/api/jimeng/video/result";
}
