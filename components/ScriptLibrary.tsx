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

两人对视一眼，沿着积水的站台向前。远处传来金属拖行的声音。

第2集 盲区

【场景一｜控制中心｜日】

所有监控同时熄灭。苏棠从桌下摸出一枚旧磁带，背面写着林默的名字。

苏棠：你早就知道这里会变成这样？
林默：我只知道，真正的比赛还没开始。`;
const DEMO_EPISODES: Episode[] = [
  { id: "demo-1", title: "第1集 失控的倒计时", content: DEMO_TEXT.split("第2集")[0].trim() },
  { id: "demo-2", title: "第2集 盲区", content: DEMO_TEXT.slice(DEMO_TEXT.indexOf("第2集")).trim() },
];

function makeId() { return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
function naturalCompare(a: string, b: string) { return a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" }); }
function extensionOf(name: string) { return name.split(".").pop()?.toLowerCase() || "file"; }
function projectName(files: File[]) {
  const path = (files[0] as (File & { webkitRelativePath?: string }) | undefined)?.webkitRelativePath || "";
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts[0] : "未命名剧本";
}
function splitLocally(source: string): Episode[] {
  if (!source.trim()) return [];
  const matches = Array.from(source.matchAll(/(?:^|\n)\s*((?:第\s*(?:\d+|[一二三四五六七八九十百]+)\s*[集话])|EP\s*\d+)[：:\s-]*(.*)(?=\n|$)/gi));
  if (!matches.length) return [{ id: makeId(), title: "第 1 集", content: source.trim() }];
  return matches.map((match, index) => ({ id: makeId(), title: `${match[1]} ${match[2] || ""}`.trim(), content: source.slice(match.index || 0, index + 1 < matches.length ? matches[index + 1].index || source.length : source.length).trim() }));
}
function renderBlocks(content: string) {
  return content.split(/\n+/).map((line, index) => {
    const value = line.trim();
    if (!value) return <div key={index} className="script-blank" />;
    if (/^(第\s*[0-9一二三四五六七八九十百]+\s*[集话]|EP\s*\d+)/i.test(value)) return <h3 key={index} className="script-episode-heading">{value}</h3>;
    if (/^[【\[].+[】\]]$/.test(value) || /^(INT\.?|EXT\.?|内景|外景|场景)/i.test(value)) return <div key={index} className="script-scene-heading"><span />{value}</div>;
    if (/^[^：:]{1,16}[：:]/.test(value)) { const [speaker, ...rest] = value.split(/[：:]/); return <p key={index} className="script-dialogue"><strong>{speaker}</strong><span>{rest.join("：")}</span></p>; }
    return <p key={index} className="script-paragraph">{value}</p>;
  });
}

export default function ScriptLibrary() {
  const [project, setProject] = useState<LibraryProject>({ title: "末日淘汰赛", updatedAt: "2026-08-13T10:24:00.000Z", files: [{ id: "demo-file", name: "小说_docx / 01-02集.docx", path: "小说_docx", extension: "docx", size: 2480000, text: DEMO_TEXT, status: "ready" }], episodes: DEMO_EPISODES });
  const [selectedEpisode, setSelectedEpisode] = useState("demo-1");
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
      if (response.ok) {
        setRemoteAvailable(true);
        const first = Array.isArray(data.projects) ? data.projects[0] as LibraryProject | undefined : undefined;
        if (first) {
          setProject(first);
          setSelectedEpisode(first.episodes[0]?.id || "");
          setNotice("已从 PostgreSQL 加载你的剧本");
        } else {
          setNotice("当前还没有保存的剧本，导入后会自动保存到 PostgreSQL");
        }
      } else if (response.status === 401) {
        setNotice("请先登录，导入后的剧本才能保存到 PostgreSQL");
      } else {
        setNotice(String(data.error || "剧本服务暂时不可用"));
      }
    }).catch(() => { if (!cancelled) setNotice("无法连接剧本数据库，请检查服务器配置"); });
    return () => { cancelled = true; };
  }, []);

  async function saveProject(next: LibraryProject) {
    setProject(next);
    if (!remoteAvailable) return;
    const response = await fetch("/api/scripts", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(data.error || "保存剧本失败"));
    if (data.project) setProject(data.project as LibraryProject);
  }

  const currentEpisode = project.episodes.find((item) => item.id === selectedEpisode) || project.episodes[0];
  const visibleEpisodes = useMemo(() => project.episodes.filter((item) => `${item.title}${item.content}`.toLowerCase().includes(query.toLowerCase())), [project.episodes, query]);
  const wordCount = project.episodes.reduce((sum, item) => sum + item.content.replace(/\s/g, "").length, 0);

  async function importFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((file) => /\.(docx?|txt|md)$/i.test(file.name)).sort((a, b) => naturalCompare(a.name, b.name));
    if (!files.length) { setNotice("请选择 .docx、.doc、.txt 或 .md 文件"); return; }
    setImporting(true); setNotice(`正在读取 ${files.length} 个文件...`);
    const parsed: SourceFile[] = []; const texts: string[] = [];
    for (const file of files) {
      try { const form = new FormData(); form.append("file", file); const response = await fetch("/api/parse", { method: "POST", body: form }); const data = await response.json(); if (!response.ok) throw new Error(data.error || "文件解析失败"); const text = String(data.text || "").trim(); texts.push(text); parsed.push({ id: makeId(), name: file.name, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, extension: extensionOf(file.name), size: file.size, text, status: "ready" }); } catch { parsed.push({ id: makeId(), name: file.name, path: file.name, extension: extensionOf(file.name), size: file.size, text: "", status: "error" }); }
    }
    const fallback = splitLocally(texts.filter(Boolean).join("\n\n"));
    const nextProject: LibraryProject = { ...project, title: project.title === "末日淘汰赛" && projectName(files) !== "未命名剧本" ? projectName(files) : project.title, updatedAt: new Date().toISOString(), files: [...project.files.filter((item) => item.id !== "demo-file"), ...parsed], episodes: fallback.length ? fallback : project.episodes };
    try {
      await saveProject(nextProject);
      if (fallback.length) setSelectedEpisode(fallback[0].id);
      setNotice(remoteAvailable ? `已导入 ${parsed.length} 个文件并保存到 PostgreSQL` : `已导入 ${parsed.length} 个文件；登录后可保存到 PostgreSQL`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "保存剧本失败"); }
    setImporting(false);
  }

  async function organizeWithAI() {
    const source = project.files.filter((file) => file.status === "ready").map((file) => `【文件：${file.path}】\n${file.text}`).join("\n\n");
    if (!source.trim()) { setNotice("请先导入有内容的剧本文件"); return; }
    setOrganizing(true); setNotice("DeepSeek 正在识别集数与场景结构...");
    try { const response = await fetch("/api/ai/split-episodes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script: source }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || "AI 整理失败"); const episodes = (data.episodes || []).map((item: { title?: string; content?: string }) => ({ id: makeId(), title: item.title || "未命名一集", content: item.content || "" })).filter((item: Episode) => item.content.trim()); if (!episodes.length) throw new Error("没有识别到有效内容"); await saveProject({ ...project, episodes, updatedAt: new Date().toISOString() }); setSelectedEpisode(episodes[0].id); setNotice(data.provider === "deepseek" ? "DeepSeek 整理完成，已保存到 PostgreSQL" : "已用本地规则完成初步分集，并保存到 PostgreSQL"); } catch (error) { setNotice(error instanceof Error ? error.message : "AI 整理失败，请稍后再试"); } finally { setOrganizing(false); }
  }

  return <div className="script-app">
    <header className="script-topbar"><div className="script-brand"><Link href="/" className="script-brand-mark">叙</Link><div><div className="script-brand-name">剧本库</div><div className="script-brand-sub">你的故事，值得被好好整理</div></div></div><nav className="script-nav"><Link href="/scripts" className="active">剧本库</Link><Link href="/h3">H3 制作台</Link><span className="script-user-dot">剧</span></nav></header>
    <main className="script-shell">
      <section className="script-header-row"><div><div className="script-eyebrow">SCRIPT LIBRARY / 01</div><h1>把散落的文字，<em>整理成一部作品</em></h1><p>批量导入剧本文件，按集阅读、搜索与管理。需要时交给 DeepSeek，帮你快速梳理顺序。</p></div><div className="script-stat-strip"><div><strong>{project.episodes.length}</strong><span>集内容</span></div><div><strong>{wordCount.toLocaleString()}</strong><span>字数</span></div><div><strong>{project.files.length}</strong><span>源文件</span></div></div></section>
      <section className="script-toolbar"><div className="script-project-select"><span className="project-cover">末</span><div><span className="toolbar-label">当前剧本</span><strong>{project.title}</strong></div><span className="chevron">⌄</span></div><div className="script-toolbar-actions"><label className={`script-upload-button ${importing ? "is-loading" : ""}`}><span className="upload-icon">＋</span>{importing ? "读取中..." : "导入文件"}<input ref={inputRef} type="file" multiple accept=".docx,.doc,.txt,.md" onChange={(event) => event.target.files && importFiles(event.target.files)} /></label><button type="button" className="script-folder-button" onClick={() => folderInputRef.current?.click()} disabled={importing}>▦ 导入文件夹</button><input ref={(node) => { folderInputRef.current = node; node?.setAttribute("webkitdirectory", ""); }} type="file" multiple accept=".docx,.doc,.txt,.md" className="script-folder-input" onChange={(event) => event.target.files && importFiles(event.target.files)} /><button type="button" className="script-ai-button" onClick={organizeWithAI} disabled={organizing}>{organizing ? "整理中..." : "✦ AI 整理顺序"}</button></div></section>
      <section className={`script-dropzone ${dragging ? "is-dragging" : ""}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); importFiles(event.dataTransfer.files); }}><div className="drop-icon">↥</div><div><strong>把剧本文件拖到这里</strong><span>支持 Word、TXT、Markdown，可一次选择多个文件</span></div><button type="button" onClick={() => inputRef.current?.click()}>选择文件</button></section>
      <div className="script-notice"><span className="notice-dot" />{notice}<span className="notice-save">⌘ PostgreSQL 持久化</span></div>
      <section className="script-workspace"><aside className="episode-sidebar"><div className="sidebar-heading"><div><span className="script-eyebrow">READING LIST</span><h2>分集目录</h2></div><span className="episode-count">{project.episodes.length}</span></div><div className="search-box"><span>⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索集数或内容" /></div><div className="episode-list">{visibleEpisodes.map((episode, index) => <button type="button" key={episode.id} className={`episode-item ${episode.id === currentEpisode?.id ? "is-selected" : ""}`} onClick={() => setSelectedEpisode(episode.id)}><span className="episode-number">{String(index + 1).padStart(2, "0")}</span><span className="episode-copy"><strong>{episode.title.replace(/^(第\s*[0-9一二三四五六七八九十百]+\s*[集话]|EP\s*\d+)[：:\s]*/i, "") || episode.title}</strong><small>{episode.content.replace(/\s/g, "").length.toLocaleString()} 字</small></span><span className="episode-arrow">›</span></button>)}{!visibleEpisodes.length && <div className="empty-search">没有找到匹配内容</div>}</div><div className="sidebar-footer"><span className="ai-status-dot" />DeepSeek 整理服务<span className="connected">已就绪</span></div></aside><article className="script-reader"><div className="reader-top"><div><span className="script-eyebrow">EPISODE {String(Math.max(1, visibleEpisodes.findIndex((item) => item.id === currentEpisode?.id) + 1)).padStart(2, "0")}</span><h2>{currentEpisode?.title || "尚未导入剧本"}</h2></div><div className="reader-actions"><button type="button" title="复制本集内容" onClick={() => currentEpisode && navigator.clipboard?.writeText(currentEpisode.content)}>▣</button><button type="button" title="切换专注阅读" onClick={() => document.querySelector(".script-reader")?.classList.toggle("is-focus")}>⤢</button></div></div>{currentEpisode ? <div className="script-paper">{renderBlocks(currentEpisode.content)}</div> : <div className="reader-empty"><div>✦</div><strong>导入你的第一份剧本</strong><span>整理好之后，这里会成为你的专属阅读空间。</span></div>}</article></section>
    </main>
  </div>;
}
