import type { ModelKey } from "@/lib/auto-studio/types";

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
