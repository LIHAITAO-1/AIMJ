import type { AutoAudioVariant, AutoVoiceAsset } from "@/lib/auto-audio";
import type { AutoDialogueSegment, AutoSubshot } from "@/lib/auto-storyboard";
import type { LanguageModelKey } from "@/lib/language-model-types";

// Auto 工作台页签包含剧本、分镜与工具等功能入口。
export type Tab = "script" | "characters" | "scenes" | "props" | "storyboard" | "tools" | "settings";
export type ModelKey = "h3" | "autodl-h3" | "seedance-mini" | "seedance-pro";
export type H3Quality = "standard" | "high";
export type H3WorkflowProfile = "standard" | "director";
export type AutoDLQuality = "480p" | "768p" | "1080p";
export type ScriptFontSize = 12 | 14 | 16 | 18 | 20;
export type ShotStatus = "idle" | "queued" | "processing" | "ready" | "failed" | "stopped";
export type ImageTaskAction = "character-sheet" | "character-text" | "scene" | "prop";
export type CharacterBatchAction = "character-text" | "character-sheet" | null;
export type CharacterType = "individual" | "group";

export type ImageGenerationOptions = {
  silent?: boolean;
  onFailure?: (message: string) => void;
};

export type PendingImageTask = {
  taskId: string;
  action: ImageTaskAction;
  startedAt: number;
};

export type PendingAnalysisTask = {
  id: string;
  script: string;
  startedAt: number;
  visualMode: "live-action" | "anime";
  languageModel: LanguageModelKey;
  entitiesReady?: boolean;
};

export type Character = {
  id: string;
  name: string;
  gender: string;
  age: string;
  role: string;
  description: string;
  backstory: string;
  image: string;
  characterType?: CharacterType;
  referenceImage?: string;
  style?: string;
  imageTask?: PendingImageTask;
  voiceAsset?: AutoVoiceAsset;
  voiceAssets?: Record<string, AutoVoiceAsset>;
};

export type Scene = {
  id: string;
  name: string;
  time: string;
  description: string;
  image: string;
  style?: string;
  imageTask?: PendingImageTask;
};

export type Prop = {
  id: string;
  name: string;
  description: string;
  image: string;
  style?: string;
  imageTask?: PendingImageTask;
};

export type ShotReview = { url: string; status: "pass" | "review"; findings: string[]; engine: string; checkedAt: string };
export type ShotState = { wardrobe?: string; position?: string; props?: string; surroundings?: string };
export type Take = {
  id: string;
  createdAt: string;
  videoUrl: string;
  model?: ModelKey;
  prompt?: string;
  finalVideoUrl?: string;
  audioVariants?: Record<string, AutoAudioVariant>;
  review?: ShotReview;
};
export type VideoBatch = {
  id: string;
  state: "queued" | "submitting" | "processing" | "completed" | "cancelled";
  ids: string[];
  index: number;
  failed: string[];
  message?: string;
  taskId?: string;
  since?: number;
  cancel?: boolean;
};

export type Shot = {
  id: string;
  number: number;
  sceneNo: string;
  shotIndex?: number;
  shotCount?: number;
  time: string;
  sceneId: string;
  sceneIds: string[];
  characterIds: string[];
  propIds: string[];
  duration: number;
  continuity: boolean;
  story: string;
  beatIds?: string[];
  camera: string;
  prompt?: string;
  videoPrompt?: string;
  startFramePrompt?: string;
  endFramePrompt?: string;
  subshots?: AutoSubshot[];
  dialogueSegments?: AutoDialogueSegment[];
  status: ShotStatus;
  videoUrl: string;
  finalVideoUrl?: string;
  audioUrl?: string;
  audioTaskId?: string;
  audioStatus?: "processing" | "ready" | "failed";
  lipSyncStatus?: "processing" | "ready" | "skipped" | "failed";
  audioError?: string;
  audioVariants?: Record<string, AutoAudioVariant>;
  takes?: Take[];
  takeId?: string;
  review?: ShotReview;
  sceneState?: ShotState;
  directorFrame?: { url: string; note: string };
  lastFrameUrl?: string;
  lastFrameSourceUrl?: string;
  videoNodeId?: string;
  error: string;
  taskId?: string;
  provider?: ModelKey;
  taskStartedAt?: number;
};

export type VideoQueueInfo = {
  position: number | null;
  ahead: number | null;
  total: number;
  isRunning: boolean;
};

export type GeneratedStoryboardShot = {
  scriptSceneId?: string;
  sceneNo?: string;
  shotIndex?: number;
  shotCount?: number;
  sceneName?: string;
  time?: string;
  sourceText?: string;
  characterNames?: string[];
  durationSec?: number;
  prompt?: string;
  beatIds?: string[];
  subshots?: AutoSubshot[];
  dialogueSegments?: AutoDialogueSegment[];
  imagePrompt?: string;
  videoPrompt?: string;
  scriptLine?: string;
  cameraNote?: string;
  shotType?: string;
  angle?: string;
  movement?: string;
  lens?: string;
};

export type StudioProject = {
  videoBatch?: VideoBatch;
  id: string;
  title: string;
  sourceScript: string;
  script: string;
  characters: Character[];
  scenes: Scene[];
  props: Prop[];
  shots: Shot[];
  analysisTask?: PendingAnalysisTask;
  model: ModelKey;
  languageModel: LanguageModelKey;
  ratio: string;
  autoDownload: boolean;
  inheritPreviousShot: boolean;
  audioProcessingEnabled: boolean;
  audioLanguage: string;
  visualMode: "live-action" | "anime";
  h3Quality: H3Quality;
  h3WorkflowProfile: H3WorkflowProfile;
  autoDLQuality: AutoDLQuality;
  scriptFontSize: ScriptFontSize;
  updatedAt: string;
};
