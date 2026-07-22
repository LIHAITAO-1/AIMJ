import { NextRequest, NextResponse } from "next/server";
import type { CreativeSnapshot } from "@/lib/creative-local";
import { requireSignedInMember } from "@/lib/server/access";
import { applyCreativeSnapshot, getCreativeSnapshot, mergeCreativeSnapshots } from "@/lib/server/creative";
import { getPool } from "@/lib/server/members";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const member = await requireSignedInMember();
  if (member instanceof NextResponse) return member;

  const body = await request.json().catch(() => ({}));
  const localSnapshot = normalizeSnapshot(body.snapshot);
  const hasSyncedBefore = Boolean(body.hasSyncedBefore);
  const authoritative = Boolean(body.authoritative);

  try {
    const pool = getPool();
    const remoteSnapshot = await getCreativeSnapshot(pool, member.id);
    // 删除项目时由本地事务生成完整快照，必须覆盖服务器旧数据，避免已删除项目被合并恢复。
    const nextSnapshot = authoritative || hasSyncedBefore ? localSnapshot : mergeCreativeSnapshots(remoteSnapshot, localSnapshot);
    await applyCreativeSnapshot(pool, member.id, nextSnapshot, { replaceExisting: true });
    const latestSnapshot = await getCreativeSnapshot(pool, member.id);
    return NextResponse.json({ snapshot: latestSnapshot });
  } catch (error) {
    console.error("Creative sync failed:", error);
    return NextResponse.json({ error: "创作数据同步失败，请稍后重试。" }, { status: 500 });
  }
}

function normalizeSnapshot(input: unknown): CreativeSnapshot {
  const value = typeof input === "object" && input ? (input as Record<string, unknown>) : {};
  return {
    dramas: Array.isArray(value.dramas) ? (value.dramas as CreativeSnapshot["dramas"]) : [],
    chapters: Array.isArray(value.chapters) ? (value.chapters as CreativeSnapshot["chapters"]) : [],
    characters: Array.isArray(value.characters) ? (value.characters as CreativeSnapshot["characters"]) : [],
    scenes: Array.isArray(value.scenes) ? (value.scenes as CreativeSnapshot["scenes"]) : [],
    voices: Array.isArray(value.voices) ? (value.voices as CreativeSnapshot["voices"]) : [],
    shots: Array.isArray(value.shots) ? (value.shots as CreativeSnapshot["shots"]) : [],
    works: Array.isArray(value.works) ? (value.works as CreativeSnapshot["works"]) : [],
  };
}
