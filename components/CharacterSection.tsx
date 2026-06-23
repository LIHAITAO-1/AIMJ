"use client";

import { useState, useEffect } from "react";
import { db } from "@/lib/db";
import type { Character, ComicStyle } from "@/lib/types";
import { createId } from "@/lib/id";

interface Props {
  dramaId: string;
  scriptText: string; // 用于从剧本中识别人物名并保持一致性
}

export default function CharacterSection({ dramaId, scriptText }: Props) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [styles, setStyles] = useState<ComicStyle[]>([]);
  const [selectedStyleId, setSelectedStyleId] = useState("");
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);

  useEffect(() => {
    db.characters.where("dramaId").equals(dramaId).toArray().then(setCharacters);
    db.comicStyles.toArray().then((list) => {
      setStyles(list);
      if (list.length && !selectedStyleId) setSelectedStyleId(list[0].id);
    });
  }, [dramaId, selectedStyleId]);

  async function addCharacter() {
    const name = prompt("输入人物名称（与剧本中一致）");
    if (!name?.trim()) return;
    const existing = characters.find((c) => c.name === name.trim());
    if (existing) {
      alert("该人物已存在");
      return;
    }
    const id = createId();
    const now = new Date().toISOString();
    const styleId = selectedStyleId || styles[0]?.id || "";
    const char: Character = {
      id,
      dramaId,
      name: name.trim(),
      description: "",
      styleId,
      images: [],
      createdAt: now,
      updatedAt: now,
    };
    await db.characters.add(char);
    setCharacters((prev) => [...prev, char]);
  }

  async function updateDesc(id: string, description: string) {
    await db.characters.update(id, { description, updatedAt: new Date().toISOString() });
    setCharacters((prev) => prev.map((c) => (c.id === id ? { ...c, description } : c)));
  }

  async function addImage(charId: string, type: Character["images"][0]["type"]) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      setUploadingFor(charId);
      try {
        const reader = new FileReader();
        reader.onload = async () => {
          const url = reader.result as string;
          const img = {
            id: createId(),
            type,
            url,
            createdAt: new Date().toISOString(),
          };
          const c = characters.find((x) => x.id === charId);
          if (!c) return;
          const images = [...c.images, img];
          await db.characters.update(charId, { images, updatedAt: new Date().toISOString() });
          setCharacters((prev) => prev.map((x) => (x.id === charId ? { ...x, images } : x)));
        };
        reader.readAsDataURL(file);
      } finally {
        setUploadingFor(null);
      }
    };
    input.click();
  }

  async function generateImage(charId: string, type: Character["images"][0]["type"]) {
    // 占位：调用配置的图像大模型，根据 description + style 生成，保持一致性
    alert("图像生成将接入管理员配置的模型，当前为占位。可先上传本地图片。");
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h3 className="mb-2 font-medium text-stage-accent">漫画风格</h3>
        <select
          className="input max-w-xs"
          value={selectedStyleId}
          onChange={(e) => setSelectedStyleId(e.target.value)}
        >
          {styles.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>
      <div className="card">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-medium text-stage-accent">人物形象（多视角、一致性）</h3>
          <button type="button" onClick={addCharacter} className="btn-secondary text-sm">
            添加人物
          </button>
        </div>
        <p className="mb-3 text-sm text-stage-muted">
          新章节中已有的人物将自动复用形象；没有则在此添加并生成/上传头像、全身、衣着等。
        </p>
        <div className="space-y-4">
          {characters.map((c) => (
            <div key={c.id} className="rounded-lg border border-stage-border bg-stage-bg p-3">
              <div className="font-medium text-white">{c.name}</div>
              <textarea
                className="input mt-1 min-h-[60px] text-sm"
                placeholder="外貌/性格描述，用于生成与一致性…"
                value={c.description}
                onChange={(e) => updateDesc(c.id, e.target.value)}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {(["avatar", "full", "costume", "expression"] as const).map((type) => (
                  <div key={type} className="flex flex-col items-center gap-1">
                    <span className="text-xs text-stage-muted">
                      {type === "avatar" ? "头像" : type === "full" ? "全身" : type === "costume" ? "衣着" : "表情"}
                    </span>
                    {c.images.find((i) => i.type === type) ? (
                      <img
                        src={c.images.find((i) => i.type === type)!.url}
                        alt=""
                        className="h-16 w-16 rounded object-cover"
                      />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded border border-dashed border-stage-border text-stage-muted">
                        +
                      </div>
                    )}
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className="text-xs text-stage-accent hover:underline"
                        onClick={() => addImage(c.id, type)}
                        disabled={uploadingFor === c.id}
                      >
                        上传
                      </button>
                      <button
                        type="button"
                        className="text-xs text-stage-accent hover:underline"
                        onClick={() => generateImage(c.id, type)}
                      >
                        生成
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
