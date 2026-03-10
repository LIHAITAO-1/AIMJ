"use client";

import { useMemo, useState } from "react";

const STYLE_CATEGORIES = [
  "3D动画",
  "动漫风格",
  "可爱Q版",
  "插画艺术",
  "都市言情",
  "写实风格",
] as const;

const GENRES = [
  "通用",
  "言情",
  "悬疑",
  "喜剧",
  "动作",
  "古装",
  "现代",
  "科幻",
  "奇幻",
  "历史",
  "都市",
  "校园",
] as const;

type StyleCategory = (typeof STYLE_CATEGORIES)[number];

function presetsFor(category: StyleCategory) {
  // 先用轻量预设占位，后续你给规则/图后再扩充
  const base = [
    { id: `${category}-01`, name: `${category} 01` },
    { id: `${category}-02`, name: `${category} 02` },
    { id: `${category}-03`, name: `${category} 03` },
    { id: `${category}-04`, name: `${category} 04` },
    { id: `${category}-05`, name: `${category} 05` },
    { id: `${category}-06`, name: `${category} 06` },
    { id: `${category}-07`, name: `${category} 07` },
    { id: `${category}-08`, name: `${category} 08` },
  ];
  return base;
}

export interface CreateProjectValues {
  title: string;
  aspectRatio: "16:9" | "9:16";
  genre: string;
  artStyleCategory: string;
  artStylePresetId: string;
}

export default function CreateProjectModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (values: CreateProjectValues) => void;
}) {
  const [title, setTitle] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16">("16:9");
  const [genre, setGenre] = useState<string>(GENRES[0]);
  const [styleCategory, setStyleCategory] = useState<StyleCategory>("3D动画");
  const presets = useMemo(() => presetsFor(styleCategory), [styleCategory]);
  const [presetId, setPresetId] = useState<string>(() => presetsFor("3D动画")[0].id);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-5xl rounded-2xl border border-[#1a2744] bg-[#070f24] text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1a2744] px-5 py-4">
          <div className="text-lg font-semibold">创建新项目</div>
          <button
            type="button"
            className="text-[#93a6cc] hover:text-white"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="grid gap-5 p-5 md:grid-cols-[320px_1fr]">
          <section className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-4">
            <div className="text-sm font-semibold text-[#cfe2ff]">基本信息</div>
            <div className="mt-3">
              <label className="mb-1 block text-xs text-[#93a6cc]">项目名称</label>
              <div className="relative">
                <input
                  className="w-full rounded-lg border border-[#1a2744] bg-[#070f24] px-3 py-2 text-sm outline-none focus:border-[#2c6cff]"
                  placeholder="请输入项目名称"
                  value={title}
                  onChange={(e) => setTitle(e.target.value.slice(0, 30))}
                />
                <div className="pointer-events-none absolute right-2 top-2 text-xs text-[#6f86b6]">
                  {title.length}/30
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="mb-2 text-xs text-[#93a6cc]">视频比例</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAspectRatio("16:9")}
                  className={`rounded-xl border px-3 py-3 text-left ${
                    aspectRatio === "16:9"
                      ? "border-[#2c6cff] bg-[#0b1d3d]"
                      : "border-[#1a2744] bg-[#070f24] hover:border-[#2b416e]"
                  }`}
                >
                  <div className="text-sm font-medium">横屏</div>
                  <div className="text-xs text-[#93a6cc]">16:9</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAspectRatio("9:16")}
                  className={`rounded-xl border px-3 py-3 text-left ${
                    aspectRatio === "9:16"
                      ? "border-[#2c6cff] bg-[#0b1d3d]"
                      : "border-[#1a2744] bg-[#070f24] hover:border-[#2b416e]"
                  }`}
                >
                  <div className="text-sm font-medium">竖屏</div>
                  <div className="text-xs text-[#93a6cc]">9:16</div>
                </button>
              </div>
            </div>

            <div className="mt-4">
              <div className="mb-2 text-xs text-[#93a6cc]">剧集类型</div>
              <div className="flex flex-wrap gap-2">
                {GENRES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGenre(g)}
                    className={`rounded-lg border px-2.5 py-1 text-xs ${
                      genre === g
                        ? "border-[#2c6cff] bg-[#0b1d3d] text-white"
                        : "border-[#1a2744] bg-[#070f24] text-[#93a6cc] hover:border-[#2b416e] hover:text-white"
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-[#1a2744] bg-[#0a1228] p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#cfe2ff]">
              <span>艺术风格</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {STYLE_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setStyleCategory(c);
                    setPresetId(presetsFor(c)[0].id);
                  }}
                  className={`rounded-xl border px-3 py-2 text-sm ${
                    styleCategory === c
                      ? "border-[#2c6cff] bg-[#0b1d3d] text-white"
                      : "border-[#1a2744] bg-[#070f24] text-[#93a6cc] hover:border-[#2b416e] hover:text-white"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {presets.map((p, idx) => {
                const selected = presetId === p.id;
                const bg =
                  idx % 4 === 0
                    ? "from-[#4f46e5] to-[#0ea5e9]"
                    : idx % 4 === 1
                      ? "from-[#f97316] to-[#ef4444]"
                      : idx % 4 === 2
                        ? "from-[#22c55e] to-[#06b6d4]"
                        : "from-[#a855f7] to-[#6366f1]";
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPresetId(p.id)}
                    className={`relative overflow-hidden rounded-xl border ${
                      selected ? "border-[#2c6cff]" : "border-[#1a2744] hover:border-[#2b416e]"
                    }`}
                  >
                    <div className={`h-28 bg-gradient-to-b ${bg} opacity-80`} />
                    <div className="px-2 py-2 text-left text-xs text-[#d7e5ff]">{p.name}</div>
                    {selected && (
                      <div className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#0b1d3d] text-[#2c6cff]">
                        ✓
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#1a2744] px-5 py-4">
          <button
            type="button"
            className="rounded-lg px-4 py-2 text-sm text-[#93a6cc] hover:text-white"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="rounded-lg bg-[#2c6cff] px-4 py-2 text-sm font-medium text-white hover:bg-[#255be0]"
            onClick={() => {
              const safeTitle = title.trim() || "新项目";
              onCreate({
                title: safeTitle,
                aspectRatio,
                genre,
                artStyleCategory: styleCategory,
                artStylePresetId: presetId,
              });
            }}
          >
            创建项目
          </button>
        </div>
      </div>
    </div>
  );
}

