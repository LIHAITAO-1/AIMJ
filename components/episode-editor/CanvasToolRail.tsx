"use client";

import type { CanvasGenerationMode, CanvasNodeKind } from "@/lib/episode-editor/canvas";
import { AudioLines, Clapperboard, ImagePlus, LayoutGrid, Plus, Scissors } from "lucide-react";

export type CanvasToolMenu = "image" | "video" | "audio" | "editor" | null;
export type CanvasToolSpec = { label: string; kind: CanvasNodeKind; toolMode: string; generationMode?: CanvasGenerationMode };
export type CanvasNodePosition = { x: number; y: number };

const TOOL_MENUS: Record<Exclude<CanvasToolMenu, null>, { label: string; items: CanvasToolSpec[] }> = {
  image: {
    label: "图片创作",
    items: [
      { label: "文生图", kind: "image-generate", toolMode: "text-to-image", generationMode: "text-to-image" },
      { label: "单图生图", kind: "image-generate", toolMode: "image-to-image", generationMode: "image-to-image" },
      { label: "多图生图", kind: "image-generate", toolMode: "multi-image", generationMode: "multi-image" },
      { label: "风格转绘", kind: "image-generate", toolMode: "style-transfer", generationMode: "style-transfer" },
    ],
  },
  video: {
    label: "视频创作",
    items: [
      { label: "文生视频", kind: "video-generate", toolMode: "text-to-video", generationMode: "text-to-video" },
      { label: "首尾帧生视频", kind: "video-generate", toolMode: "first-last", generationMode: "first-last" },
      { label: "多参考生视频", kind: "video-generate", toolMode: "reference-to-video", generationMode: "reference-to-video" },
      { label: "视频生视频", kind: "video-generate", toolMode: "video-to-video", generationMode: "video-to-video" },
    ],
  },
  audio: {
    label: "音频创作",
    items: [
      { label: "文生音频", kind: "audio-generate", toolMode: "text-to-audio", generationMode: "text-to-audio" },
      { label: "视频生音频", kind: "audio-generate", toolMode: "video-to-audio", generationMode: "video-to-audio" },
    ],
  },
  editor: {
    label: "视频编辑器",
    items: [
      { label: "文本输入", kind: "text", toolMode: "text-input" },
      { label: "图片参考", kind: "image", toolMode: "image-reference" },
      { label: "视频参考", kind: "video", toolMode: "video-reference" },
      { label: "结果预览", kind: "output", toolMode: "output" },
    ],
  },
};

export function CanvasToolRail({ activeMenu, onToggleMenu, onAddNode }: { activeMenu: CanvasToolMenu; onToggleMenu: (menu: CanvasToolMenu) => void; onAddNode: (spec: CanvasToolSpec, position?: CanvasNodePosition) => void }) {
  return (
    <div className="canvas-tool-rail" aria-label="画布工具">
      <button type="button" className="canvas-tool-plus" onClick={() => onToggleMenu(activeMenu ? null : "image")} aria-label="添加画布节点" title="添加节点"><Plus size={18} strokeWidth={2.4} /></button>
      <div className="canvas-tool-divider" />
      <ToolButton label="图片创作" icon={<ImagePlus size={18} />} active={activeMenu === "image"} onClick={() => onToggleMenu(activeMenu === "image" ? null : "image")} />
      <ToolButton label="视频创作" icon={<Clapperboard size={18} />} active={activeMenu === "video"} onClick={() => onToggleMenu(activeMenu === "video" ? null : "video")} />
      <ToolButton label="音频创作" icon={<AudioLines size={18} />} active={activeMenu === "audio"} onClick={() => onToggleMenu(activeMenu === "audio" ? null : "audio")} />
      <div className="canvas-tool-divider" />
      <ToolButton label="视频编辑器" icon={<Scissors size={18} />} active={activeMenu === "editor"} onClick={() => onToggleMenu(activeMenu === "editor" ? null : "editor")} />
      <ToolButton label="画布整理" icon={<LayoutGrid size={18} />} active={false} onClick={() => onAddNode({ label: "整理备注", kind: "text", toolMode: "canvas-note" })} />
      {activeMenu && (
        <div className="canvas-tool-popover">
          <strong>{TOOL_MENUS[activeMenu].label}</strong>
          {TOOL_MENUS[activeMenu].items.map((item) => <button key={item.toolMode} type="button" onClick={() => { onAddNode(item); onToggleMenu(null); }}>{item.label}</button>)}
        </div>
      )}
    </div>
  );
}

function ToolButton({ label, icon, active, onClick }: { label: string; icon: React.ReactNode; active: boolean; onClick: () => void }) {
  return <button type="button" className={`canvas-tool-button ${active ? "is-active" : ""}`} onClick={onClick} aria-label={label} title={label}><span aria-hidden="true">{icon}</span></button>;
}
