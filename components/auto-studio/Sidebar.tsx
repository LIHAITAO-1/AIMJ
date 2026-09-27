"use client";

import type { StudioProject, Tab } from "@/lib/auto-studio/types";

type AutoSidebarProps = {
  projects: StudioProject[];
  activeProjectId: string;
  tab: Tab;
  onCreateProject: () => void;
  onSwitchProject: (project: StudioProject) => void;
  onTabChange: (tab: Tab) => void;
  counts: { characters: number; scenes: number; props: number; shots: number };
};

export function AutoSidebar({ projects, activeProjectId, tab, onCreateProject, onSwitchProject, onTabChange, counts }: AutoSidebarProps) {
  const navItem = (id: Tab, icon: string, label: string, count?: number) => (
    <button type="button" className={`auto-nav-item ${tab === id ? "is-active" : ""}`} onClick={() => onTabChange(id)}>
      <span className="auto-nav-icon">{icon}</span>
      <span>{label}</span>
      {typeof count === "number" && <b>{count}</b>}
    </button>
  );

  return (
    <aside className="auto-sidebar">
      <div className="auto-logo">
        <img src="/icon.svg" alt="叮咛短剧图标" />
        <div><strong>AUTO</strong><small>剧本视频工作台</small></div>
      </div>
      <button type="button" className="auto-new-script" onClick={onCreateProject}><span>＋</span> 新建剧本</button>
      <div className="auto-nav-label">工作台</div>
      <div className="auto-script-nav">
        <button type="button" className={`auto-nav-item ${tab === "script" ? "is-active" : ""}`} aria-haspopup="listbox" onClick={() => onTabChange("script")}>
          <span className="auto-nav-icon">▤</span><span>剧本</span><span className="auto-script-nav-arrow" aria-hidden="true">›</span><b>{projects.length}</b>
        </button>
        <div className="auto-script-selector" role="listbox" aria-label="选择剧本">
          <div className="auto-script-selector-head"><strong>全部剧本</strong><span>{projects.length} 个</span></div>
          <div className="auto-script-selector-list">
            {projects.map((project) => (
              <button type="button" key={project.id} role="option" aria-selected={project.id === activeProjectId} className={project.id === activeProjectId ? "is-active" : ""} onClick={() => onSwitchProject(project)}>
                <span>{project.title || "未命名剧本"}</span><small>{project.shots.length ? `${project.shots.length} 个分镜` : "空白剧本"}</small>
              </button>
            ))}
          </div>
        </div>
      </div>
      {navItem("characters", "◎", "角色", counts.characters)}
      {navItem("scenes", "⌂", "场景", counts.scenes)}
      {navItem("props", "▣", "道具", counts.props)}
      {navItem("storyboard", "▦", "分镜", counts.shots)}
      {/* 工具入口紧跟分镜，集中放置视频生成与处理工具。 */}
      {navItem("tools", "\u2727", "\u5de5\u5177")}
      <div className="auto-sidebar-divider" />
      <div className="auto-nav-label">生成</div>
      {navItem("settings", "⚙", "生成配置")}
      <div className="auto-sidebar-footer"><span className="status-dot" /> <span>算力服务已连接</span><small>v0.1</small></div>
    </aside>
  );
}
