"use client";

import { useEffect, useMemo, useState } from "react";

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

type StylePreset = {
  id: string;
  name: string;
  coverBasePath: string;
  description: string;
  promptTemplate: string;
};

const COVER_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const;

function StyleCover({ basePath, alt, title }: { basePath: string; alt: string; title: string }) {
  const [extIndex, setExtIndex] = useState(0);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setExtIndex(0);
    setHidden(false);
  }, [basePath]);

  if (hidden) {
    return <div className="flex h-full w-full items-center justify-center text-xs text-[#6f86b6]">未放置封面图</div>;
  }

  return (
    <img
      src={`${basePath}.${COVER_EXTENSIONS[extIndex]}`}
      alt={alt}
      className="h-full w-full object-contain bg-[#0f1b34]"
      title={title}
      onError={() => {
        if (extIndex < COVER_EXTENSIONS.length - 1) {
          setExtIndex((x) => x + 1);
        } else {
          setHidden(true);
        }
      }}
    />
  );
}

function categorySlug(category: StyleCategory): string {
  const map: Record<StyleCategory, string> = {
    "3D动画": "3d",
    "动漫风格": "anime",
    "可爱Q版": "q",
    "插画艺术": "illustration",
    "都市言情": "urban",
    "写实风格": "real",
  };
  return map[category];
}

function presetsFor(category: StyleCategory) {
  const slug = categorySlug(category);
  const namesByCategory: Record<StyleCategory, string[]> = {
    "3D动画": ["方块世界", "玄幻古风", "工具工坊", "Q版手办", "泥塑童话", "现代展厅", "少年冒险", "低模岛台"],
    "动漫风格": ["热血少年", "唯美古风", "校园青春", "机甲科幻", "悬疑暗调", "治愈清新", "奇幻冒险", "新海诚感"],
    "可爱Q版": ["软萌玩偶", "奶油手办", "圆脸小人", "Q版古风", "Q版校园", "Q版职场", "动物拟人", "童话糖果"],
    "插画艺术": ["厚涂插画", "扁平插画", "水彩插画", "拼贴插画", "油画插画", "线稿上色", "书封质感", "海报构图"],
    "都市言情": ["都市夜景", "轻奢公寓", "咖啡馆", "雨夜街道", "办公室", "地铁站", "天台夜风", "海边约会"],
    "写实风格": ["电影写实", "纪实自然", "商业人像", "街拍写实", "工业写实", "古建写实", "旅行写真", "光影肖像"],
  };
  const descByCategory: Record<StyleCategory, string[]> = {
    "3D动画": [
      "《我的世界》体素风，方块构成万物",
      "3D仙侠角色与同风格环境",
      "3D工坊与角色道具细节",
      "软萌Q版3D手办质感",
      "泥塑黏土质感与柔光",
      "现代空间与角色同框",
      "低龄向3D冒险角色",
      "低模几何场景与角色",
    ],
    "动漫风格": Array(8).fill("动漫线条与叙事构图"),
    "可爱Q版": Array(8).fill("Q版比例、圆润造型、柔和配色"),
    "插画艺术": Array(8).fill("插画叙事、构图完整、细节丰富"),
    "都市言情": Array(8).fill("都市情绪氛围与人物关系感"),
    "写实风格": Array(8).fill("真实光影材质、电影镜头语言"),
  };
  const promptByCategory: Record<StyleCategory, string[]> = {
    "3D动画": [
      "3D动画、方块世界、体素风，人物居中正面，全身，同风格背景，画幅9:16，无文字无水印",
      "3D动画，仙侠古风角色，全身站姿，电影级光影，同风格背景，9:16",
      "3D动画，工具工坊场景，角色全身，材质清晰，9:16",
      "3D动画，Q版角色手办，柔和灯光，9:16",
      "3D动画，黏土质感角色，干净背景，9:16",
      "3D动画，现代展厅角色，空间透视，9:16",
      "3D动画，少年冒险角色，明快配色，9:16",
      "3D动画，低模风角色与浮空台，9:16",
    ],
    "动漫风格": Array(8).fill("动漫风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
    "可爱Q版": Array(8).fill("Q版可爱风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
    "插画艺术": Array(8).fill("插画艺术风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
    "都市言情": Array(8).fill("都市言情风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
    "写实风格": Array(8).fill("写实风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
  };
  return Array.from({ length: 8 }).map((_, i) => ({
    id: `${category}-${String(i + 1).padStart(2, "0")}`,
    name: namesByCategory[category][i],
    coverBasePath: `/styles/${slug}/${String(i + 1).padStart(2, "0")}`,
    description: descByCategory[category][i],
    promptTemplate: promptByCategory[category][i],
  })) as StylePreset[];
}

export interface CreateProjectValues {
  title: string;
  aspectRatio: "16:9" | "9:16" | "4:3" | "3:4" | "1:1";
  genre: string;
  artStyleCategory: string;
  artStylePresetId: string;
  artStylePrompt: string;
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
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16" | "4:3" | "3:4" | "1:1">("9:16");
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
              <div className="grid grid-cols-3 gap-2">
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
                <button
                  type="button"
                  onClick={() => setAspectRatio("4:3")}
                  className={`rounded-xl border px-3 py-3 text-left ${
                    aspectRatio === "4:3"
                      ? "border-[#2c6cff] bg-[#0b1d3d]"
                      : "border-[#1a2744] bg-[#070f24] hover:border-[#2b416e]"
                  }`}
                >
                  <div className="text-sm font-medium">标准横屏</div>
                  <div className="text-xs text-[#93a6cc]">4:3</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAspectRatio("3:4")}
                  className={`rounded-xl border px-3 py-3 text-left ${
                    aspectRatio === "3:4"
                      ? "border-[#2c6cff] bg-[#0b1d3d]"
                      : "border-[#1a2744] bg-[#070f24] hover:border-[#2b416e]"
                  }`}
                >
                  <div className="text-sm font-medium">标准竖屏</div>
                  <div className="text-xs text-[#93a6cc]">3:4</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAspectRatio("1:1")}
                  className={`rounded-xl border px-3 py-3 text-left ${
                    aspectRatio === "1:1"
                      ? "border-[#2c6cff] bg-[#0b1d3d]"
                      : "border-[#1a2744] bg-[#070f24] hover:border-[#2b416e]"
                  }`}
                >
                  <div className="text-sm font-medium">方形</div>
                  <div className="text-xs text-[#93a6cc]">1:1</div>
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
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPresetId(p.id)}
                    className={`relative overflow-hidden rounded-xl border ${
                      selected ? "border-[#2c6cff]" : "border-[#1a2744] hover:border-[#2b416e]"
                    }`}
                  >
                    <div className="aspect-[3/4] overflow-hidden rounded-t-xl bg-[#0f1b34]">
                      <StyleCover basePath={p.coverBasePath} alt={p.name} title={p.description} />
                    </div>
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
                artStylePrompt: presets.find((x) => x.id === presetId)?.promptTemplate || "",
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

