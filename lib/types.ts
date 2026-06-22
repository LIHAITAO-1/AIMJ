// 漫剧项目
export interface Drama {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  userId: string;
  coverUrl?: string;
  // 当前选中的章节/剧本 id（用于续写时人物一致性）
  currentChapterId?: string;

  // 短剧项目元信息（用于项目创建弹窗）
  aspectRatio?: "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
  genre?: string; // 如：通用/言情/悬疑...
  artStyleCategory?: string; // 3D动画/动漫风格/可爱Q版/插画艺术/都市言情/写实风格
  artStylePresetId?: string; // 具体预设
  artStylePrompt?: string; // 该项目统一风格提示词
}

// 章节（对应小说一章 → 一个漫剧剧本）
export interface Chapter {
  id: string;
  dramaId: string;
  title: string;
  sourceText: string; // 原始小说文本
  script: string;     // 生成的剧本 2000-5000 字
  createdAt: string;
  updatedAt: string;
}

// 人物（同一漫剧内全局一致）
export interface Character {
  id: string;
  dramaId: string;
  name: string;           // 剧本中的命名
  description: string;    // 外貌/性格描述，用于生成与一致性
  styleId: string;       // 漫画风格 id
  images: CharacterImage[];
  voiceId?: string;      // 关联音色 id
  ageGroup?: string;
  gender?: string;
  personaSummary?: string;
  backstory?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterImage {
  id: string;
  type: 'avatar' | 'full' | 'costume' | 'expression';
  url: string;           // base64 或 blob URL
  prompt?: string;
  createdAt: string;
}

// 场景（同一场景保持一致性）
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

// 音色（人物专属，保持一致）
export interface Voice {
  id: string;
  dramaId: string;
  characterId: string;
  name: string;
  audioSampleUrl?: string;  // 本地或服务端 URL
  providerId?: string;      // 若使用 TTS 服务
  createdAt: string;
  updatedAt: string;
}

// 运镜/分镜（剧本 → 镜头列表 → 视频）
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
  audioUrl?: string;   // 该镜头配音/旁白
  videoFragmentUrl?: string;
  createdAt: string;
  updatedAt: string;
}

/** 镜头视频离线缓存（IndexedDB Blob，同设备长期可用；m3u8 流不缓存） */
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

// 漫画风格
export interface ComicStyle {
  id: string;
  name: string;
  description: string;
  promptPrefix: string;  // 用于图像生成的风格前缀
}

// 用户账户（本地存储）
export interface User {
  id: string;
  username: string;
  passwordHash: string;  // 简单 hash，生产应走服务端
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
  isAdmin: boolean;
  status: "active" | "disabled";
  pointsBalance: number;
  totalRechargedCents: number;
  totalBonusPoints: number;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type PaymentProvider = 'alipay' | 'wechat';
export type PaymentOrderStatus = 'pending' | 'paid' | 'cancelled';
export type PointTransactionType = 'recharge' | 'spend' | 'adjustment' | 'refund';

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
  tierId: string;
  provider: PaymentProvider;
  amountCents: number;
  basePoints: number;
  bonusPoints: number;
  totalPoints: number;
  status: PaymentOrderStatus;
  createdAt: string;
  updatedAt: string;
  paidAt?: string;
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

// 管理员：大模型选型
export interface LLMConfig {
  id: string;
  name: string;
  provider: 'openai' | 'azure' | 'local' | 'custom';
  apiKey?: string;
  baseUrl?: string;
  model: string;
  usage: ('script' | 'image' | 'audio' | 'video' | 'all')[];
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}
