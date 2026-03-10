"use client";

import { useState } from "react";

export default function UploadScriptModal({
  open,
  onClose,
  onStartSplit,
}: {
  open: boolean;
  onClose: () => void;
  onStartSplit: (fullText: string) => Promise<void> | void;
}) {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-4xl rounded-2xl border border-[#1a2744] bg-[#070f24] text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1a2744] px-5 py-4">
          <div className="text-lg font-semibold">上传剧本并自动分集</div>
          <button type="button" className="text-[#93a6cc] hover:text-white" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="p-5">
          <div className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-4 text-sm text-[#93a6cc]">
            上传或输入完整剧本内容，系统将自动进行分集拆分。
            <div className="mt-2">
              提示：建议剧本中包含明确的集数标记（如“第1集”、“第1章”等），以获得更好的拆分效果。
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[#1a2744] bg-[#0a1228] p-4">
            <div className="mb-2 flex items-center justify-center text-[#93a6cc]">
              <span className="text-sm">文本输入</span>
            </div>
            <textarea
              className="h-[360px] w-full resize-none rounded-xl border border-[#1a2744] bg-[#070f24] p-3 text-sm text-white outline-none focus:border-[#2c6cff]"
              placeholder="请输入或粘贴剧本内容..."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="mt-2 flex items-center justify-between text-xs text-[#6f86b6]">
              <span />
              <span>{text.length}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#1a2744] px-5 py-4">
          <button type="button" className="rounded-lg px-4 py-2 text-sm text-[#93a6cc] hover:text-white" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            disabled={!text.trim() || loading}
            className="rounded-lg bg-[#2c6cff] px-4 py-2 text-sm font-medium text-white hover:bg-[#255be0] disabled:opacity-60"
            onClick={async () => {
              setLoading(true);
              try {
                await onStartSplit(text);
                setText("");
                onClose();
              } finally {
                setLoading(false);
              }
            }}
          >
            {loading ? "分集中..." : "开始分集"}
          </button>
        </div>
      </div>
    </div>
  );
}

