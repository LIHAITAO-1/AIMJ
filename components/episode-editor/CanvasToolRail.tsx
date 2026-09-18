"use client";

import type { CanvasNodeKind } from "@/lib/episode-editor/canvas";

export type CanvasToolMenu = "image" | "video" | "audio" | "editor" | null;
export type CanvasToolSpec = { label: string; kind: CanvasNodeKind; toolMode: string };

const TOOL_MENUS: Record<Exclude<CanvasToolMenu, null>, { label: string; items: CanvasToolSpec[] }> = {
  image: {
    label: "图片创作",
    items: [
      { label: "文生图", kind: "image-generate", toolMode: "text-to-image" },
      { label: "单图生图", kind: "image-generate", toolMode: "image-to-image" },
      { label: "多图生图", kind: "image-generate", toolMode: "multi-image" },
      { label: "风格转绘", kind: "image-generate", toolMode: "style-transfer" },
    ],
  },
  video: {
    label: "视频创作",
    items: [
      { label: "文生视频", kind: "video-generate", toolMode: "text-to-video" },
      { label: "首尾帧生视频", kind: "video-generate", toolMode: "first-last" },
      { label: "参考生视频", kind: "video-generate", toolMode: "reference-to-video" },
      { label: "视频生视频", kind: "video-generate", toolMode: "video-to-video" },
    ],
  },
  audio: {
    label: "音频创作",
    items: [
      { label: "文生音效", kind: "audio-generate", toolMode: "text-to-audio" },
      { label: "视频生音效", kind: "audio-generate", toolMode: "video-to-audio" },
    ],
  },
  editor: {
    label: "视频编辑器",
    items: [
      { label: "文本输入", kind: "text", toolMode: "text-input" },
      { label: "图片参考", kind: "image", toolMode: "image-reference" },
      { label: "结果预览", kind: "output", toolMode: "output" },
    ],
  },
};

export function CanvasToolRail({ activeMenu, onToggleMenu, onAddNode }: { activeMenu: CanvasToolMenu; onToggleMenu: (menu: CanvasToolMenu) => void; onAddNode: (spec: CanvasToolSpec) => void }) {
  return (
    <div className="canvas-tool-rail" aria-label="画布工具">
      <button type="button" className="canvas-tool-plus" onClick={() => onToggleMenu(activeMenu ? null : "image")} aria-label="添加画布节点" title="添加节点">＋</button>
      <div className="canvas-tool-divider" />
      <ToolButton label="图片创作" icon="▧" active={activeMenu === "image"} onClick={() => onToggleMenu(activeMenu === "image" ? null : "image")} />
      <ToolButton label="视频创作" icon="▷" active={activeMenu === "video"} onClick={() => onToggleMenu(activeMenu === "video" ? null : "video")} />
      <ToolButton label="音频创作" icon="⌁" active={activeMenu === "audio"} onClick={() => onToggleMenu(activeMenu === "audio" ? null : "audio")} />
      <div className="canvas-tool-divider" />
      <ToolButton label="视频编辑器" icon="▦" active={activeMenu === "editor"} onClick={() => onToggleMenu(activeMenu === "editor" ? null : "editor")} />
      <ToolButton label="画布整理" icon="⌗" active={false} onClick={() => onAddNode({ label: "整理备注", kind: "text", toolMode: "canvas-note" })} />
      {activeMenu && (
        <div className="canvas-tool-popover">
          <strong>{TOOL_MENUS[activeMenu].label}</strong>
          {TOOL_MENUS[activeMenu].items.map((item) => <button key={item.toolMode} type="button" onClick={() => { onAddNode(item); onToggleMenu(null); }}>{item.label}</button>)}
        </div>
      )}
    </div>
  );
}

function ToolButton({ label, icon, active, onClick }: { label: string; icon: string; active: boolean; onClick: () => void }) {
  return <button type="button" className={`canvas-tool-button ${active ? "is-active" : ""}`} onClick={onClick} aria-label={label} title={label}><span aria-hidden="true">{icon}</span></button>;
}
