export const SCRIPT_GENERATION_POINTS = 5;
export const IMAGE_GENERATION_POINTS = 20;
export const DEFAULT_VIDEO_POINTS_PER_SECOND = 60;
export const SEEDANCE_PRO_VIDEO_POINTS_PER_SECOND = 100;

export type VideoPricingProvider = "jimeng" | "minimax" | "minimax-h3" | "seedance";
export type SeedancePricingModelKey = "seedance-mini" | "seedance-pro";

type VideoPricingInput = {
  provider: VideoPricingProvider;
  duration?: number;
  seedanceModelKey?: SeedancePricingModelKey;
  jimengAllowedDurations?: number[];
};

export function parseJimengAllowedDurations(raw?: string | null): number[] {
  const values = String(raw || "")
    .split(",")
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((item) => Number.isFinite(item) && item > 0 && item <= 120);
  const unique = Array.from(new Set(values)).sort((a, b) => a - b);
  return unique.length ? unique : [5, 10];
}

export function getJimengBilledDurationSeconds(duration?: number, allowedDurations?: number[]): number {
  const allowed = allowedDurations?.length ? allowedDurations : [5, 10];
  const rounded = Math.round(Number(duration) || allowed[0] || 5);
  return allowed.reduce((best, current) =>
    Math.abs(current - rounded) < Math.abs(best - rounded) ? current : best,
  );
}

export function getMiniMaxBilledDurationSeconds(duration?: number): number {
  const rounded = Math.round(Number(duration) || 6);
  return rounded <= 6 ? 6 : 10;
}

export function getMiniMaxH3BilledDurationSeconds(duration?: number): number {
  const rounded = Math.round(Number(duration) || 2);
  return Math.max(2, Math.min(10, rounded));
}

export function getSeedanceBilledDurationSeconds(duration?: number): number {
  const rounded = Math.round(Number(duration) || 5);
  return Math.max(4, Math.min(15, rounded));
}

export function getVideoBilledDurationSeconds(input: VideoPricingInput): number {
  if (input.provider === "jimeng") {
    return getJimengBilledDurationSeconds(input.duration, input.jimengAllowedDurations);
  }
  if (input.provider === "minimax") {
    return getMiniMaxBilledDurationSeconds(input.duration);
  }
  if (input.provider === "minimax-h3") {
    return getMiniMaxH3BilledDurationSeconds(input.duration);
  }
  return getSeedanceBilledDurationSeconds(input.duration);
}

export function getVideoPointsPerSecond(input: Pick<VideoPricingInput, "provider" | "seedanceModelKey">): number {
  if (input.provider === "seedance" && input.seedanceModelKey === "seedance-pro") {
    return SEEDANCE_PRO_VIDEO_POINTS_PER_SECOND;
  }
  return DEFAULT_VIDEO_POINTS_PER_SECOND;
}

export function getVideoGenerationPoints(input: VideoPricingInput): number {
  const billedSeconds = getVideoBilledDurationSeconds(input);
  const ratePerSecond = getVideoPointsPerSecond(input);
  return billedSeconds * ratePerSecond;
}

export function getVideoPricingSummary(input: VideoPricingInput) {
  const billedSeconds = getVideoBilledDurationSeconds(input);
  const ratePerSecond = getVideoPointsPerSecond(input);
  return {
    billedSeconds,
    ratePerSecond,
    points: billedSeconds * ratePerSecond,
  };
}
