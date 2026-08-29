export const LANGUAGE_MODEL_KEYS = [
  "deepseek-v4-flash",
  "gpt-5.6-luna-high",
] as const;

export type LanguageModelKey = (typeof LANGUAGE_MODEL_KEYS)[number];

export function normalizeLanguageModel(value: unknown): LanguageModelKey {
  return value === "gpt-5.6-luna-high" ? "gpt-5.6-luna-high" : "deepseek-v4-flash";
}
