import Dexie, { type Table } from 'dexie';
import type {
  Drama,
  Chapter,
  Character,
  Scene,
  Voice,
  Shot,
  ShotVideoCache,
  ComicStyle,
  User,
  LLMConfig,
  Work,
  PaymentOrder,
  PointTransaction,
} from './types';

export class AppDB extends Dexie {
  dramas!: Table<Drama>;
  chapters!: Table<Chapter>;
  characters!: Table<Character>;
  scenes!: Table<Scene>;
  voices!: Table<Voice>;
  shots!: Table<Shot>;
  shotVideoCaches!: Table<ShotVideoCache>;
  works!: Table<Work>;
  comicStyles!: Table<ComicStyle>;
  users!: Table<User>;
  llmConfigs!: Table<LLMConfig>;
  paymentOrders!: Table<PaymentOrder>;
  pointTransactions!: Table<PointTransaction>;

  constructor() {
    super('AIMJ_Manju_DB');
    this.version(1).stores({
      dramas: 'id, userId, createdAt, updatedAt',
      chapters: 'id, dramaId, createdAt, updatedAt',
      characters: 'id, dramaId, name, createdAt, updatedAt',
      scenes: 'id, dramaId, chapterId, createdAt, updatedAt',
      voices: 'id, dramaId, characterId, createdAt, updatedAt',
      shots: 'id, chapterId, order, createdAt, updatedAt',
      comicStyles: 'id',
      users: 'id, username',
      llmConfigs: 'id, usage, isDefault',
    });
    this.version(2).stores({
      dramas: 'id, userId, createdAt, updatedAt',
      chapters: 'id, dramaId, createdAt, updatedAt',
      characters: 'id, dramaId, name, createdAt, updatedAt',
      scenes: 'id, dramaId, chapterId, createdAt, updatedAt',
      voices: 'id, dramaId, characterId, createdAt, updatedAt',
      shots: 'id, chapterId, order, createdAt, updatedAt',
      works: 'id, dramaId, chapterId, createdAt, updatedAt',
      comicStyles: 'id',
      users: 'id, username',
      llmConfigs: 'id, usage, isDefault',
    });
    this.version(3).stores({
      dramas: 'id, userId, createdAt, updatedAt',
      chapters: 'id, dramaId, createdAt, updatedAt',
      characters: 'id, dramaId, name, createdAt, updatedAt',
      scenes: 'id, dramaId, chapterId, createdAt, updatedAt',
      voices: 'id, dramaId, characterId, createdAt, updatedAt',
      shots: 'id, chapterId, order, createdAt, updatedAt',
      shotVideoCaches: 'shotId, savedAt',
      works: 'id, dramaId, chapterId, createdAt, updatedAt',
      comicStyles: 'id',
      users: 'id, username',
      llmConfigs: 'id, usage, isDefault',
    });
    this.version(4).stores({
      dramas: 'id, userId, createdAt, updatedAt',
      chapters: 'id, dramaId, createdAt, updatedAt',
      characters: 'id, dramaId, name, createdAt, updatedAt',
      scenes: 'id, dramaId, chapterId, createdAt, updatedAt',
      voices: 'id, dramaId, characterId, createdAt, updatedAt',
      shots: 'id, chapterId, order, createdAt, updatedAt',
      shotVideoCaches: 'shotId, savedAt',
      works: 'id, dramaId, chapterId, createdAt, updatedAt',
      comicStyles: 'id',
      users: 'id, username',
      llmConfigs: 'id, usage, isDefault',
      paymentOrders: 'id, userId, status, provider, createdAt',
      pointTransactions: 'id, userId, type, createdAt',
    });
  }
}

export const db = new AppDB();

// 默认漫画风格
export const defaultComicStyles: Omit<ComicStyle, 'id'>[] = [
  { name: '日系少女漫画', description: '大眼睛、柔线、校园/恋爱感', promptPrefix: 'Japanese shoujo manga style, big eyes, soft lines, romantic' },
  { name: '国风古装', description: '水墨/工笔、古风服饰', promptPrefix: 'Chinese traditional ink painting and gongbi style, ancient costume' },
  { name: '美漫超级英雄', description: '硬朗线条、强对比', promptPrefix: 'American comic book style, bold lines, superhero' },
  { name: '韩系条漫', description: '干净线条、现代感', promptPrefix: 'Korean webtoon style, clean lines, modern' },
  { name: '赛博朋克', description: '霓虹、机械、未来', promptPrefix: 'Cyberpunk style, neon, mechanical, futuristic' },
];
