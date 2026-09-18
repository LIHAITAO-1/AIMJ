"use client";

import { useState, type ChangeEvent } from "react";
import type { Character, Scene, Shot, Work } from "@/lib/types";
import { svgPlaceholderDataUrl } from "@/lib/episode-editor/helpers";
import type { VideoFrameMode } from "@/lib/episode-editor/media-plan";

type ScriptStepViewProps = {
  scriptText: string;
  originalScript: string;
  editing: boolean;
  extracting: boolean;
  saving: boolean;
  onEditingChange: (editing: boolean) => void;
  onScriptChange: (script: string) => void;
  onExtract: () => void;
  onSave: () => void;
  onNext: () => void;
};

export function ScriptStepView({
  scriptText,
  originalScript,
  editing,
  extracting,
  saving,
  onEditingChange,
  onScriptChange,
  onExtract,
  onSave,
  onNext,
}: ScriptStepViewProps) {
  return (
    <div className="glass-card">
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="section-kicker">Episode script</p>
          <h3 className="mt-2 text-2xl font-semibold text-white">确认本集剧本</h3>
          <p className="mt-2 text-sm leading-7 text-stage-soft">
            剧本是后续提取角色、识别场景和生成分镜的基础。建议先在这里把本集内容收顺。
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-secondary" onClick={() => onEditingChange(true)}>
            编辑剧本
          </button>
          <button type="button" className="btn-secondary" onClick={onExtract} disabled={extracting}>
            {extracting ? "正在提取角色与场景..." : "提取角色与场景"}
          </button>
          <button type="button" className="btn-primary" onClick={onNext}>
            下一步：角色设定
          </button>
        </div>
      </div>
      {!editing ? (
        <div className="glass-panel max-h-[74vh] overflow-auto whitespace-pre-wrap font-mono text-sm leading-7 text-[#d7e5ff]">
          {scriptText || "当前还没有本集剧本内容。"}
        </div>
      ) : (
        <div className="space-y-3">
          <textarea className="input h-[74vh] py-4 text-sm leading-7 outline-none" value={scriptText} onChange={(event) => onScriptChange(event.target.value)} />
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className="btn-secondary" onClick={() => { onScriptChange(originalScript); onEditingChange(false); }}>
              取消
            </button>
            <button type="button" className="btn-primary" onClick={onSave} disabled={saving}>
              {saving ? "正在保存..." : "保存剧本"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

type CharacterStepViewProps = {
  characters: Character[];
  generatingIds: string[];
  batchGenerating: boolean;
  onCreate: () => void;
  onOpenLibrary: () => void;
  onEdit: (character: Character) => void;
  onGenerate: (character: Character) => void;
  onUpload: (character: Character, file: File) => void;
  onBatchGenerate: () => void;
  onNext: () => void;
};

export function CharacterStepView({
  characters,
  generatingIds,
  batchGenerating,
  onCreate,
  onOpenLibrary,
  onEdit,
  onGenerate,
  onUpload,
  onBatchGenerate,
  onNext,
}: CharacterStepViewProps) {
  const upload = (character: Character, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (file) void onUpload(character, file);
    event.currentTarget.value = "";
  };
  return (
    <div className="glass-card">
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="section-kicker">Character setup</p>
          <h3 className="mt-2 text-2xl font-semibold text-white">统一角色设定</h3>
          <p className="mt-2 text-sm leading-7 text-stage-soft">角色形象会被后续关键帧、参考图和视频镜头反复引用，建议先把核心角色整理完整。</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-secondary" onClick={onBatchGenerate} disabled={batchGenerating || !characters.length}>
            {batchGenerating ? "正在批量生成..." : "一键生成人物"}
          </button>
          <button type="button" className="btn-primary" onClick={onNext}>下一步：场景设定</button>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-7">
        <button type="button" className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30" onClick={onCreate}>
          <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
          <div className="text-lg font-semibold text-white">新增角色</div>
          <div className="mt-2 text-sm leading-7 text-stage-soft">补充角色名称、外观设定与背景故事，并生成统一形象。</div>
        </button>
        <button type="button" className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30" onClick={onOpenLibrary}>
          <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
          <div className="text-lg font-semibold text-white">从角色库添加</div>
          <div className="mt-2 text-sm leading-7 text-stage-soft">复用已有角色资产，加快整部短剧的人物统一。</div>
        </button>
        {characters.map((character) => (
          <div key={character.id} className="glass-panel p-3">
            <div className="h-36 overflow-hidden rounded-2xl bg-white/5">
              {character.images[0]?.url ? <img src={character.images[0].url} alt="" className="h-full w-full object-cover object-top" onError={(event) => { event.currentTarget.src = svgPlaceholderDataUrl(character.name, 360, 240); }} /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无形象</div>}
            </div>
            <div className="mt-2 text-sm font-semibold">{character.name}</div>
            <div className="mt-1 line-clamp-2 text-xs text-stage-soft">{character.description || character.backstory || "暂无描述"}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => onEdit(character)}>编辑设定</button>
              <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={generatingIds.includes(character.id)} onClick={() => onGenerate(character)}>
                {generatingIds.includes(character.id) ? "正在生成..." : "AI 生成"}
              </button>
              <label className="btn-secondary cursor-pointer px-3 py-2 text-xs">
                上传形象
                <input type="file" accept="image/*" className="hidden" onChange={(event) => upload(character, event)} />
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type SceneStepViewProps = {
  scenes: Scene[];
  generatingIds: string[];
  batchGenerating: boolean;
  onCreate: () => void;
  onOpenLibrary: () => void;
  onEdit: (scene: Scene) => void;
  onGenerate: (scene: Scene) => void;
  onUpload: (scene: Scene, file: File) => void;
  onBatchGenerate: () => void;
  onNext: () => void;
};

export function SceneStepView({ scenes, generatingIds, batchGenerating, onCreate, onOpenLibrary, onEdit, onGenerate, onUpload, onBatchGenerate, onNext }: SceneStepViewProps) {
  const upload = (scene: Scene, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (file) void onUpload(scene, file);
    event.currentTarget.value = "";
  };
  return (
    <div className="glass-card">
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="section-kicker">Scene setup</p>
          <h3 className="mt-2 text-2xl font-semibold text-white">统一场景素材</h3>
          <p className="mt-2 text-sm leading-7 text-stage-soft">先把本集常用场景补齐，后面的分镜和镜头生成就能直接调用，不容易跑偏。</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-secondary" onClick={onBatchGenerate} disabled={batchGenerating || !scenes.length}>{batchGenerating ? "正在批量生成..." : "一键生成场景"}</button>
          <button type="button" className="btn-primary" onClick={onNext}>下一步：分镜拆解</button>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-7">
        <button type="button" className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30" onClick={onCreate}>
          <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
          <div className="text-lg font-semibold text-white">新增场景</div>
          <div className="mt-2 text-sm leading-7 text-stage-soft">补充场景名称、空间描述和参考图，让镜头拥有稳定背景。</div>
        </button>
        <button type="button" className="glass-panel min-h-[250px] border-dashed text-left hover:border-sky-400/30" onClick={onOpenLibrary}>
          <div aria-hidden="true" className="flex h-36 items-center justify-center text-7xl font-extralight leading-none text-sky-200/80">+</div>
          <div className="text-lg font-semibold text-white">从场景库添加</div>
          <div className="mt-2 text-sm leading-7 text-stage-soft">复用已有场景资产，统一同一部短剧的空间风格。</div>
        </button>
        {scenes.map((scene) => (
          <div key={scene.id} className="glass-panel p-3">
            <div className="h-36 overflow-hidden rounded-2xl bg-white/5">
              {scene.imageUrl ? <img src={scene.imageUrl} alt="" className="h-full w-full object-contain" onError={(event) => { event.currentTarget.src = svgPlaceholderDataUrl(scene.name, 360, 240); }} /> : <div className="flex h-full items-center justify-center text-stage-soft">暂无场景图</div>}
            </div>
            <div className="mt-2 text-sm font-semibold">{scene.name}</div>
            <div className="mt-1 line-clamp-2 text-xs text-stage-soft">{scene.description || "暂无描述"}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => onEdit(scene)}>编辑场景</button>
              <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={generatingIds.includes(scene.id)} onClick={() => onGenerate(scene)}>{generatingIds.includes(scene.id) ? "正在生成..." : "AI 生成"}</button>
              <label className="btn-secondary cursor-pointer px-3 py-2 text-xs">上传场景图<input type="file" accept="image/*" className="hidden" onChange={(event) => upload(scene, event)} /></label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type StoryboardStepViewProps = {
  shots: Shot[];
  scenes: Scene[];
  characters: Character[];
  generating: boolean;
  onGenerate: () => void;
  onNext: () => void;
  getCharacterIds: (shot: Shot) => string[];
  onOpenCanvas: (shot: Shot) => void;
  onFrameModeChange: (shot: Shot, mode: VideoFrameMode) => void;
  getFrameMode: (shot: Shot) => VideoFrameMode;
  onBatchGenerateFrames: () => void;
  onCancelBatchGenerate: () => void;
  batchGenerating: boolean;
  batchProgress: { total: number; completed: number; failed: number; skipped: number };
  onDeleteShot: (shot: Shot) => void;
  onMergeShot: (shot: Shot, direction: "previous" | "next") => void;
  onUndoShotOperation: () => void;
  shotUndoAvailable: boolean;
};

export function StoryboardStepView({
  shots,
  scenes,
  characters,
  generating,
  onGenerate,
  onNext,
  getCharacterIds,
  onOpenCanvas,
  onFrameModeChange,
  getFrameMode,
  onBatchGenerateFrames,
  onCancelBatchGenerate,
  batchGenerating,
  batchProgress,
  onDeleteShot,
  onMergeShot,
  onUndoShotOperation,
  shotUndoAvailable,
}: StoryboardStepViewProps) {
  const [menu, setMenu] = useState<{ shot: Shot; x: number; y: number } | null>(null);
  const [selectedShotId, setSelectedShotId] = useState("");
  const closeMenu = () => setMenu(null);
  const menuShotIndex = menu ? shots.findIndex((item) => item.id === menu.shot.id) : -1;
  const previous = menuShotIndex > 0 ? shots[menuShotIndex - 1] : undefined;
  const next = menuShotIndex >= 0 && menuShotIndex < shots.length - 1 ? shots[menuShotIndex + 1] : undefined;
  const canMergePrevious = Boolean(previous && previous.sceneId === menu?.shot.sceneId);
  const canMergeNext = Boolean(next && next.sceneId === menu?.shot.sceneId);
  return (
    <div className="glass-card storyboard-panel">
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="section-kicker">Storyboard</p>
          <h3 className="mt-2 text-2xl font-semibold text-white">拆解镜头分镜</h3>
          <p className="mt-2 text-sm leading-7 text-stage-soft">这里会把剧本拆成镜头单元，并关联场景、角色和时长信息，方便后续直接进入生成。</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-secondary" onClick={onGenerate} disabled={generating}>{generating ? "正在生成分镜..." : "根据剧本自动生成"}</button>
          <button type="button" className="btn-secondary" onClick={onBatchGenerateFrames} disabled={batchGenerating || !shots.length}>
            {batchGenerating ? `首尾帧生成中 ${batchProgress.completed}/${batchProgress.total}` : "统一生成首尾帧"}
          </button>
          {shotUndoAvailable && <button type="button" className="btn-secondary" onClick={onUndoShotOperation}>撤销最近操作</button>}
          <button type="button" className="btn-primary" onClick={onNext}>下一步：镜头制作</button>
        </div>
      </div>
      <div className="space-y-3">
        {shots.map((shot, index) => (
          <div
            key={shot.id}
            className={`glass-panel cursor-pointer transition hover:border-sky-400/35 ${selectedShotId === shot.id ? "border-sky-400/70 bg-sky-500/10" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`选择镜头${index + 1}，双击打开镜界工作台`}
            onClick={() => { setSelectedShotId(shot.id); closeMenu(); }}
            onDoubleClick={() => { setSelectedShotId(shot.id); onOpenCanvas(shot); }}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpenCanvas(shot); } }}
            onContextMenu={(event) => { event.preventDefault(); setSelectedShotId(shot.id); setMenu({ shot, x: event.clientX, y: event.clientY }); }}
          >
            <div className="mb-2 flex flex-wrap items-start gap-3"><div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-xs">{index + 1}</div><div className="min-w-[180px] flex-1 text-sm leading-7">{shot.scriptLine}</div><div className="glass-pill text-[11px]">{Math.round(shot.durationMs / 1000)}s</div></div>
            <div className="mb-2 text-xs text-[#9fb4df]">镜头说明：{shot.cameraNote || "中景固定镜头"}</div>
            {!!shot.narration && <div className="mb-2 whitespace-pre-wrap rounded-2xl border border-white/8 bg-black/20 p-3 text-xs leading-6 text-[#b9c9eb]">{shot.narration.split("\n").filter((line) => !line.startsWith("图片提示词：") && !line.startsWith("视频提示词：")).join("\n")}</div>}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="glass-pill">关联场景：{scenes.find((scene) => scene.id === shot.sceneId)?.name || "未绑定"}</span>
              {getCharacterIds(shot).map((id) => <span key={id} className="glass-pill">关联角色：{characters.find((character) => character.id === id)?.name || "未知"}</span>)}
              <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/20 p-1" onClick={(event) => event.stopPropagation()}>
                <button type="button" data-selected={getFrameMode(shot) === "first-last"} className="rounded-full px-2 py-1 text-[11px] text-stage-soft data-[selected=true]:bg-sky-500/20 data-[selected=true]:text-white" onClick={() => onFrameModeChange(shot, "first-last")}>首尾帧</button>
                <button type="button" data-selected={getFrameMode(shot) === "single"} className="rounded-full px-2 py-1 text-[11px] text-stage-soft data-[selected=true]:bg-sky-500/20 data-[selected=true]:text-white" onClick={() => onFrameModeChange(shot, "single")}>单图</button>
              </span>
            </div>
          </div>
        ))}
        {!shots.length && <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">当前还没有分镜，点击“根据剧本自动生成”开始拆解。</div>}
      </div>
      {batchGenerating && <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-sky-400/20 bg-sky-500/10 px-4 py-3 text-xs text-[#c7d8fb]"><span>已完成 {batchProgress.completed}/{batchProgress.total}，失败 {batchProgress.failed}，跳过 {batchProgress.skipped}。进度已保存，可稍后继续处理未完成镜头。</span><button type="button" className="shrink-0 rounded border border-sky-300/30 px-2 py-1 text-[11px] hover:bg-white/10" onClick={onCancelBatchGenerate}>取消任务</button></div>}
      {menu && (
        <>
          <button type="button" aria-label="关闭镜头菜单" className="fixed inset-0 z-40 cursor-default" onClick={closeMenu} />
          <div className="fixed z-50 min-w-44 rounded-xl border border-white/12 bg-[#0b1429] p-1.5 text-xs text-white shadow-2xl" style={{ left: Math.min(menu.x, window.innerWidth - 190), top: Math.min(menu.y, window.innerHeight - 180) }}>
            <button type="button" className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/10" onClick={() => { closeMenu(); onOpenCanvas(menu.shot); }}>打开镜界工作台</button>
            <button type="button" disabled={!canMergePrevious} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35" onClick={() => { closeMenu(); onMergeShot(menu.shot, "previous"); }}>合并到上一镜</button>
            <button type="button" disabled={!canMergeNext} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35" onClick={() => { closeMenu(); onMergeShot(menu.shot, "next"); }}>合并到下一镜</button>
            <div className="my-1 border-t border-white/10" />
            <button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-rose-300 hover:bg-rose-500/10" onClick={() => { closeMenu(); onDeleteShot(menu.shot); }}>删除当前镜头</button>
          </div>
        </>
      )}
    </div>
  );
}

type WorksStepViewProps = {
  works: Work[];
  onRefresh: () => void;
  onDelete: (work: Work) => void;
  onDownload: (work: Work) => void;
};

export function WorksStepView({ works, onRefresh, onDelete, onDownload }: WorksStepViewProps) {
  return (
    <div className="glass-card">
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="section-kicker">Final works</p>
          <h3 className="mt-2 text-2xl font-semibold text-white">查看作品成片</h3>
          <p className="mt-2 text-sm leading-7 text-stage-soft">这里会汇总当前分集已经合成出来的作品，方便你复核、下载和清理版本。</p>
        </div>
        <button type="button" className="btn-secondary" onClick={onRefresh}>刷新列表</button>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {works.map((work) => (
          <div key={work.id} className="glass-panel p-3">
            <video src={work.videoUrl} controls className="h-44 w-full rounded-2xl object-cover" />
            <div className="mt-2 font-medium">{work.title}</div>
            <div className="mt-1 text-xs text-stage-soft">{work.clipCount} 个片段 · {work.durationSec}s</div>
            <div className="mt-3 flex gap-2 text-xs">
              <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => onDownload(work)}>下载作品</button>
              <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => onDelete(work)}>删除版本</button>
            </div>
          </div>
        ))}
      </div>
      {!works.length && <div className="rounded-2xl border border-dashed border-white/12 p-6 text-sm text-stage-soft">当前还没有作品，先去“制作”阶段生成视频并合成。</div>}
    </div>
  );
}
