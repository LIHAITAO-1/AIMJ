"use client";

import { useRef, useState } from "react";

type InputMode = "novel" | "script";

export default function UploadScriptModal({
  open,
  onClose,
  onStartSplit,
  projectTitle,
  genre,
}: {
  open: boolean;
  onClose: () => void;
  onStartSplit: (fullText: string) => Promise<void> | void;
  projectTitle?: string;
  genre?: string;
}) {
  const [mode, setMode] = useState<InputMode>("novel");
  const [novelText, setNovelText] = useState("");
  const [scriptText, setScriptText] = useState("");
  const [generatedScript, setGeneratedScript] = useState("");
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  async function parseFile(file: File) {
    setError("");
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/parse", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "解析失败");
      const nextText = String(data.text || "").trim();
      setNovelText(nextText);
      setGeneratedScript("");
      setMode("novel");
    } catch (err) {
      setError(err instanceof Error ? err.message : "解析失败");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function generateScriptFromNovel() {
    const sourceText = novelText.trim();
    if (!sourceText) return "";
    setError("");
    setGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceText, title: projectTitle, genre }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "剧本生成失败");
      const nextScript = String(data.script || "").trim();
      setGeneratedScript(nextScript);
      return nextScript;
    } catch (err) {
      setError(err instanceof Error ? err.message : "剧本生成失败");
      return "";
    } finally {
      setGenerating(false);
    }
  }

  async function submit() {
    setLoading(true);
    setError("");
    try {
      let fullText = mode === "script" ? scriptText.trim() : generatedScript.trim();
      if (mode === "novel" && !fullText) {
        fullText = await generateScriptFromNovel();
      }
      if (!fullText) return;
      await onStartSplit(fullText);
      setNovelText("");
      setScriptText("");
      setGeneratedScript("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "处理失败");
    } finally {
      setLoading(false);
    }
  }

  const canSubmit =
    mode === "script"
      ? !!scriptText.trim()
      : !!generatedScript.trim() || !!novelText.trim();
  const busy = loading || generating || uploading;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-5xl rounded-2xl border border-[#1a2744] bg-[#070f24] text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1a2744] px-5 py-4">
          <div className="text-lg font-semibold">输入小说生成剧本并自动分集</div>
          <button type="button" className="text-[#93a6cc] hover:text-white" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="p-5">
          <div className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-4 text-sm text-[#93a6cc]">
            可以上传 Word/PDF、直接粘贴小说或故事梗概生成剧本，也可以粘贴已有剧本直接分集。
            <div className="mt-2">
              提示：生成后的剧本会保留“第1集”等分集标记，方便后续自动拆分。
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              data-selected={mode === "novel"}
              className={`rounded-lg border px-3 py-2 text-sm ${
                mode === "novel"
                  ? "border-[#2c6cff] bg-[#12264f] text-white"
                  : "border-[#1a2744] bg-[#070f24] text-[#93a6cc]"
              }`}
              onClick={() => setMode("novel")}
            >
              小说/大纲生成剧本
            </button>
            <button
              type="button"
              data-selected={mode === "script"}
              className={`rounded-lg border px-3 py-2 text-sm ${
                mode === "script"
                  ? "border-[#2c6cff] bg-[#12264f] text-white"
                  : "border-[#1a2744] bg-[#070f24] text-[#93a6cc]"
              }`}
              onClick={() => setMode("script")}
            >
              已有剧本直接分集
            </button>
          </div>

          <div className="mt-4 rounded-xl border border-[#1a2744] bg-[#0a1228] p-4">
            {mode === "novel" ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <div className="mb-2 flex items-center justify-between text-[#93a6cc]">
                    <span className="text-sm">小说内容 / 故事梗概</span>
                    <div className="flex items-center gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".docx,.doc,.pdf"
                        onChange={(e) => {
                          const file = e.currentTarget.files?.[0];
                          if (file) parseFile(file);
                        }}
                        className="hidden"
                      />
                      <button
                        type="button"
                        className="rounded-lg border border-[#39588f] px-3 py-1.5 text-xs text-[#bcd0f5]"
                        disabled={uploading}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {uploading ? "解析中..." : "上传 Word/PDF"}
                      </button>
                    </div>
                  </div>
                  <textarea
                    className="h-[360px] w-full resize-none rounded-xl border border-[#1a2744] bg-[#070f24] p-3 text-sm text-white outline-none focus:border-[#2c6cff]"
                    placeholder="粘贴小说章节、完整故事或一句短剧创意，例如：女主重生后发现前世害她的人就在身边..."
                    value={novelText}
                    onChange={(e) => {
                      setNovelText(e.target.value);
                      setGeneratedScript("");
                    }}
                  />
                  <div className="mt-2 flex items-center justify-between text-xs text-[#6f86b6]">
                    <span>输入越完整，生成的剧本越稳定。</span>
                    <span>{novelText.length}</span>
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-[#93a6cc]">
                    <span className="text-sm">生成后的剧本</span>
                    <button
                      type="button"
                      className="rounded-lg bg-[#12264f] px-3 py-1.5 text-xs text-[#d7e5ff]"
                      disabled={!novelText.trim() || generating}
                      onClick={() => generateScriptFromNovel()}
                    >
                      {generating ? "生成中..." : "生成预览"}
                    </button>
                  </div>
                  <textarea
                    className="h-[360px] w-full resize-none rounded-xl border border-[#1a2744] bg-[#070f24] p-3 text-sm text-white outline-none focus:border-[#2c6cff]"
                    placeholder="点击生成预览后，可在这里继续修改剧本..."
                    value={generatedScript}
                    onChange={(e) => setGeneratedScript(e.target.value)}
                  />
                  <div className="mt-2 flex items-center justify-between text-xs text-[#6f86b6]">
                    <span>可直接编辑生成结果，再开始分集。</span>
                    <span>{generatedScript.length}</span>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-center text-[#93a6cc]">
                  <span className="text-sm">已有剧本内容</span>
                </div>
                <textarea
                  className="h-[360px] w-full resize-none rounded-xl border border-[#1a2744] bg-[#070f24] p-3 text-sm text-white outline-none focus:border-[#2c6cff]"
                  placeholder="请输入或粘贴剧本内容..."
                  value={scriptText}
                  onChange={(e) => setScriptText(e.target.value)}
                />
                <div className="mt-2 flex items-center justify-between text-xs text-[#6f86b6]">
                  <span>建议包含明确集数标记，如“第1集”。</span>
                  <span>{scriptText.length}</span>
                </div>
              </>
            )}
          </div>

          {error && <div className="mt-3 text-sm text-red-400">{error}</div>}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#1a2744] px-5 py-4">
          <button type="button" className="rounded-lg px-4 py-2 text-sm text-[#93a6cc] hover:text-white" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            disabled={!canSubmit || busy}
            className="rounded-lg bg-[#2c6cff] px-4 py-2 text-sm font-medium text-white hover:bg-[#255be0] disabled:opacity-60"
            onClick={submit}
          >
            {loading || generating ? "处理中..." : mode === "novel" ? "生成剧本并分集" : "开始分集"}
          </button>
        </div>
      </div>
    </div>
  );
}

