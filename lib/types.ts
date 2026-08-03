export interface Drama {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
  coverUrl?: string;
  currentChapterId?: string;
  aspectRatio?: "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
  genre?: string;
  artStyleCategory?: string;
  artStylePresetId?: string;
  artStylePrompt?: string;
}

export interface Chapter {
  id: string;
  dramaId: string;
  title: string;
  sourceText: string;
  script: string;
  createdAt: string;
  updatedAt: string;
}

export interface Character {
  id: string;
  dramaId: string;
  name: string;
  description: string;
  styleId: string;
  images: CharacterImage[];
  voiceId?: string;
  ageGroup?: string;
  gender?: string;
  personaSummary?: string;
  backstory?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterImage {
  id: string;
  type: "avatar" | "full" | "costume" | "expression";
  url: string;
  prompt?: string;
  createdAt: string;
}

export interface Scene {
  id: string;
  dramaId: string;
  chapterId: string;
  name: string;
  description: string;
  imageUrl?: string;
  prompt?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Voice {
  id: string;
  dramaId: string;
  characterId: string;
  name: string;
  audioSampleUrl?: string;
  providerId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Shot {
  id: string;
  chapterId: string;
  order: number;
  sceneId: string;
  characterIds: string[];
  scriptLine: string;
  narration?: string;
  durationMs: number;
  cameraNote?: string;
  audioUrl?: string;
  videoFragmentUrl?: string;
  videoTask?: ShotVideoTask;
  createdAt: string;
  updatedAt: string;
}

export interface ShotVideoTask {
  taskId: string;
  provider: "jimeng" | "minimax" | "minimax-h3" | "seedance";
  mode: "text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera";
  resolution: "720p" | "768p" | "1080p";
  startedAt: string;
}

export interface ShotVideoCache {
  shotId: string;
  remoteUrl: string;
  mime: string;
  blob: Blob;
  savedAt: string;
}

export interface Work {
  id: string;
  dramaId: string;
  chapterId: string;
  title: string;
  videoUrl: string;
  durationSec: number;
  clipCount: number;
  status: "done" | "processing" | "failed";
  createdAt: string;
  updatedAt: string;
}

export interface ComicStyle {
  id: string;
  name: string;
  description: string;
  promptPrefix: string;
}

export interface User {
  id: string;
  username: string;
  email?: string;
  passwordHash?: string;
  isAdmin: boolean;
  status?: "active" | "disabled";
  pointsBalance?: number;
  totalRechargedCents?: number;
  totalBonusPoints?: number;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemberProfile {
  id: string;
  username: string;
  email?: string;
  isAdmin: boolean;
  status: "active" | "disabled";
  pointsBalance: number;
  totalRechargedCents: number;
  totalBonusPoints: number;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentProvider = "alipay" | "wechat";
export type PaymentOrderStatus = "pending" | "submitted" | "paid" | "cancelled";
export type PointTransactionType = "recharge" | "spend" | "adjustment" | "refund";

export interface RechargeTier {
  id: string;
  amountYuan: number;
  amountCents: number;
  basePoints: number;
  bonusPoints: number;
  totalPoints: number;
  discountLabel: string;
  badge?: string;
}

export interface PaymentOrder {
  id: string;
  userId: string;
  userEmail?: string;
  tierId: string;
  provider: PaymentProvider;
  amountCents: number;
  basePoints: number;
  bonusPoints: number;
  totalPoints: number;
  status: PaymentOrderStatus;
  qrImageUrl?: string;
  receiptNote?: string;
  submittedAt?: string;
  paidAt?: string;
  confirmedByAdminId?: string;
  confirmedByAdminEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PointTransaction {
  id: string;
  userId: string;
  type: PointTransactionType;
  points: number;
  balanceAfter: number;
  title: string;
  note?: string;
  paymentOrderId?: string;
  createdAt: string;
}

export interface LLMConfig {
  id: string;
  name: string;
  provider: "openai" | "azure" | "local" | "custom";
  apiKey?: string;
  baseUrl?: string;
  model: string;
  usage: ("script" | "image" | "audio" | "video" | "all")[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}
