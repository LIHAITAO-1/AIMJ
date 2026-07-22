"use client";

import { useEffect, useMemo, useState } from "react";

const STYLE_CATEGORIES = ["3D动画", "动漫风格", "可爱Q版", "插画艺术", "都市言情", "写实风格"] as const;

const GENRES = ["通用", "言情", "悬疑", "喜剧", "动作", "古装", "现代", "科幻", "奇幻", "历史", "都市", "校园"] as const;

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
    return <div className="flex h-full w-full items-center justify-center text-xs text-stage-soft">暂无封面图</div>;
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
    插画艺术: "illustration",
    都市言情: "urban",
    写实风格: "real",
  };
  return map[category];
}

function presetsFor(category: StyleCategory) {
  const slug = categorySlug(category);
  const namesByCategory: Record<StyleCategory, string[]> = {
    "3D动画": ["方块世界", "玄幻古风", "工坊奇想", "Q版手办", "泥塑童话", "现代展厅", "少年冒险", "低模岛台"],
    "动漫风格": ["热血少年", "唯美古风", "校园青春", "机甲科幻", "悬疑暗调", "治愈清新", "奇幻冒险", "新海诚感"],
    "可爱Q版": ["软萌玩偶", "奶油手办", "圆脸小人", "Q版古风", "Q版校园", "Q版职场", "动物拟人", "童话糖果"],
    插画艺术: ["厚涂插画", "扁平插画", "水彩插画", "拼贴插画", "油画插画", "线稿上色", "书封质感", "海报构图"],
    都市言情: ["都市夜景", "轻奢公寓", "咖啡馆", "雨夜街道", "办公楼", "地铁站", "天台夜风", "海边约会"],
    写实风格: ["电影写实", "纪实自然", "商业人像", "街拍写实", "工业写实", "古建写实", "旅行写真", "光影肖像"],
  };
  const descByCategory: Record<StyleCategory, string[]> = {
    "3D动画": [
      "《我的世界》体素风，方块构成万物。",
      "3D仙侠角色与同风格环境。",
      "3D工坊与角色道具细节。",
      "软萌 Q 版 3D 手办质感。",
      "泥塑黏土质感与柔光。",
      "现代空间与角色同框。",
      "低龄向 3D 冒险角色。",
      "低模几何场景与角色。",
    ],
    "动漫风格": Array(8).fill("动漫线条与叙事构图。"),
    "可爱Q版": Array(8).fill("Q版比例、圆润造型、柔和配色。"),
    插画艺术: Array(8).fill("插画叙事、构图完整、细节丰富。"),
    都市言情: Array(8).fill("都市情绪氛围与人物关系感。"),
    写实风格: Array(8).fill("真实光影材质、电影镜头语言。"),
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
    插画艺术: Array(8).fill("插画艺术风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
    都市言情: Array(8).fill("都市言情风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
    写实风格: Array(8).fill("写实风格，人物全身，角色居中，背景同风格，9:16，无文字无水印"),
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

const ASPECT_OPTIONS: Array<{
  value: CreateProjectValues["aspectRatio"];
  label: string;
  note: string;
}> = [
  { value: "16:9", label: "横屏", note: "适合长视频和预告" },
  { value: "9:16", label: "竖屏", note: "适合短剧平台投放" },
  { value: "4:3", label: "标准横屏", note: "偏复古展示比例" },
  { value: "3:4", label: "标准竖屏", note: "适合角色展示" },
  { value: "1:1", label: "方形", note: "适合封面和素材卡" },
];

export default function CreateProjectModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (values: CreateProjectValues) => Promise<void> | void;
}) {
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<CreateProjectValues["aspectRatio"]>("9:16");
  const [genre, setGenre] = useState<string>(GENRES[0]);
  const [styleCategory, setStyleCategory] = useState<StyleCategory>("3D动画");
  const presets = useMemo(() => presetsFor(styleCategory), [styleCategory]);
  const [presetId, setPresetId] = useState<string>(() => presetsFor("3D动画")[0].id);

  useEffect(() => {
    if (!open) return;
    setTitleError("");
    setSubmitError("");
    setSubmitting(false);
  }, [open]);

  async function handleSubmit() {
    const safeTitle = title.trim();
    if (!safeTitle) {
      setTitleError("请输入项目名称");
      return;
    }

    setTitleError("");
    setSubmitError("");
    setSubmitting(true);

    try {
      await onCreate({
        title: safeTitle,
        aspectRatio,
        genre,
        artStyleCategory: styleCategory,
        artStylePresetId: presetId,
        artStylePrompt: presets.find((item) => item.id === presetId)?.promptTemplate || "",
      });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "创建项目失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="glass-card w-full max-w-7xl p-0">
        <div className="hero-sheen rounded-t-[28px] px-6 py-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="section-kicker">Create Project</p>
              <h2 className="mt-2 text-2xl font-semibold text-white">创建新的短剧项目</h2>
              <p className="mt-2 max-w-2xl text-sm text-stage-soft">
                先确定项目定位、画幅和风格，后面生成角色、场景和镜头时会自动沿用这些设定。
              </p>
            </div>
            <button
              type="button"
              className="glass-pill text-sm text-stage-soft hover:text-white"
              onClick={onClose}
              disabled={submitting}
            >
              关闭
            </button>
          </div>
        </div>

        <div className="grid gap-6 px-6 py-6 xl:grid-cols-[480px_1fr]">
          <section className="glass-panel space-y-6">
            <div>
              <label className="field-label">项目名称</label>
              <div className="relative">
                <input
                  className={`input pr-16 ${titleError ? "border-rose-400/50" : ""}`}
                  placeholder="例如：重生之后我在反派公司上班"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value.slice(0, 30));
                    if (titleError) setTitleError("");
                    if (submitError) setSubmitError("");
                  }}
                />
                <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs text-stage-soft">
                  {title.length}/30
                </div>
              </div>
              {titleError && <p className="mt-2 text-sm text-rose-300">{titleError}</p>}
            </div>

            <div>
              <label className="field-label">视频比例</label>
              <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
                {ASPECT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-selected={aspectRatio === option.value}
                    onClick={() => setAspectRatio(option.value)}
                    className="glass-option text-left"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-white">{option.label}</span>
                      <span className="glass-pill text-xs">{option.value}</span>
                    </div>
                    <div className="mt-2 text-xs text-stage-soft">{option.note}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="field-label">题材方向</label>
              <div className="flex flex-wrap gap-2">
                {GENRES.map((item) => (
                  <button
                    key={item}
                    type="button"
                    data-selected={genre === item}
                    onClick={() => setGenre(item)}
                    className="glass-pill text-sm text-white"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="text-sm font-medium text-white">当前设定</div>
              <div className="mt-3 space-y-2 text-sm text-stage-soft">
                <div>项目名称：{title.trim() || "未填写"}</div>
                <div>比例：{aspectRatio}</div>
                <div>题材：{genre}</div>
                <div>风格分类：{styleCategory}</div>
              </div>
            </div>
          </section>

          <section className="glass-panel">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">艺术风格</span>
              {STYLE_CATEGORIES.map((item) => (
                <button
                  key={item}
                  type="button"
                  data-selected={styleCategory === item}
                  onClick={() => {
                    setStyleCategory(item);
                    setPresetId(presetsFor(item)[0].id);
                  }}
                  className="glass-pill text-sm text-white"
                >
                  {item}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {presets.map((preset) => {
                const selected = presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-selected={selected}
                    onClick={() => setPresetId(preset.id)}
                    className="glass-option overflow-hidden p-0 text-left"
                  >
                    <div className="aspect-[3/4] overflow-hidden bg-[#0f1b34]">
                      <StyleCover basePath={preset.coverBasePath} alt={preset.name} title={preset.description} />
                    </div>
                    <div className="p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-medium text-white">{preset.name}</div>
                        {selected && <span className="option-badge">已选</span>}
                      </div>
                      <div className="mt-2 line-clamp-2 text-xs text-stage-soft">{preset.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-3 border-t border-white/10 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-rose-300">{submitError}</div>
          <div className="flex items-center justify-end gap-3">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button type="button" className="btn-primary min-w-[120px]" onClick={handleSubmit} disabled={submitting}>
              {submitting ? "创建中..." : "创建项目"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
