"use client";

import { useState, useRef, useEffect } from "react";
import { db } from "@/lib/db";
import type { Chapter } from "@/lib/types";

interface Props {
  dramaId: string;
  chapter: Chapter | null;
  onChapterChange: (c: Chapter | null) => void;
}

export default function ScriptSection({ dramaId, chapter, onChapterChange }: Props) {
  const [chapterTitle, setChapterTitle] = useState(chapter?.title ?? "第一章");
  const [sourceText, setSourceText] = useState(chapter?.sourceText ?? "");
  const [script, setScript] = useState(chapter?.script ?? "");
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    setChapterTitle(chapter?.title ?? "第一章");
    setSourceText(chapter?.sourceText ?? "");
    setScript(chapter?.script ?? "");
  }, [chapter?.id, chapter?.title, chapter?.sourceText, chapter?.script]);
  const [generating, setGenerating] = useState(false);
  const [parseError, setParseError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError("");
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/parse", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "解析失败");
      setSourceText(data.text || "");
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "解析失败");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function generateScript() {
    if (!sourceText.trim()) return;
    setGenerating(true);
    try {
      // 占位：实际应调用配置的 LLM API，生成 2000-5000 字剧本
      const mockScript =
        "【场景一】\n\n（室内，日）\n\n旁白：本章故事从一场对话开始……\n\n角色A：你好。\n\n角色B：你好。\n\n（此处为根据原文生成的漫剧剧本，约2000-5000字。正式版本将接入大模型生成。）\n\n【场景二】\n\n（室外，傍晚）\n\n……";
      setScript(mockScript);
    } finally {
      setGenerating(false);
    }
  }

  async function saveChapter() {
    const title = chapterTitle.trim() || "第一章";
    const now = new Date().toISOString();
    if (chapter) {
      await db.chapters.update(chapter.id, {
        sourceText,
        script,
        updatedAt: now,
      });
      onChapterChange({ ...chapter, sourceText, script, updatedAt: now });
    } else {
      const id = crypto.randomUUID();
      await db.chapters.add({
        id,
        dramaId,
        title,
        sourceText,
        script,
        createdAt: now,
        updatedAt: now,
      });
      onChapterChange({
        id,
        dramaId,
        title,
        sourceText,
        script,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h3 className="mb-2 font-medium text-stage-accent">1. 输入原文</h3>
        <div className="mb-2">
          <label className="mb-1 block text-sm text-stage-muted">章节标题</label>
          <input
            type="text"
            className="input max-w-xs"
            value={chapterTitle}
            onChange={(e) => setChapterTitle(e.target.value)}
            placeholder="第一章"
          />
        </div>
        <p className="mb-2 text-sm text-stage-muted">
          上传 Word/PDF 或直接粘贴小说内容，然后生成漫剧剧本（2000-5000 字）。
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".docx,.doc,.pdf"
            onChange={handleFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="btn-secondary"
          >
            {uploading ? "解析中…" : "上传 Word / PDF"}
          </button>
        </div>
        {parseError && <p className="mt-2 text-sm text-red-400">{parseError}</p>}
        <textarea
          className="input mt-2 min-h-[120px] font-mono text-sm"
          placeholder="或在此粘贴小说章节内容…"
          value={sourceText}
          onChange={(e) => setSourceText(e.target.value)}
        />
        <button
          type="button"
          onClick={generateScript}
          disabled={!sourceText.trim() || generating}
          className="btn-primary mt-2"
        >
          {generating ? "生成中…" : "生成漫剧剧本"}
        </button>
      </div>

      <div className="card">
        <h3 className="mb-2 font-medium text-stage-accent">2. 剧本内容（可局部修改）</h3>
        <textarea
          className="input min-h-[280px] font-mono text-sm"
          placeholder="剧本将在此显示，支持直接编辑…"
          value={script}
          onChange={(e) => setScript(e.target.value)}
        />
        <button type="button" onClick={saveChapter} className="btn-primary mt-2">
          保存本章剧本
        </button>
      </div>
    </div>
  );
}
