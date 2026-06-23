"use client";

import { useState, useEffect } from "react";
import { db } from "@/lib/db";
import type { Character, Voice } from "@/lib/types";
import { createId } from "@/lib/id";

interface Props {
  dramaId: string;
}

export default function VoiceSection({ dramaId }: Props) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [voices, setVoices] = useState<Voice[]>([]);

  useEffect(() => {
    db.characters.where("dramaId").equals(dramaId).toArray().then(setCharacters);
    db.voices.where("dramaId").equals(dramaId).toArray().then(setVoices);
  }, [dramaId]);

  async function createVoice(characterId: string) {
    const char = characters.find((c) => c.id === characterId);
    if (!char) return;
    const existing = voices.find((v) => v.characterId === characterId);
    if (existing) return;
    const id = createId();
    const now = new Date().toISOString();
    const voice: Voice = {
      id,
      dramaId,
      characterId,
      name: char.name,
      createdAt: now,
      updatedAt: now,
    };
    await db.voices.add(voice);
    await db.characters.update(characterId, { voiceId: id, updatedAt: now });
    setVoices((prev) => [...prev, voice]);
    setCharacters((prev) =>
      prev.map((c) => (c.id === characterId ? { ...c, voiceId: id } : c))
    );
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h3 className="mb-2 font-medium text-stage-accent">人物音色（专属且一致）</h3>
        <p className="mb-3 text-sm text-stage-muted">
          为每位人物生成或绑定专属音色，同一人物在所有章节中保持音色一致。
        </p>
        <div className="space-y-2">
          {characters.map((c) => {
            const voice = voices.find((v) => v.characterId === c.id);
            return (
              <div key={c.id} className="flex items-center justify-between rounded border border-stage-border bg-stage-bg p-2">
                <span className="text-white">{c.name}</span>
                {voice ? (
                  <span className="text-sm text-stage-muted">已配置音色</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => createVoice(c.id)}
                    className="btn-secondary text-sm"
                  >
                    生成/配置音色
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
