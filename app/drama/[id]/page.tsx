"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { db } from "@/lib/db";
import type { Drama, Chapter } from "@/lib/types";
import ScriptSection from "@/components/ScriptSection";
import CharacterSection from "@/components/CharacterSection";
import SceneSection from "@/components/SceneSection";
import VoiceSection from "@/components/VoiceSection";
import VideoSection from "@/components/VideoSection";

const TABS = [
  { id: "script", label: "剧本" },
  { id: "characters", label: "人物" },
  { id: "scenes", label: "场景" },
  { id: "voices", label: "音色" },
  { id: "video", label: "视频" },
] as const;

export default function DramaPage() {
  const params = useParams();
  const id = params.id as string;
  const [drama, setDrama] = useState<Drama | null>(null);
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("script");

  useEffect(() => {
    db.dramas.get(id).then((d) => setDrama(d ?? null));
    db.chapters.where("dramaId").equals(id).toArray().then(setChapters);
  }, [id]);

  useEffect(() => {
    if (!chapter && chapters.length) setChapter(chapters[0]);
    if (!chapters.length) setChapter(null);
  }, [chapters, chapter]);

  async function updateTitle(title: string) {
    if (!drama) return;
    await db.dramas.update(id, { title, updatedAt: new Date().toISOString() });
    setDrama((prev) => (prev ? { ...prev, title } : null));
  }

  if (!drama) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="text-stage-muted">加载中…</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-stage-border bg-stage-panel/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-4">
            <Link href="/" className="text-stage-accent hover:underline">
              ← 返回
            </Link>
            <input
              type="text"
              className="bg-transparent text-lg font-semibold text-white border-none focus:outline-none focus:ring-0 w-48"
              value={drama.title}
              onChange={(e) => updateTitle(e.target.value)}
              onBlur={(e) => updateTitle(e.target.value.trim() || drama.title)}
            />
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 py-4">
        {chapters.length > 0 && (
          <div className="mb-4 flex items-center gap-2">
            <span className="text-stage-muted">章节：</span>
            <select
              className="input max-w-xs"
              value={chapter?.id ?? ""}
              onChange={(e) => {
                const c = chapters.find((x) => x.id === e.target.value);
                setChapter(c ?? null);
              }}
            >
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          </div>
        )}
        <nav className="mb-6 flex gap-2 border-b border-stage-border pb-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                tab === t.id
                  ? "bg-stage-accent text-stage-bg"
                  : "text-stage-muted hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        {tab === "script" && (
          <ScriptSection
            dramaId={id}
            chapter={chapter}
            onChapterChange={(c) => {
              setChapter(c);
              if (c) setChapters((prev) => {
                const i = prev.findIndex((x) => x.id === c.id);
                if (i >= 0) {
                  const next = [...prev];
                  next[i] = c;
                  return next;
                }
                return [c, ...prev];
              });
            }}
          />
        )}
        {tab === "characters" && (
          <CharacterSection dramaId={id} scriptText={chapter?.script ?? ""} />
        )}
        {tab === "scenes" && (
          <SceneSection
            dramaId={id}
            chapterId={chapter?.id ?? null}
            scriptText={chapter?.script ?? ""}
          />
        )}
        {tab === "voices" && <VoiceSection dramaId={id} />}
        {tab === "video" && (
          <VideoSection dramaId={id} chapterId={chapter?.id ?? null} />
        )}
      </div>
    </div>
  );
}
