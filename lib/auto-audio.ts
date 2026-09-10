export type AutoAudioLanguage = {
  code: string;
  label: string;
};

export type AutoVoiceAsset = {
  provider?: string;
  voiceId?: string;
  referenceAudioUrl?: string;
  status?: "processing" | "ready" | "failed";
  taskId?: string;
  error?: string;
};

export type AutoAudioVariant = {
  language: string;
  translatedSegments?: Array<{
    characterName: string;
    text: string;
    startSec: number;
    endSec: number;
  }>;
  audioUrl?: string;
  audioTaskId?: string;
  audioStatus?: "processing" | "ready" | "failed";
  finalVideoUrl?: string;
  sourceVideoUrl?: string;
  lipSyncStatus?: "processing" | "ready" | "skipped" | "failed";
  audioError?: string;
  sourceDialogueHash?: string;
};

export const DEFAULT_AUTO_AUDIO_LANGUAGES: AutoAudioLanguage[] = [
  { code: "zh-CN", label: "中文（普通话）" },
  { code: "en-US", label: "English" },
  { code: "ja-JP", label: "日本語" },
  { code: "ko-KR", label: "한국어" },
];

const LANGUAGE_CODE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export function normalizeAutoAudioLanguage(value: unknown): string {
  const code = typeof value === "string" ? value.trim() : "";
  return isAutoAudioLanguageCode(code) ? code : "zh-CN";
}

export function isAutoAudioLanguageCode(value: string): boolean {
  return LANGUAGE_CODE_PATTERN.test(value.trim());
}

export function parseAutoAudioLanguages(value?: string): AutoAudioLanguage[] {
  const raw = value?.trim();
  if (!raw) return DEFAULT_AUTO_AUDIO_LANGUAGES;

  const parsed = raw.split(",").map((entry) => {
    const [codePart, labelPart] = entry.split(":");
    const code = codePart?.trim() || "";
    return isAutoAudioLanguageCode(code)
      ? { code, label: labelPart?.trim() || code }
      : null;
  }).filter((item): item is AutoAudioLanguage => Boolean(item));

  const unique = Array.from(new Map(
    [...DEFAULT_AUTO_AUDIO_LANGUAGES, ...parsed].map((item) => [item.code, item]),
  ).values());
  return unique;
}

export function autoAudioLanguageLabel(code: string, languages = DEFAULT_AUTO_AUDIO_LANGUAGES): string {
  return languages.find((item) => item.code === code)?.label || code;
}

export function sourceDialogueHash(
  segments: Array<{ characterName: string; text: string }>,
): string {
  const source = segments.map((segment) => `${segment.characterName}\u0000${segment.text}`).join("\u0001");
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
