"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

type SourceFile = { id: string; name: string; path: string; extension: string; size: number; text: string; status: "ready" | "error" };
type Episode = { id: string; title: string; content: string };
type LibraryProject = { id?: string; title: string; updatedAt: string; files: SourceFile[]; episodes: Episode[] };

const DEMO_TEXT = `第1集 失控的倒计时

【场景一｜废弃地铁站｜夜】

警报声在黑暗里一遍遍响起。林默举起手电，照见墙上刚刚亮起的红色数字：09:58。

林默：门后的东西醒了。
苏棠：那就别让它走出来。

两人对视一眼，沿着积水的站台向前。远处传来金属拖行的声音。`;
const DEMO_EPISODES: Episode[] = [{ id: "demo-1", title: "第1章 失控的倒计时", content: DEMO_TEXT }];
const DEMO_PROJECT: LibraryProject = { id: "demo-project", title: "末日淘汰赛", updatedAt: "2026-08-13T10:24:00.000Z", files: [{ id: "demo-file", name: "小说_docx / 01-02集.docx", path: "小说_docx", extension: "docx", size: 2480000, text: DEMO_TEXT, status: "ready" }], episodes: DEMO_EPISODES };

function makeId() { return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
function naturalCompare(a: string, b: string) { return a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" }); }
function extensionOf(name: string) { return name.split(".").pop()?.toLowerCase() || "file"; }
function titleFromFile(name: string) {
  const base = name.replace(/\.[^.]+$/, "").trim();
  return base.replace(/^\d+[\s._-]*/, "").trim() || base || "未命名章节";
}
function projectName(files: File[]) {
  const first = files[0] as (File & { webkitRelativePath?: string }) | undefined;
  const path = first?.webkitRelativePath || "";
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length > 1) return parts[0];
  return files.length === 1 ? titleFromFile(files[0].name) : "新剧本";
}
function splitLocally(source: string): Episode[] {
  if (!source.trim()) return [];
  const matches = Array.from(source.matchAll(/(?:^|\n)\s*((?:第\s*(?:\d+|[一二三四五六七八九十百]+)\s*[集话])|EP\s*\d+)[：:\s-]*(.*)(?=\n|$)/gi));
  if (!matches.length) return [{ id: makeId(), title: "第 1 章", content: source.trim() }];
  return matches.map((match, index) => ({ id: makeId(), title: `${match[1]} ${match[2] || ""}`.trim(), content: source.slice(match.index || 0, index + 1 < matches.length ? matches[index + 1].index || source.length : source.length).trim() }));
}
function episodesFromFiles(files: SourceFile[]) {
  const ready = files.filter((file) => file.status === "ready" && file.text.trim());
  return ready.map((file) => ({ id: makeId(), title: titleFromFile(file.name), content: file.text.trim() }));
}
function renderBlocks(content: string) {
  return content.split(/\n+/).map((line, index) => {
    const value = line.trim();
    if (!value) return <div key={index} className="script-blank" />;
    if (/^(第\s*[0-9一二三四五六七八九十百]+\s*[集话章]|EP\s*\d+)/i.test(value)) return <h3 key={index} className="script-episode-heading">{value}</h3>;
    if (/^[【\[].+[】\]]$/.test(value) || /^(INT\.?|EXT\.?|内景|外景|场景)/i.test(value)) return <div key={index} className="script-scene-heading"><span />{value}</div>;
    if (/^[^：:]{1,16}[：:]/.test(value)) { const [speaker, ...rest] = value.split(/[：:]/); return <p key={index} className="script-dialogue"><strong>{speaker}</strong><span>{rest.join("：")}</span></p>; }
    return <p key={index} className="script-paragraph">{value}</p>;
  });
}

export default function ScriptLibrary() {
  const [projects, setProjects] = useState<LibraryProject[]>([DEMO_PROJECT]);
  const [selectedProjectId, setSelectedProjectId] = useState("demo-project");
  const [selectedEpisodeId, setSelectedEpisodeId] = useState("demo-1");
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [organizing, setOrganizing] = useState(false);
  const [notice, setNotice] = useState("演示内容已载入，你可以直接替换为自己的剧本文件");
  const [dragging, setDragging] = useState(false);
  const [remoteAvailable, setRemoteAvailable] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/scripts", { cache: "no-store" }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (cancelled) return;
      if (!response.ok) { setNotice(String(data.error || "剧本服务暂时不可用")); return; }
      setRemoteAvailable(true);
      const remoteProjects = Array.isArray(data.projects) ? data.projects as LibraryProject[] : [];
      if (remoteProjects.length) {
        setProjects(remoteProjects);
        setSelectedProjectId(remoteProjects[0].id || "");
        setSelectedEpisodeId(remoteProjects[0].episodes[0]?.id || "");
        setNotice(`已加载 ${remoteProjects.length} 个公共剧本`);
      } else {
        setNotice("当前还没有保存的剧本，导入后会自动同步到公共剧本库");
      }
    }).catch(() => { if (!cancelled) setNotice("无法连接剧本数据库，请检查服务器配置"); });
    return () => { cancelled = true; };
  }, []);

  const project = projects.find((item) => item.id === selectedProjectId) || projects[0];
  const currentEpisode = project?.episodes.find((item) => item.id === selectedEpisodeId) || project?.episodes[0];
  const visibleProjects = useMemo(() => projects.filter((item) => `${item.title}${item.files.map((file) => file.name).join("")}${item.episodes.map((episode) => `${episode.title}${episode.content}`).join("")}`.toLowerCase().includes(query.toLowerCase())), [projects, query]);
  const visibleEpisodes = useMemo(() => project?.episodes.filter((item) => `${item.title}${item.content}`.toLowerCase().includes(query.toLowerCase())) || [], [project, query]);
  const wordCount = project?.episodes.reduce((sum, item) => sum + item.content.replace(/\s/g, "").length, 0) || 0;
  // 章节导航按当前剧本的完整顺序计算，搜索只影响左侧目录的展示。
  const episodeIndex = project?.episodes.findIndex((item) => item.id === currentEpisode?.id) ?? -1;
  const previousEpisode = episodeIndex > 0 ? project?.episodes[episodeIndex - 1] : undefined;
  const nextEpisode = project && episodeIndex >= 0 && episodeIndex < project.episodes.length - 1 ? project.episodes[episodeIndex + 1] : undefined;

  function selectProject(id: string) {
    const next = projects.find((item) => item.id === id);
    setSelectedProjectId(id);
    setSelectedEpisodeId(next?.episodes[0]?.id || "");
  }

  async function deleteProject(target: LibraryProject) {
    if (!target.id || target.id === "demo-project") { setNotice("演示剧本不能删除"); return; }
    if (!window.confirm(`确定删除剧本《${target.title}》吗？删除后所有访客都无法再查看。`)) return;
    try {
      const response = await fetch(`/api/scripts?id=${encodeURIComponent(target.id)}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(data.error || "删除剧本失败"));
      const remaining = projects.filter((item) => item.id !== target.id);
      const next = remaining.length ? remaining : [DEMO_PROJECT];
      setProjects(next);
      selectProject(next[0].id || "");
      setNotice(`已删除剧本《${target.title}》`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "删除剧本失败"); }
  }

  async function saveProject(next: LibraryProject) {
    if (!remoteAvailable) { setProjects((current) => [next, ...current.filter((item) => item.id !== next.id)]); return next; }
    const response = await fetch("/api/scripts", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(data.error || "保存剧本失败"));
    const saved = data.project as LibraryProject;
    setProjects((current) => [saved, ...current.filter((item) => item.id !== saved.id && item.id !== "demo-project")].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()));
    setSelectedProjectId(saved.id || "");
    setSelectedEpisodeId(saved.episodes[0]?.id || "");
    return saved;
  }

  async function importFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((file) => /\.(docx?|txt|md)$/i.test(file.name)).sort((a, b) => naturalCompare(a.name, b.name));
    if (!files.length) { setNotice("请选择 .docx、.doc、.txt 或 .md 文件"); return; }
    setImporting(true); setNotice(`正在读取 ${files.length} 个文件，每个文件将作为一章...`);
    const parsed: SourceFile[] = [];
    for (const file of files) {
      try {
        const form = new FormData(); form.append("file", file);
        const response = await fetch("/api/parse", { method: "POST", body: form }); const data = await response.json();
        if (!response.ok) throw new Error(data.error || "文件解析失败");
        parsed.push({ id: makeId(), name: file.name, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, extension: extensionOf(file.name), size: file.size, text: String(data.text || "").trim(), status: "ready" });
      } catch { parsed.push({ id: makeId(), name: file.name, path: file.name, extension: extensionOf(file.name), size: file.size, text: "", status: "error" }); }
    }
    // 文件夹导入时，每个文件就是一个独立章节。
    const episodes = episodesFromFiles(parsed);
    if (!episodes.length) { setNotice("文件读取成功，但没有找到可显示的正文"); setImporting(false); return; }
    const nextProject: LibraryProject = { title: projectName(files), updatedAt: new Date().toISOString(), files: parsed, episodes };
    try { await saveProject(nextProject); setNotice(remoteAvailable ? `已新增剧本《${nextProject.title}》，包含 ${episodes.length} 章` : "数据库暂不可用，当前仅在页面中显示"); } catch (error) { setNotice(error instanceof Error ? error.message : "保存剧本失败"); }
    setImporting(false);
  }

  async function organizeWithAI() {
    if (!project) return;
    const source = project.files.filter((file) => file.status === "ready").map((file) => `【文件：${file.path}】\n${file.text}`).join("\n\n");
    if (!source.trim()) { setNotice("请先导入有内容的剧本文件"); return; }
    setOrganizing(true); setNotice("DeepSeek 正在识别章节与场景结构...");
    try {
      const response = await fetch("/api/ai/split-episodes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script: source }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "AI 整理失败");
      const episodes = (data.episodes || []).map((item: { title?: string; content?: string }) => ({ id: makeId(), title: item.title || "未命名章节", content: item.content || "" })).filter((item: Episode) => item.content.trim());
      if (!episodes.length) throw new Error("没有识别到有效内容");
      await saveProject({ ...project, episodes, updatedAt: new Date().toISOString() });
      setNotice(data.provider === "deepseek" ? "DeepSeek 整理完成，已同步到公共剧本库" : "已用本地规则完成初步分章，并同步到公共剧本库");
    } catch (error) { setNotice(error instanceof Error ? error.message : "AI 整理失败，请稍后再试"); } finally { setOrganizing(false); }
  }

  return <div className="script-app">
    <header className="script-topbar"><div className="script-brand"><Link href="/" className="script-brand-mark">叙</Link><div><div className="script-brand-name">公共剧本库</div><div className="script-brand-sub">所有人的故事，共同的阅读空间</div></div></div><nav className="script-nav"><Link href="/scripts" className="active">剧本库</Link><Link href="/h3">H3 制作台</Link><span className="script-user-dot">公</span></nav></header>
    <main className="script-shell">
      <section className="script-header-row"><div><div className="script-eyebrow">PUBLIC SCRIPT LIBRARY / 01</div><h1>把散落的文字，<em>整理成一部作品</em></h1><p>每个上传的文件都会成为一个独立章节。所有访客都能浏览、搜索和继续补充公共剧本库。</p></div><div className="script-stat-strip"><div><strong>{projects.length}</strong><span>部剧本</span></div><div><strong>{project?.episodes.length || 0}</strong><span>当前章节</span></div><div><strong>{wordCount.toLocaleString()}</strong><span>当前字数</span></div></div></section>
      <section className="script-toolbar"><div className="script-project-select"><span className="project-cover">{project?.title?.slice(0, 1) || "剧"}</span><div><span className="toolbar-label">当前剧本</span><strong>{project?.title || "暂无剧本"}</strong></div><span className="chevron">⌄</span></div><div className="script-toolbar-actions"><label className={`script-upload-button ${importing ? "is-loading" : ""}`}><span className="upload-icon">＋</span>{importing ? "读取中..." : "导入剧本"}<input ref={inputRef} type="file" multiple accept=".docx,.doc,.txt,.md" onChange={(event) => event.target.files && importFiles(event.target.files)} /></label><button type="button" className="script-folder-button" onClick={() => folderInputRef.current?.click()} disabled={importing}>▦ 导入文件夹</button><input ref={(node) => { folderInputRef.current = node; node?.setAttribute("webkitdirectory", ""); }} type="file" multiple accept=".docx,.doc,.txt,.md" className="script-folder-input" onChange={(event) => event.target.files && importFiles(event.target.files)} /><button type="button" className="script-ai-button" onClick={organizeWithAI} disabled={organizing || !project}>{organizing ? "整理中..." : "✦ AI 整理章节"}</button></div></section>
      <section className={`script-dropzone ${dragging ? "is-dragging" : ""}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); importFiles(event.dataTransfer.files); }}><div className="drop-icon">↥</div><div><strong>把一部剧本的文件夹拖到这里</strong><span>文件名会作为章节标题，支持 Word、TXT、Markdown</span></div><button type="button" onClick={() => folderInputRef.current?.click()}>选择文件夹</button></section>
      <div className="script-notice"><span className="notice-dot" />{notice}<span className="notice-save">⌘ 公共 PostgreSQL 库</span></div>
      <section className="script-workspace"><aside className="episode-sidebar"><div className="sidebar-heading"><div><span className="script-eyebrow">PUBLIC LIBRARY</span><h2>剧本与章节</h2></div><span className="episode-count">{projects.length}</span></div><div className="search-box"><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索剧本或章节" /></div><div className="project-list">{visibleProjects.map((item) => <div key={item.id} className={`project-item ${item.id === project?.id ? "is-selected" : ""}`}><button type="button" className="project-item-main" onClick={() => selectProject(item.id || "")}><span className="project-item-cover">{item.title.slice(0, 1)}</span><span className="project-item-copy"><strong>{item.title}</strong><small>{item.episodes.length} 章 · {item.files.length} 个文件</small></span><span className="episode-arrow">›</span></button><button type="button" className="project-delete" title="删除剧本" aria-label={`删除剧本 ${item.title}`} onClick={() => deleteProject(item)}>×</button></div>)}{!visibleProjects.length && <div className="empty-search">没有找到匹配剧本</div>}</div><div className="chapter-heading"><span className="script-eyebrow">CHAPTERS</span><strong>{project?.title || "当前剧本"}</strong></div><div className="episode-list">{visibleEpisodes.map((episode, index) => <button type="button" key={episode.id} className={`episode-item ${episode.id === currentEpisode?.id ? "is-selected" : ""}`} onClick={() => setSelectedEpisodeId(episode.id)}><span className="episode-number">{String(index + 1).padStart(2, "0")}</span><span className="episode-copy"><strong>{episode.title}</strong><small>{episode.content.replace(/\s/g, "").length.toLocaleString()} 字</small></span><span className="episode-arrow">›</span></button>)}{!visibleEpisodes.length && <div className="empty-search">没有找到匹配章节</div>}</div><div className="sidebar-footer"><span className="ai-status-dot" />任何人都可以上传<span className="connected">公开可见</span></div></aside><article className="script-reader"><div className="reader-top"><div><span className="script-eyebrow">{project?.title || "PUBLIC SCRIPT"} / CHAPTER {String(Math.max(1, episodeIndex + 1)).padStart(2, "0")}</span><h2>{currentEpisode?.title || "尚未导入章节"}</h2></div><div className="reader-actions"><button type="button" title="复制本章内容" onClick={() => currentEpisode && navigator.clipboard?.writeText(currentEpisode.content)}>▣</button><button type="button" title="切换专注阅读" onClick={() => document.querySelector(".script-reader")?.classList.toggle("is-focus")}>⤢</button></div></div>{currentEpisode ? <div className="script-paper">{renderBlocks(currentEpisode.content)}</div> : <div className="reader-empty"><div>✦</div><strong>导入你的第一部剧本</strong><span>每个文件会自动成为一个可浏览的章节。</span></div>}<nav className="chapter-nav" aria-label="章节导航"><button type="button" className="chapter-nav-button" disabled={!previousEpisode} onClick={() => previousEpisode && setSelectedEpisodeId(previousEpisode.id)}>← 上一章</button><span className="chapter-nav-status">{episodeIndex >= 0 ? `${episodeIndex + 1} / ${project?.episodes.length || 0}` : ""}</span><button type="button" className="chapter-nav-button" disabled={!nextEpisode} onClick={() => nextEpisode && setSelectedEpisodeId(nextEpisode.id)}>下一章 →</button></nav></article></section>
    </main>
  </div>;
}
