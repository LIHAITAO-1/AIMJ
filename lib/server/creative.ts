import { Pool } from "pg";
import type { Chapter, Character, CharacterImage, Drama, Scene, Shot, Voice, Work } from "@/lib/types";
import type { CreativeSnapshot } from "@/lib/creative-local";

type DramaRow = {
  id: string;
  user_id: string;
  title: string;
  cover_url: string | null;
  current_chapter_id: string | null;
  aspect_ratio: Drama["aspectRatio"] | null;
  genre: string | null;
  art_style_category: string | null;
  art_style_preset_id: string | null;
  art_style_prompt: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type ChapterRow = {
  id: string;
  drama_id: string;
  title: string;
  source_text: string;
  script: string;
  created_at: Date | string;
  updated_at: Date | string;
};

type CharacterRow = {
  id: string;
  drama_id: string;
  name: string;
  description: string;
  style_id: string;
  voice_id: string | null;
  age_group: string | null;
  gender: string | null;
  persona_summary: string | null;
  backstory: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type CharacterImageRow = {
  id: string;
  character_id: string;
  type: CharacterImage["type"];
  url: string;
  prompt: string | null;
  created_at: Date | string;
};

type SceneRow = {
  id: string;
  drama_id: string;
  chapter_id: string;
  name: string;
  description: string;
  image_url: string | null;
  prompt: string | null;
  tags_json: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type VoiceRow = {
  id: string;
  drama_id: string;
  character_id: string;
  name: string;
  audio_sample_url: string | null;
  provider_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type ShotRow = {
  id: string;
  chapter_id: string;
  order_index: number;
  scene_id: string;
  character_ids_json: string;
  script_line: string;
  narration: string | null;
  duration_ms: number;
  camera_note: string | null;
  audio_url: string | null;
  video_fragment_url: string | null;
  video_task_json: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type WorkRow = {
  id: string;
  drama_id: string;
  chapter_id: string;
  title: string;
  video_url: string;
  duration_sec: number;
  clip_count: number;
  status: Work["status"];
  created_at: Date | string;
  updated_at: Date | string;
};

let creativeSchemaReady: Promise<void> | null = null;

export async function ensureCreativeSchema(pool: Pool): Promise<void> {
  if (!creativeSchemaReady) {
    creativeSchemaReady = pool
      .query(`
        create table if not exists dramas (
          id text primary key,
          user_id text not null references members(id) on delete cascade,
          title text not null,
          cover_url text,
          current_chapter_id text,
          aspect_ratio text,
          genre text,
          art_style_category text,
          art_style_preset_id text,
          art_style_prompt text,
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists dramas_user_idx on dramas(user_id, updated_at desc);

        create table if not exists chapters (
          id text primary key,
          drama_id text not null references dramas(id) on delete cascade,
          title text not null,
          source_text text not null default '',
          script text not null default '',
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists chapters_drama_idx on chapters(drama_id, created_at asc);

        create table if not exists characters (
          id text primary key,
          drama_id text not null references dramas(id) on delete cascade,
          name text not null,
          description text not null default '',
          style_id text not null default '',
          voice_id text,
          age_group text,
          gender text,
          persona_summary text,
          backstory text,
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists characters_drama_idx on characters(drama_id, created_at asc);

        create table if not exists character_images (
          id text primary key,
          character_id text not null references characters(id) on delete cascade,
          type text not null,
          url text not null,
          prompt text,
          created_at timestamptz not null default now()
        );
        create index if not exists character_images_character_idx on character_images(character_id, created_at asc);

        create table if not exists scenes (
          id text primary key,
          drama_id text not null references dramas(id) on delete cascade,
          chapter_id text not null references chapters(id) on delete cascade,
          name text not null,
          description text not null default '',
          image_url text,
          prompt text,
          tags_json text,
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists scenes_drama_idx on scenes(drama_id, created_at asc);
        create index if not exists scenes_chapter_idx on scenes(chapter_id, created_at asc);

        create table if not exists voices (
          id text primary key,
          drama_id text not null references dramas(id) on delete cascade,
          character_id text not null references characters(id) on delete cascade,
          name text not null,
          audio_sample_url text,
          provider_id text,
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists voices_drama_idx on voices(drama_id, created_at asc);

        create table if not exists shots (
          id text primary key,
          chapter_id text not null references chapters(id) on delete cascade,
          order_index integer not null default 0,
          scene_id text not null default '',
          character_ids_json text not null default '[]',
          script_line text not null default '',
          narration text,
          duration_ms integer not null default 0,
          camera_note text,
          audio_url text,
          video_fragment_url text,
          video_task_json text,
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists shots_chapter_idx on shots(chapter_id, order_index asc, created_at asc);

        alter table shots add column if not exists video_task_json text;

        create table if not exists works (
          id text primary key,
          drama_id text not null references dramas(id) on delete cascade,
          chapter_id text not null references chapters(id) on delete cascade,
          title text not null,
          video_url text not null,
          duration_sec integer not null default 0,
          clip_count integer not null default 0,
          status text not null default 'done',
          created_at timestamptz not null default now(),
          updated_at timestamptz not null default now()
        );
        create index if not exists works_drama_idx on works(drama_id, created_at asc);
        create index if not exists works_chapter_idx on works(chapter_id, created_at asc);
      `)
      .then(() => undefined);
  }
  return creativeSchemaReady;
}

export async function getCreativeSnapshot(pool: Pool, userId: string): Promise<CreativeSnapshot> {
  await ensureCreativeSchema(pool);

  const dramasResult = await pool.query<DramaRow>("select * from dramas where user_id = $1 order by updated_at desc", [userId]);
  const dramas = dramasResult.rows.map(toDrama);
  const dramaIds = dramas.map((item) => item.id);
  if (!dramaIds.length) {
    return { dramas: [], chapters: [], characters: [], scenes: [], voices: [], shots: [], works: [] };
  }

  const [chaptersResult, charactersResult, scenesResult, voicesResult, worksResult] = await Promise.all([
    pool.query<ChapterRow>("select * from chapters where drama_id = any($1) order by created_at asc", [dramaIds]),
    pool.query<CharacterRow>("select * from characters where drama_id = any($1) order by created_at asc", [dramaIds]),
    pool.query<SceneRow>("select * from scenes where drama_id = any($1) order by created_at asc", [dramaIds]),
    pool.query<VoiceRow>("select * from voices where drama_id = any($1) order by created_at asc", [dramaIds]),
    pool.query<WorkRow>("select * from works where drama_id = any($1) order by created_at asc", [dramaIds]),
  ]);

  const characterRows = charactersResult.rows;
  const characterIds = characterRows.map((item) => item.id);
  const chapterRows = chaptersResult.rows;
  const chapterIds = chapterRows.map((item) => item.id);

  const [characterImagesResult, shotsResult] = await Promise.all([
    characterIds.length
      ? pool.query<CharacterImageRow>("select * from character_images where character_id = any($1) order by created_at asc", [characterIds])
      : Promise.resolve({ rows: [] as CharacterImageRow[] }),
    chapterIds.length
      ? pool.query<ShotRow>("select * from shots where chapter_id = any($1) order by order_index asc, created_at asc", [chapterIds])
      : Promise.resolve({ rows: [] as ShotRow[] }),
  ]);

  const imagesByCharacter = new Map<string, CharacterImage[]>();
  for (const row of characterImagesResult.rows) {
    const list = imagesByCharacter.get(row.character_id) || [];
    list.push(toCharacterImage(row));
    imagesByCharacter.set(row.character_id, list);
  }

  return {
    dramas,
    chapters: chapterRows.map(toChapter),
    characters: characterRows.map((item) => toCharacter(item, imagesByCharacter.get(item.id) || [])),
    scenes: scenesResult.rows.map(toScene),
    voices: voicesResult.rows.map(toVoice),
    shots: shotsResult.rows.map(toShot),
    works: worksResult.rows.map(toWork),
  };
}

export async function applyCreativeSnapshot(
  pool: Pool,
  userId: string,
  snapshot: CreativeSnapshot,
  options?: { replaceExisting?: boolean },
): Promise<void> {
  await ensureCreativeSchema(pool);
  const existingSnapshot = options?.replaceExisting ? await getCreativeSnapshot(pool, userId) : null;

  const client = await pool.connect();
  try {
    await client.query("begin");

    if (existingSnapshot) {
      const dramaIds = existingSnapshot.dramas.map((item) => item.id);
      const chapterIds = existingSnapshot.chapters.map((item) => item.id);
      const characterIds = existingSnapshot.characters.map((item) => item.id);
      if (characterIds.length) {
        await client.query("delete from character_images where character_id = any($1)", [characterIds]);
      }
      if (chapterIds.length) {
        await client.query("delete from shots where chapter_id = any($1)", [chapterIds]);
        await client.query("delete from scenes where chapter_id = any($1)", [chapterIds]);
        await client.query("delete from works where chapter_id = any($1)", [chapterIds]);
      }
      if (dramaIds.length) {
        await client.query("delete from voices where drama_id = any($1)", [dramaIds]);
        await client.query("delete from characters where drama_id = any($1)", [dramaIds]);
        await client.query("delete from chapters where drama_id = any($1)", [dramaIds]);
        await client.query("delete from dramas where id = any($1)", [dramaIds]);
      }
    }

    for (const drama of snapshot.dramas) {
      await client.query(
        `
          insert into dramas (
            id, user_id, title, cover_url, current_chapter_id, aspect_ratio, genre, art_style_category, art_style_preset_id, art_style_prompt, created_at, updated_at
          )
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          on conflict (id) do update set
            user_id = excluded.user_id,
            title = excluded.title,
            cover_url = excluded.cover_url,
            current_chapter_id = excluded.current_chapter_id,
            aspect_ratio = excluded.aspect_ratio,
            genre = excluded.genre,
            art_style_category = excluded.art_style_category,
            art_style_preset_id = excluded.art_style_preset_id,
            art_style_prompt = excluded.art_style_prompt,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [
          drama.id,
          userId,
          drama.title,
          drama.coverUrl || null,
          drama.currentChapterId || null,
          drama.aspectRatio || null,
          drama.genre || null,
          drama.artStyleCategory || null,
          drama.artStylePresetId || null,
          drama.artStylePrompt || null,
          drama.createdAt,
          drama.updatedAt,
        ],
      );
    }

    for (const chapter of snapshot.chapters) {
      await client.query(
        `
          insert into chapters (id, drama_id, title, source_text, script, created_at, updated_at)
          values ($1,$2,$3,$4,$5,$6,$7)
          on conflict (id) do update set
            drama_id = excluded.drama_id,
            title = excluded.title,
            source_text = excluded.source_text,
            script = excluded.script,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [chapter.id, chapter.dramaId, chapter.title, chapter.sourceText, chapter.script, chapter.createdAt, chapter.updatedAt],
      );
    }

    for (const character of snapshot.characters) {
      await client.query(
        `
          insert into characters (
            id, drama_id, name, description, style_id, voice_id, age_group, gender, persona_summary, backstory, created_at, updated_at
          )
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          on conflict (id) do update set
            drama_id = excluded.drama_id,
            name = excluded.name,
            description = excluded.description,
            style_id = excluded.style_id,
            voice_id = excluded.voice_id,
            age_group = excluded.age_group,
            gender = excluded.gender,
            persona_summary = excluded.persona_summary,
            backstory = excluded.backstory,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [
          character.id,
          character.dramaId,
          character.name,
          character.description,
          character.styleId,
          character.voiceId || null,
          character.ageGroup || null,
          character.gender || null,
          character.personaSummary || null,
          character.backstory || null,
          character.createdAt,
          character.updatedAt,
        ],
      );
      await client.query("delete from character_images where character_id = $1", [character.id]);
      for (const image of character.images) {
        await client.query(
          `
            insert into character_images (id, character_id, type, url, prompt, created_at)
            values ($1,$2,$3,$4,$5,$6)
            on conflict (id) do update set
              character_id = excluded.character_id,
              type = excluded.type,
              url = excluded.url,
              prompt = excluded.prompt,
              created_at = excluded.created_at
          `,
          [image.id, character.id, image.type, image.url, image.prompt || null, image.createdAt],
        );
      }
    }

    for (const scene of snapshot.scenes) {
      await client.query(
        `
          insert into scenes (id, drama_id, chapter_id, name, description, image_url, prompt, tags_json, created_at, updated_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          on conflict (id) do update set
            drama_id = excluded.drama_id,
            chapter_id = excluded.chapter_id,
            name = excluded.name,
            description = excluded.description,
            image_url = excluded.image_url,
            prompt = excluded.prompt,
            tags_json = excluded.tags_json,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [
          scene.id,
          scene.dramaId,
          scene.chapterId,
          scene.name,
          scene.description,
          scene.imageUrl || null,
          scene.prompt || null,
          scene.tags?.length ? JSON.stringify(scene.tags) : null,
          scene.createdAt,
          scene.updatedAt,
        ],
      );
    }

    for (const voice of snapshot.voices) {
      await client.query(
        `
          insert into voices (id, drama_id, character_id, name, audio_sample_url, provider_id, created_at, updated_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8)
          on conflict (id) do update set
            drama_id = excluded.drama_id,
            character_id = excluded.character_id,
            name = excluded.name,
            audio_sample_url = excluded.audio_sample_url,
            provider_id = excluded.provider_id,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [
          voice.id,
          voice.dramaId,
          voice.characterId,
          voice.name,
          voice.audioSampleUrl || null,
          voice.providerId || null,
          voice.createdAt,
          voice.updatedAt,
        ],
      );
    }

    for (const shot of snapshot.shots) {
      await client.query(
        `
          insert into shots (
            id, chapter_id, order_index, scene_id, character_ids_json, script_line, narration, duration_ms, camera_note, audio_url, video_fragment_url, video_task_json, created_at, updated_at
          )
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          on conflict (id) do update set
            chapter_id = excluded.chapter_id,
            order_index = excluded.order_index,
            scene_id = excluded.scene_id,
            character_ids_json = excluded.character_ids_json,
            script_line = excluded.script_line,
            narration = excluded.narration,
            duration_ms = excluded.duration_ms,
            camera_note = excluded.camera_note,
            audio_url = excluded.audio_url,
            video_fragment_url = excluded.video_fragment_url,
            video_task_json = excluded.video_task_json,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [
          shot.id,
          shot.chapterId,
          shot.order,
          shot.sceneId,
          JSON.stringify(shot.characterIds || []),
          shot.scriptLine,
          shot.narration || null,
          shot.durationMs,
          shot.cameraNote || null,
          shot.audioUrl || null,
          shot.videoFragmentUrl || null,
          shot.videoTask ? JSON.stringify(shot.videoTask) : null,
          shot.createdAt,
          shot.updatedAt,
        ],
      );
    }

    for (const work of snapshot.works) {
      await client.query(
        `
          insert into works (id, drama_id, chapter_id, title, video_url, duration_sec, clip_count, status, created_at, updated_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          on conflict (id) do update set
            drama_id = excluded.drama_id,
            chapter_id = excluded.chapter_id,
            title = excluded.title,
            video_url = excluded.video_url,
            duration_sec = excluded.duration_sec,
            clip_count = excluded.clip_count,
            status = excluded.status,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at
        `,
        [
          work.id,
          work.dramaId,
          work.chapterId,
          work.title,
          work.videoUrl,
          work.durationSec,
          work.clipCount,
          work.status,
          work.createdAt,
          work.updatedAt,
        ],
      );
    }

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export function mergeCreativeSnapshots(remoteSnapshot: CreativeSnapshot, localSnapshot: CreativeSnapshot): CreativeSnapshot {
  return {
    dramas: mergeList(remoteSnapshot.dramas, localSnapshot.dramas),
    chapters: mergeList(remoteSnapshot.chapters, localSnapshot.chapters),
    characters: mergeCharacterList(remoteSnapshot.characters, localSnapshot.characters),
    scenes: mergeList(remoteSnapshot.scenes, localSnapshot.scenes),
    voices: mergeList(remoteSnapshot.voices, localSnapshot.voices),
    shots: mergeList(remoteSnapshot.shots, localSnapshot.shots),
    works: mergeList(remoteSnapshot.works, localSnapshot.works),
  };
}

function mergeList<T extends { id: string; updatedAt: string }>(remoteItems: T[], localItems: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of [...remoteItems, ...localItems]) {
    const existing = map.get(item.id);
    if (!existing || new Date(item.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
}

function mergeCharacterList(remoteItems: Character[], localItems: Character[]): Character[] {
  const merged = mergeList(remoteItems, localItems);
  const localMap = new Map(localItems.map((item) => [item.id, item]));
  const remoteMap = new Map(remoteItems.map((item) => [item.id, item]));
  return merged.map((item) => {
    const remote = remoteMap.get(item.id);
    const local = localMap.get(item.id);
    const winner = !remote
      ? local
      : !local
        ? remote
        : new Date(local.updatedAt).getTime() >= new Date(remote.updatedAt).getTime()
          ? local
          : remote;
    return winner || item;
  });
}

function toIso(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDrama(row: DramaRow): Drama {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    coverUrl: row.cover_url || undefined,
    currentChapterId: row.current_chapter_id || undefined,
    aspectRatio: row.aspect_ratio || undefined,
    genre: row.genre || undefined,
    artStyleCategory: row.art_style_category || undefined,
    artStylePresetId: row.art_style_preset_id || undefined,
    artStylePrompt: row.art_style_prompt || undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toChapter(row: ChapterRow): Chapter {
  return {
    id: row.id,
    dramaId: row.drama_id,
    title: row.title,
    sourceText: row.source_text,
    script: row.script,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toCharacter(row: CharacterRow, images: CharacterImage[]): Character {
  return {
    id: row.id,
    dramaId: row.drama_id,
    name: row.name,
    description: row.description,
    styleId: row.style_id,
    images,
    voiceId: row.voice_id || undefined,
    ageGroup: row.age_group || undefined,
    gender: row.gender || undefined,
    personaSummary: row.persona_summary || undefined,
    backstory: row.backstory || undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toCharacterImage(row: CharacterImageRow): CharacterImage {
  return {
    id: row.id,
    type: row.type,
    url: row.url,
    prompt: row.prompt || undefined,
    createdAt: toIso(row.created_at),
  };
}

function toScene(row: SceneRow): Scene {
  return {
    id: row.id,
    dramaId: row.drama_id,
    chapterId: row.chapter_id,
    name: row.name,
    description: row.description,
    imageUrl: row.image_url || undefined,
    prompt: row.prompt || undefined,
    tags: row.tags_json ? (JSON.parse(row.tags_json) as string[]) : undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toVoice(row: VoiceRow): Voice {
  return {
    id: row.id,
    dramaId: row.drama_id,
    characterId: row.character_id,
    name: row.name,
    audioSampleUrl: row.audio_sample_url || undefined,
    providerId: row.provider_id || undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toShot(row: ShotRow): Shot {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    order: row.order_index,
    sceneId: row.scene_id,
    characterIds: row.character_ids_json ? (JSON.parse(row.character_ids_json) as string[]) : [],
    scriptLine: row.script_line,
    narration: row.narration || undefined,
    durationMs: row.duration_ms,
    cameraNote: row.camera_note || undefined,
    audioUrl: row.audio_url || undefined,
    videoFragmentUrl: row.video_fragment_url || undefined,
    videoTask: row.video_task_json ? (JSON.parse(row.video_task_json) as Shot["videoTask"]) : undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toWork(row: WorkRow): Work {
  return {
    id: row.id,
    dramaId: row.drama_id,
    chapterId: row.chapter_id,
    title: row.title,
    videoUrl: row.video_url,
    durationSec: row.duration_sec,
    clipCount: row.clip_count,
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}
