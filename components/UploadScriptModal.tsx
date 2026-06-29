"use client";

import { useRef, useState } from "react";
import { emitAccountBalanceChanged } from "@/lib/account-events";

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
      if (!res.ok) throw new Error(data.error || "文档解析失败");
      const nextText = String(data.text || "").trim();
      setNovelText(nextText);
      setGeneratedScript("");
      setMode("novel");
    } catch (err) {
      setError(err instanceof Error ? err.message : "文档解析失败");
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
      if (Number(data.billing?.chargedPoints || 0) > 0) {
        emitAccountBalanceChanged({
          scene: "script-generation",
          chargedPoints: Number(data.billing?.chargedPoints || 0),
        });
      }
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-sm">
      <div className="glass-card w-full max-w-6xl p-0 text-white">
        <div className="hero-sheen rounded-t-[28px] px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="section-kicker">Script pipeline</p>
              <h2 className="mt-2 text-2xl font-semibold text-white">导入故事并生成分集剧本</h2>
              <p className="mt-2 max-w-3xl text-sm leading-7 text-stage-soft">
                你可以上传 Word 或 PDF，也可以直接粘贴小说、大纲或现成剧本。生成后的剧本支持继续修改，然后再进入自动分集。
              </p>
            </div>
            <button type="button" className="glass-pill text-sm text-stage-soft hover:text-white" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>

        <div className="grid gap-6 px-6 py-6 xl:grid-cols-[280px_1fr]">
          <aside className="glass-panel space-y-4">
            <div>
              <div className="text-sm font-medium text-white">导入方式</div>
              <div className="mt-2 text-sm leading-7 text-stage-soft">
                选择“小说/大纲生成剧本”时，系统会先生成一版短剧剧本，再自动拆成每一集。
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                data-selected={mode === "novel"}
                className="glass-option w-full text-left"
                onClick={() => setMode("novel")}
              >
                <div className="text-sm font-medium text-white">小说 / 大纲生成剧本</div>
                <div className="mt-2 text-xs leading-6 text-stage-soft">适合从故事原文直接进入短剧制作链路。</div>
              </button>
              <button
                type="button"
                data-selected={mode === "script"}
                className="glass-option w-full text-left"
                onClick={() => setMode("script")}
              >
                <div className="text-sm font-medium text-white">已有剧本直接分集</div>
                <div className="mt-2 text-xs leading-6 text-stage-soft">适合你已经整理好剧本，只需要快速拆分和进入制作。</div>
              </button>
            </div>

            <div className="rounded-2xl border border-white/8 bg-black/20 p-4 text-sm leading-7 text-stage-soft">
              建议在剧本中保留“第 1 集”“第 2 集”这样的集数标记，后续拆分和排版会更稳定。
            </div>
            <div className="rounded-2xl border border-sky-400/15 bg-sky-500/10 p-4 text-sm leading-7 text-sky-100">
              使用 DeepSeek 生成剧本时，每次扣 5 积分。
            </div>
          </aside>

          <section className="glass-panel">
            {mode === "novel" ? (
              <div className="grid gap-5 xl:grid-cols-2">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">原始故事内容</div>
                      <div className="mt-1 text-xs text-stage-soft">支持粘贴小说正文、故事梗概或剧情设定。</div>
                    </div>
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
                      <button type="button" className="btn-secondary" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                        {uploading ? "正在解析文档..." : "上传 Word / PDF"}
                      </button>
                    </div>
                  </div>

                  <textarea
                    className="input min-h-[380px] resize-none py-4 leading-7"
                    placeholder="例如：女主重生后发现前世害她的人就在身边，于是决定伪装失忆重新布局，把曾经的背叛一层层还回去。"
                    value={novelText}
                    onChange={(e) => {
                      setNovelText(e.target.value);
                      setGeneratedScript("");
                    }}
                  />
                  <div className="flex items-center justify-between text-xs text-stage-soft">
                    <span>故事信息越完整，生成的分集剧本通常越稳定。</span>
                    <span>{novelText.length}</span>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">生成后的短剧剧本</div>
                      <div className="mt-1 text-xs text-stage-soft">这里可以继续手动润色，再进入分集。</div>
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!novelText.trim() || generating}
                      onClick={() => generateScriptFromNovel()}
                    >
                      {generating ? "正在生成剧本..." : "生成剧本预览"}
                    </button>
                  </div>

                  <textarea
                    className="input min-h-[380px] resize-none py-4 leading-7"
                    placeholder="点击“生成剧本预览”后，结果会出现在这里，你可以继续修改。"
                    value={generatedScript}
                    onChange={(e) => setGeneratedScript(e.target.value)}
                  />
                  <div className="flex items-center justify-between text-xs text-stage-soft">
                    <span>确认无误后，系统会按剧本结构自动拆成多集。</span>
                    <span>{generatedScript.length}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="text-sm font-medium text-white">现成剧本内容</div>
                  <div className="mt-1 text-xs text-stage-soft">粘贴已经整理好的剧本后，系统会直接进行分集拆分。</div>
                </div>
                <textarea
                  className="input min-h-[420px] resize-none py-4 leading-7"
                  placeholder="请输入或粘贴你的剧本内容。建议保留每集标题、场次和对白结构。"
                  value={scriptText}
                  onChange={(e) => setScriptText(e.target.value)}
                />
                <div className="flex items-center justify-between text-xs text-stage-soft">
                  <span>推荐包含清晰的集数标题，例如“第 1 集”。</span>
                  <span>{scriptText.length}</span>
                </div>
              </div>
            )}

            {error && <div className="mt-4 rounded-2xl border border-rose-400/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>}
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/8 px-6 py-5">
          <button type="button" className="btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="button" disabled={!canSubmit || busy} className="btn-primary disabled:cursor-not-allowed disabled:opacity-60" onClick={submit}>
            {loading || generating ? "正在处理..." : mode === "novel" ? "生成剧本并自动分集" : "开始分集"}
          </button>
        </div>
      </div>
    </div>
  );
}
