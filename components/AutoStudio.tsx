"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Tab = "script" | "characters" | "scenes" | "storyboard" | "settings";
type ModelKey = "h3" | "seedance-mini" | "seedance-pro";
type ShotStatus = "idle" | "queued" | "processing" | "ready" | "failed" | "stopped";

type Character = {
  id: string;
  name: string;
  gender: string;
  age: string;
  role: string;
  description: string;
  backstory: string;
  image: string;
};

type Scene = {
  id: string;
  name: string;
  time: string;
  description: string;
  image: string;
};

type Shot = {
  id: string;
  number: number;
  sceneNo: string;
  time: string;
  sceneId: string;
  characterIds: string[];
  duration: number;
  continuity: boolean;
  story: string;
  camera: string;
  status: ShotStatus;
  videoUrl: string;
  error: string;
};

type StudioProject = {
  id: string;
  title: string;
  script: string;
  characters: Character[];
  scenes: Scene[];
  shots: Shot[];
  model: ModelKey;
  ratio: string;
  autoDownload: boolean;
  inheritPreviousShot: boolean;
  updatedAt: string;
};

const PROJECT_STORAGE_KEY = "aimj:auto-projects";

const SAMPLE_SCRIPT = `# 第一季分镜剧本（第1-20集）

## 第1集（全班倒数）
### 1-1 日/内 教室
出场人物：沈默、顾承泽、林知夏、班主任、同学
【特写】讲台里，一张被揉皱的全国竞赛报名表。顾承泽把报名表夹出来，举到沈默面前。
顾承泽（笑）：全国竞赛的报名表，怎么会在垃圾桶里？
沈默（平静）：资格不是你说了算。

### 1-2 日/外 校园走廊
出场人物：沈默、林知夏、周野
林知夏把笔记递给沈默：你真的要放弃？
沈默低头：我只是还没找到赢的方法。

### 1-3 日/内 沈家厨房
出场人物：沈默、沈母
沈默把成绩单压在桌角，打开饭盒，里面只有半碗白粥。
沈母（端来咸菜）：今天先吃这个，明天妈发工资就买肉。
沈默看着她手上的创可贴：你的手怎么了？
沈母缩回手：洗碗碰了一下，不碍事。

### 1-4 夜/内 沈默房间
出场人物：沈默、沈母
台灯下，沈默把错题按题型分成三摞。手机屏幕亮起，群里有人发来顾承泽的比赛训练照。
沈默按灭屏幕，重新拿起笔：我会参加。`;

const characterSeed: Character[] = [
  { id: "shen-mo", name: "沈默", gender: "男", age: "17岁", role: "主角 / 高中生", description: "黑色短发，清瘦挺拔，校服穿得整洁，眼神安静而专注。", backstory: "成绩长期垫底，却拥有异常清晰的记忆力，习惯把情绪藏在行动里。", image: "/styles/real/01.jpg" },
  { id: "shen-mu", name: "沈母", gender: "女", age: "43岁", role: "母亲 / 下岗工人", description: "短发，面容疲惫但温和，旧针织衫，手指上贴着创可贴。", backstory: "独自抚养沈默，嘴上总说不碍事，心里把儿子的每一步都看得很重。", image: "/styles/real/02.jpg" },
  { id: "lin-zhi-xia", name: "林知夏", gender: "女", age: "17岁", role: "同桌 / 朋友", description: "利落的黑色长发，校服外搭浅色针织衫，目光明亮直接。", backstory: "班级里最早发现沈默能力的人，愿意给他一张重新开始的草稿纸。", image: "/styles/anime/03.jpg" },
  { id: "gu-cheng-ze", name: "顾承泽", gender: "男", age: "18岁", role: "对手 / 年级第一", description: "短发，身形挺拔，制服剪裁利落，笑容克制又带着优越感。", backstory: "习惯站在第一名的位置，不相信有人可以突然改变排名。", image: "/styles/urban/01.jpg" },
  { id: "zhou-ye", name: "周野", gender: "男", age: "17岁", role: "朋友 / 篮球队员", description: "高个子，短寸头，运动外套，动作幅度大，气氛活跃。", backstory: "看起来粗线条，关键时刻总是最先站到朋友身边。", image: "/styles/3d/04.jpg" },
];

const sceneSeed: Scene[] = [
  { id: "classroom", name: "教室", time: "日 / 内", description: "旧教学楼的普通教室，黑板与课桌形成整齐纵深，午后的硬光从窗侧切入，空气里有粉笔灰。", image: "/styles/urban/02.jpg" },
  { id: "corridor", name: "校园走廊", time: "日 / 外", description: "教学楼连接走廊，白色栏杆、公告栏和远处操场构成连续背景，风把纸张边角轻轻掀起。", image: "/styles/urban/03.jpg" },
  { id: "kitchen", name: "沈家厨房", time: "日 / 内", description: "狭小的旧厨房，暖白灯照在木桌和搪瓷饭盒上，墙面有生活留下的细小痕迹，安静而真实。", image: "/styles/illustration/02.jpg" },
  { id: "bedroom", name: "沈默房间", time: "夜 / 内", description: "窄小的学生房间，书桌、错题本与单盏台灯形成明确的光影焦点，窗外是深蓝色夜色。", image: "/styles/real/01.jpg" },
];

function makeSeedShots(): Shot[] {
  return [
    { id: "shot-1", number: 1, sceneNo: "1-1", time: "日 / 内", sceneId: "classroom", characterIds: ["shen-mo", "gu-cheng-ze", "lin-zhi-xia"], duration: 8, continuity: false, story: "特写讲台里的报名表。顾承泽从垃圾桶里夹出被揉皱的报名表，举到沈默面前，周围同学的笑声压过风扇声。", camera: "从报名表特写缓慢上摇到沈默的眼睛，最后停在两人的视线交锋。", status: "idle", videoUrl: "", error: "" },
    { id: "shot-2", number: 2, sceneNo: "1-1", time: "日 / 内", sceneId: "classroom", characterIds: ["shen-mo", "gu-cheng-ze"], duration: 7, continuity: false, story: "顾承泽带着嘲讽把报名表递近，沈默伸手接回，动作克制，教室里的喧闹逐渐变成背景。", camera: "保持中近景，轻微推近沈默的手与报名表，焦点从顾承泽脸上转到沈默。", status: "idle", videoUrl: "", error: "" },
    { id: "shot-3", number: 3, sceneNo: "1-2", time: "日 / 外", sceneId: "corridor", characterIds: ["shen-mo", "lin-zhi-xia", "zhou-ye"], duration: 9, continuity: false, story: "林知夏在走廊追上沈默，把整理好的笔记递给他。周野从后方拍了拍沈默的肩膀，三人一起看向教学楼尽头。", camera: "侧向跟拍三人行走，经过窗格时让阳光在脸上产生连续的明暗变化。", status: "idle", videoUrl: "", error: "" },
    { id: "shot-4", number: 4, sceneNo: "1-3", time: "日 / 内", sceneId: "kitchen", characterIds: ["shen-mo", "shen-mu"], duration: 10, continuity: false, story: "沈默把成绩单压在桌角，打开饭盒，里面只有半碗白粥。沈母端来一碟咸菜，笑着说今天先吃这个。", camera: "从饭盒俯拍切到沈母手上的创可贴，再回到沈默低头克制的表情。", status: "idle", videoUrl: "", error: "" },
    { id: "shot-5", number: 5, sceneNo: "1-3", time: "日 / 内", sceneId: "kitchen", characterIds: ["shen-mo", "shen-mu"], duration: 8, continuity: false, story: "沈默看见沈母手上的创可贴，抬头问她怎么了。沈母下意识缩回手，转身去收拾灶台，母子之间留下一秒沉默。", camera: "沿桌面横移，从创可贴移动到沈默的视线，再跟随沈母转身落到厨房深处。", status: "idle", videoUrl: "", error: "" },
    { id: "shot-6", number: 6, sceneNo: "1-4", time: "夜 / 内", sceneId: "bedroom", characterIds: ["shen-mo"], duration: 12, continuity: false, story: "台灯下，沈默把错题按题型分成三摞。手机亮起，群里出现顾承泽的训练照，他按灭屏幕，重新拿起笔。", camera: "固定中景开始，慢慢推向桌面上的错题本与笔尖，最后停在写下的‘我会参加’。", status: "idle", videoUrl: "", error: "" },
];
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("图片读取失败"));
    reader.readAsDataURL(file);
  });
}

function downloadUrl(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.target = "_blank";
  link.rel = "noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function fallbackEntities(script: string) {
  const names = ["沈默", "沈母", "林知夏", "顾承泽", "周野", "班主任", "同学"].filter((name) => script.includes(name));
  const scenes = sceneSeed.filter((scene) => script.includes(scene.name));
  return {
    characters: names.map((name) => characterSeed.find((item) => item.name === name) || {
      id: `character-${name}`, name, gender: "未知", age: "未知", role: "剧本角色", description: "请补充角色外观、服装与气质设定。", backstory: "根据剧本自动提取的角色。", image: "/styles/illustration/01.jpg",
    }),
    scenes: scenes.length ? scenes : sceneSeed.slice(0, 3),
  };
}

function fallbackShots(script: string, sourceCharacters: Character[], sourceScenes: Scene[]): Shot[] {
  const blocks = script.split(/(?=^###\s)/m).map((block) => block.trim()).filter(Boolean).slice(0, 20);
  const source = blocks.length ? blocks : [script.trim()];
  return source.map((block, index) => {
    const heading = block.match(/^###\s+([^\n]+)/)?.[1] || "1-1 日/内 教室";
    const scene = sourceScenes.find((item) => heading.includes(item.name)) || sourceScenes[index % Math.max(1, sourceScenes.length)];
    const sceneNo = heading.match(/(\d+[-－]\d+)/)?.[1] || `1-${index + 1}`;
    const lines = block.split(/\n+/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && !line.startsWith("出场人物"));
    const cast = sourceCharacters.filter((item) => block.includes(item.name)).map((item) => item.id);
    return { id: `fallback-shot-${Date.now()}-${index}`, number: index + 1, sceneNo, time: scene?.time || "日 / 内", sceneId: scene?.id || sourceScenes[0]?.id || "", characterIds: cast, duration: 8, continuity: false, story: lines.slice(0, 3).join(" ").slice(0, 220) || "根据剧本自动生成镜头内容。", camera: "固定中景，保持人物、场景与动作连续。", status: "idle" as ShotStatus, videoUrl: "", error: "" };
  });
}

function makeEmptyProject(id = `project-${Date.now()}`): StudioProject {
  return {
    id,
    title: "新剧本",
    script: "",
    characters: [],
    scenes: [],
    shots: [],
    model: "h3",
    ratio: "16:9",
    autoDownload: true,
    inheritPreviousShot: false,
    updatedAt: new Date().toISOString(),
  };
}

function makeSampleProject(): StudioProject {
  return {
    ...makeEmptyProject("project-super-memory"),
    title: "超人记忆",
    script: SAMPLE_SCRIPT,
    characters: characterSeed,
    scenes: sceneSeed,
    shots: makeSeedShots(),
  };
}

export default function AutoStudio() {
  const [tab, setTab] = useState<Tab>("script");
  const [projects, setProjects] = useState<StudioProject[]>(() => [makeSampleProject()]);
  const [activeProjectId, setActiveProjectId] = useState("project-super-memory");
  const [title, setTitle] = useState("超人记忆");
  const [script, setScript] = useState(SAMPLE_SCRIPT);
  const [characters, setCharacters] = useState(characterSeed);
  const [scenes, setScenes] = useState(sceneSeed);
  const [shots, setShots] = useState(makeSeedShots);
  const [selectedCharacter, setSelectedCharacter] = useState<Character | null>(null);
  const [selectedScene, setSelectedScene] = useState<Scene | null>(null);
  const [model, setModel] = useState<ModelKey>("h3");
  const [ratio, setRatio] = useState("16:9");
  const [autoDownload, setAutoDownload] = useState(true);
  const [inheritPreviousShot, setInheritPreviousShot] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [notice, setNotice] = useState("已载入示例剧本，可直接调整后生成");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const generating = useRef(new Set<string>());
  const stopped = useRef(new Set<string>());
  const projectsHydrated = useRef(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(PROJECT_STORAGE_KEY);
      const savedProjects = saved ? JSON.parse(saved) as StudioProject[] : [];
      if (Array.isArray(savedProjects) && savedProjects.length) {
        const savedActiveId = window.localStorage.getItem(`${PROJECT_STORAGE_KEY}:active`) || savedProjects[0].id;
        const activeProject = savedProjects.find((project) => project.id === savedActiveId) || savedProjects[0];
        setProjects(savedProjects);
        setActiveProjectId(activeProject.id);
        setTitle(activeProject.title);
        setScript(activeProject.script);
        setCharacters(activeProject.characters);
        setScenes(activeProject.scenes);
        const hasContinuitySetting = typeof activeProject.inheritPreviousShot === "boolean";
        setShots(hasContinuitySetting ? activeProject.shots : activeProject.shots.map((shot) => ({ ...shot, continuity: false })));
        setModel(activeProject.model);
        setRatio(activeProject.ratio);
        setAutoDownload(activeProject.autoDownload);
        setInheritPreviousShot(hasContinuitySetting ? activeProject.inheritPreviousShot : false);
      }
    } catch {
      // 本地缓存损坏时保留默认示例剧本，避免阻塞页面使用。
    } finally {
      projectsHydrated.current = true;
    }
  }, []);

  useEffect(() => {
    if (!projectsHydrated.current) return;
    setProjects((current) => {
      const next = current.map((project) => project.id === activeProjectId
        ? { ...project, title, script, characters, scenes, shots, model, ratio, autoDownload, inheritPreviousShot, updatedAt: new Date().toISOString() }
        : project);
      window.localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(next));
      window.localStorage.setItem(`${PROJECT_STORAGE_KEY}:active`, activeProjectId);
      return next;
    });
  }, [activeProjectId, title, script, characters, scenes, shots, model, ratio, autoDownload, inheritPreviousShot]);

  const characterMap = useMemo(() => new Map(characters.map((item) => [item.id, item])), [characters]);
  const sceneMap = useMemo(() => new Map(scenes.map((item) => [item.id, item])), [scenes]);
  const readyCount = shots.filter((shot) => shot.status === "ready").length;
  const activeCount = shots.filter((shot) => shot.status === "processing" || shot.status === "queued").length;

  async function readScriptFile(file: File) {
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/parse", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "剧本解析失败");
      setScript(String(data.text || ""));
      if (!title || title === "超人记忆") setTitle(file.name.replace(/\.[^.]+$/, ""));
      setNotice(`已解析 ${file.name}，点击“识别角色与场景”继续`);
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : "剧本解析失败");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function analyzeScript() {
    if (!script.trim()) { setError("请先上传或粘贴剧本"); return; }
    setAnalyzing(true);
    setError("");
    try {
      const entityResponse = await fetch("/api/ai/extract-character-scenes", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script }),
      });
      const entityData = await entityResponse.json();
      if (!entityResponse.ok) throw new Error(entityData.error || "角色场景识别失败");
      const fallback = fallbackEntities(script);
      const nextCharacters: Character[] = (entityData.characters || []).map((item: Partial<Character> & { ageGroup?: string }, index: number) => ({
        id: characterSeed.find((seed) => seed.name === item.name)?.id || `character-${index}-${item.name}`,
        name: String(item.name || "未命名角色"), gender: String(item.gender || "未知"), age: String(item.ageGroup || "未知"), role: "剧本角色",
        description: String(item.description || "请补充角色外观与服装设定。"), backstory: String(item.backstory || ""), image: characterSeed[index % characterSeed.length].image,
      }));
      const nextScenes: Scene[] = (entityData.scenes || []).map((item: Partial<Scene>, index: number) => ({
        id: sceneSeed.find((seed) => seed.name === item.name)?.id || `scene-${index}-${item.name}`,
        name: String(item.name || "未命名场景"), time: "日 / 内", description: String(item.description || "请补充场景、光线与材质设定。"), image: sceneSeed[index % sceneSeed.length].image,
      }));
      setCharacters(nextCharacters.length ? nextCharacters : fallback.characters);
      setScenes(nextScenes.length ? nextScenes : fallback.scenes);
      const availableChars = (nextCharacters.length ? nextCharacters : fallback.characters).map((item) => item.name);
      const availableScenes = (nextScenes.length ? nextScenes : fallback.scenes).map((item) => item.name);
      const shotResponse = await fetch("/api/ai/generate-storyboard", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script, characterNames: availableChars, sceneNames: availableScenes, sceneCatalog: (nextScenes.length ? nextScenes : fallback.scenes).map((item) => ({ name: item.name, description: item.description })) }),
      });
      const shotData = await shotResponse.json();
      if (!shotResponse.ok) throw new Error(shotData.error || "分镜生成失败");
      const sourceCharacters = nextCharacters.length ? nextCharacters : fallback.characters;
      const sourceScenes = nextScenes.length ? nextScenes : fallback.scenes;
      const nextShots: Shot[] = (shotData.shots || []).map((item: Record<string, unknown>, index: number) => {
        const sceneName = String(item.sceneName || sourceScenes[index % sourceScenes.length]?.name || "教室");
        const scene = sourceScenes.find((entry) => entry.name === sceneName) || sourceScenes[index % sourceScenes.length];
        const shotNames = Array.isArray(item.characterNames) ? item.characterNames.map(String) : [];
        return { id: `shot-${Date.now()}-${index}`, number: index + 1, sceneNo: String(item.sceneNo || `1-${index + 1}`), time: scene?.time || "日 / 内", sceneId: scene?.id || sourceScenes[0]?.id || "", characterIds: shotNames.map((name) => sourceCharacters.find((entry) => entry.name === name)?.id).filter(Boolean) as string[], duration: Math.min(15, Math.max(4, Number(item.durationSec) || 8)), continuity: false, story: String(item.storyDescription || item.scriptLine || ""), camera: String(item.cameraNote || "固定中景，保持动作连贯。"), status: "idle", videoUrl: "", error: "" };
      });
      if (nextShots.length) setShots(nextShots);
      setNotice(`识别完成：${sourceCharacters.length} 个角色、${sourceScenes.length} 个场景、${nextShots.length || shots.length} 个分镜`);
      setTab("storyboard");
    } catch (analyzeError) {
      const fallback = fallbackEntities(script);
      setCharacters(fallback.characters);
      setScenes(fallback.scenes);
      setShots(fallbackShots(script, fallback.characters, fallback.scenes));
      setNotice("AI 服务暂不可用，已用本地规则完成基础识别，可继续编辑");
      setError(analyzeError instanceof Error ? analyzeError.message : "AI 识别失败");
    } finally {
      setAnalyzing(false);
    }
  }

  function updateShot(id: string, patch: Partial<Shot>) {
    setShots((current) => current.map((shot) => shot.id === id ? { ...shot, ...patch } : shot));
  }

  function hasPreviousShot(shot: Shot, shotList = shots) {
    return shotList.some((item) => item.sceneNo === shot.sceneNo && item.number < shot.number);
  }

  function toggleInheritPreviousShot() {
    const nextValue = !inheritPreviousShot;
    setInheritPreviousShot(nextValue);
    setShots((current) => current.map((shot) => ({ ...shot, continuity: nextValue && hasPreviousShot(shot, current) })));
  }

  function promptForShot(shot: Shot) {
    const scene = sceneMap.get(shot.sceneId);
    const cast = shot.characterIds.map((id) => characterMap.get(id)).filter(Boolean) as Character[];
    const characterPrompt = cast.map((item) => `${item.name}：${item.description}`).join("；");
    return `剧名《${title}》。${shot.time}，场景：${scene?.name || "未命名场景"}。场景一致性：${scene?.description || "保持环境连续"}。人物一致性：${characterPrompt || "画面无人"}。剧情：${shot.story}。镜头：${shot.camera}。${shot.continuity ? "这是同场次连续镜头，首帧必须承接上一镜尾帧。" : "这是新镜头，独立建立画面。"}写实电影感，人物、服装、空间关系稳定，禁止新增未列出人物。`;
  }

  async function pollVideo(id: string, provider: ModelKey): Promise<string> {
    const endpoint = provider === "h3" ? "/api/public/h3/video/result" : "/api/seedance/video/result";
    for (let attempt = 0; attempt < 90; attempt += 1) {
      if (stopped.current.has(id)) throw new Error("TASK_STOPPED");
      await new Promise((resolve) => setTimeout(resolve, 3500));
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId: id }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "查询生成状态失败");
      if (data.status === "failed") throw new Error(data.error || "视频生成失败");
      if (data.status === "ready" && data.videoUrl) return String(data.videoUrl);
      updateShot(id, { status: "processing" });
    }
    throw new Error("生成等待超时，请稍后在 H3 或 Seedance 页面查看任务");
  }

  async function generateShot(shot: Shot) {
    if (generating.current.has(shot.id)) return;
    stopped.current.delete(shot.id);
    generating.current.add(shot.id);
    updateShot(shot.id, { status: "queued", error: "" });
    try {
      const isH3 = model === "h3";
      const body = isH3
        ? { mode: "text2video", prompt: promptForShot(shot), duration: Math.min(15, shot.duration), videoAspectRatio: ratio }
        : { modelKey: model, mode: "text2video", prompt: promptForShot(shot), duration: Math.min(15, shot.duration), videoAspectRatio: ratio, generateAudio: true };
      const response = await fetch(isH3 ? "/api/public/h3/video" : "/api/public/seedance/video", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok || !data.ok || !data.taskId) throw new Error(data.error || "视频任务提交失败");
      updateShot(shot.id, { status: "processing" });
      const videoUrl = await pollVideo(String(data.taskId), model);
      if (stopped.current.has(shot.id)) return;
      updateShot(shot.id, { status: "ready", videoUrl });
      if (autoDownload) downloadUrl(videoUrl, `${title}-${shot.sceneNo}-${getSceneIndex(shot)}.mp4`);
    } catch (generationError) {
      if (generationError instanceof Error && generationError.message === "TASK_STOPPED") updateShot(shot.id, { status: "stopped", error: "" });
      else updateShot(shot.id, { status: "failed", error: generationError instanceof Error ? generationError.message : "视频生成失败" });
    } finally {
      generating.current.delete(shot.id);
    }
  }

  function getSceneIndex(shot: Shot) {
    return shots.filter((item) => item.sceneNo === shot.sceneNo && item.number <= shot.number).length;
  }

  async function generateAll() {
    for (const shot of shots) {
      if (shot.status !== "ready") await generateShot(shot);
    }
  }

  function downloadAll() {
    shots.filter((shot) => shot.status === "ready" && shot.videoUrl).forEach((shot) => downloadUrl(shot.videoUrl, `${title}-${shot.sceneNo}-${getSceneIndex(shot)}.mp4`));
  }

  async function uploadImage(kind: "character" | "scene", id: string, file: File) {
    const url = await fileToDataUrl(file);
    if (kind === "character") {
      setCharacters((items) => items.map((item) => item.id === id ? { ...item, image: url } : item));
      setSelectedCharacter((item) => item && item.id === id ? { ...item, image: url } : item);
    } else {
      setScenes((items) => items.map((item) => item.id === id ? { ...item, image: url } : item));
      setSelectedScene((item) => item && item.id === id ? { ...item, image: url } : item);
    }
  }

  function applyProject(project: StudioProject) {
    setActiveProjectId(project.id);
    setTitle(project.title);
    setScript(project.script);
    setCharacters(project.characters);
    setScenes(project.scenes);
    setShots(project.shots);
    setModel(project.model);
    setRatio(project.ratio);
    setAutoDownload(project.autoDownload);
    setInheritPreviousShot(project.inheritPreviousShot ?? false);
    setSelectedCharacter(null);
    setSelectedScene(null);
    setError("");
  }

  function switchProject(project: StudioProject) {
    setProjects((current) => current.map((item) => item.id === activeProjectId
      ? { ...item, title, script, characters, scenes, shots, model, ratio, autoDownload, inheritPreviousShot, updatedAt: new Date().toISOString() }
      : item));
    applyProject(project);
    setTab("script");
  }

  function createNewProject() {
    const nextProject = makeEmptyProject();
    setProjects((current) => [
      ...current.map((item) => item.id === activeProjectId
        ? { ...item, title, script, characters, scenes, shots, model, ratio, autoDownload, inheritPreviousShot, updatedAt: new Date().toISOString() }
        : item),
      nextProject,
    ]);
    applyProject(nextProject);
    setTab("script");
    setNotice("新剧本已建立");
  }

  function deleteProject(projectId: string) {
    if (projects.length <= 1) return;
    const remaining = projects.filter((project) => project.id !== projectId);
    const nextProject = remaining[0];
    setProjects(remaining);
    applyProject(nextProject);
    setNotice("剧本已删除");
  }

  function navItem(id: Tab, icon: string, label: string, count?: number) {
    return <button type="button" className={`auto-nav-item ${tab === id ? "is-active" : ""}`} onClick={() => setTab(id)}><span className="auto-nav-icon">{icon}</span><span>{label}</span>{typeof count === "number" && <b>{count}</b>}</button>;
  }

  return (
    <div className="auto-app">
      <aside className="auto-sidebar">
        <div className="auto-logo"><span>✦</span><div><strong>AUTO</strong><small>剧本视频工作台</small></div></div>
        <button type="button" className="auto-new-script" onClick={createNewProject}><span>＋</span> 新建剧本</button>
        <div className="auto-nav-label">工作台</div>
        {navItem("script", "▤", "剧本")}
        {navItem("characters", "◎", "角色", characters.length)}
        {navItem("scenes", "⌂", "场景", scenes.length)}
        {navItem("storyboard", "▦", "分镜", shots.length)}
        <div className="auto-sidebar-divider" />
        <div className="auto-nav-label">生成</div>
        {navItem("settings", "⚙", "生成配置")}
        <div className="auto-sidebar-footer"><span className="status-dot" /> <span>算力服务已连接</span><small>v0.1</small></div>
      </aside>

      <main className="auto-main">
        <header className="auto-topbar">
          <div><div className="auto-breadcrumb">项目 / {title || "未命名剧本"}</div><h1>{tab === "script" ? "剧本" : tab === "characters" ? "角色" : tab === "scenes" ? "场景" : tab === "storyboard" ? "分镜" : "配置"}</h1></div>
          <div className="auto-top-actions">
            {tab === "script" && projects.length > 1 && <button type="button" className="auto-project-delete" onClick={() => deleteProject(activeProjectId)}>删除当前剧本</button>}
            {tab === "characters" && <button type="button" className="auto-primary-button" onClick={() => setSelectedCharacter({ id: `character-${Date.now()}`, name: "新角色", gender: "未知", age: "未知", role: "剧本角色", description: "", backstory: "", image: "/styles/illustration/01.jpg" })}>＋ 新建角色</button>}
            {tab === "scenes" && <button type="button" className="auto-primary-button" onClick={() => setSelectedScene({ id: `scene-${Date.now()}`, name: "新场景", time: "日 / 内", description: "", image: "/styles/illustration/02.jpg" })}>＋ 新建场景</button>}
            {tab === "storyboard" && <><button type="button" className="auto-outline-button" onClick={downloadAll}>⇩ 全部下载 <span>{readyCount}</span></button><button type="button" className="auto-primary-button" onClick={() => void generateAll}>▶ 全部生成</button></>}
            {tab === "settings" && <span className="auto-settings-status"><span className="status-dot" /> 配置自动保存</span>}
          </div>
        </header>

        {tab === "script" && <div className="auto-project-switcher"><div><strong>我的剧本</strong><span>{projects.length} 个已保存</span></div><div className="auto-project-list">{projects.map((project) => <button type="button" key={project.id} className={project.id === activeProjectId ? "is-active" : ""} onClick={() => switchProject(project)}><span>{project.title || "未命名剧本"}</span><small>{project.shots.length ? `${project.shots.length} 镜` : "空白"}</small></button>)}<button type="button" className="auto-project-add" onClick={createNewProject}>＋ 新建</button></div></div>}

        {tab === "script" && <section className="auto-content auto-script-view"><div className="auto-section-heading"><div><span className="auto-eyebrow">SOURCE SCRIPT</span><h2>把故事交给 Auto</h2><p>上传完整剧本或直接粘贴分镜稿，系统会自动识别角色、场景和镜头关系。</p></div><div className="auto-count-strip"><strong>{script.length.toLocaleString()}</strong><span>字数</span><strong>{shots.length}</strong><span>预估镜头</span></div></div><div className="auto-script-grid"><div className="auto-panel auto-input-panel"><div className="auto-panel-title"><span>剧本内容</span><span className="auto-file-hint">支持 Word / Markdown / PDF / TXT</span></div><div className="auto-title-field"><label>剧名</label><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="输入剧名" /></div><input ref={inputRef} type="file" accept=".doc,.docx,.md,.pdf,.txt" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void readScriptFile(file); }} /><div className="auto-dropzone" onClick={() => inputRef.current?.click()}><div className="auto-upload-icon">↥</div><strong>{uploading ? "正在解析剧本..." : "点击上传剧本文件"}</strong><span>也可以直接把剧本拖进这里</span></div><textarea className="auto-script-textarea" value={script} onChange={(event) => setScript(event.target.value)} placeholder="在这里粘贴剧本内容..." /><div className="auto-panel-footer"><span>{script ? "内容已准备好" : "等待输入"}</span><button type="button" className="auto-primary-button" disabled={analyzing || !script.trim()} onClick={() => void analyzeScript()}>{analyzing ? "AI 识别中..." : "✦ 识别角色与场景"}</button></div></div><div className="auto-panel auto-flow-panel"><div className="auto-panel-title"><span>自动化流程</span><span className="auto-live-pill"><span className="status-dot" /> LIVE</span></div><div className="auto-flow-list"><div className="auto-flow-item is-done"><b>01</b><div><strong>导入剧本</strong><span>上传或粘贴原始内容</span></div><i>✓</i></div><div className={`auto-flow-item ${characters.length ? "is-done" : ""}`}><b>02</b><div><strong>识别角色与场景</strong><span>提取视觉设定与出场关系</span></div><i>{characters.length ? "✓" : "·"}</i></div><div className={`auto-flow-item ${shots.length ? "is-done" : ""}`}><b>03</b><div><strong>生成分镜表</strong><span>按模型时长自动拆分镜头</span></div><i>{shots.length ? "✓" : "·"}</i></div><div className="auto-flow-item"><b>04</b><div><strong>批量生成视频</strong><span>逐条排队，完成后自动下载</span></div><i>·</i></div></div><div className="auto-note-box"><span>⌁</span><p>同一场次的连续镜头会自动继承上一个镜头的尾帧，确保人物和空间关系稳定。</p></div></div></div>{error && <div className="auto-error">{error}</div>}</section>}

        {tab === "characters" && <section className="auto-content"><div className="auto-page-context"><span className="auto-eyebrow">CHARACTER DESIGN / {characters.length}</span><p>角色图片和设定会同步进入每个分镜的提示词。</p></div><div className="auto-character-grid">{characters.map((character) => <article className="auto-character-card" key={character.id} onClick={() => setSelectedCharacter(character)}><div className="auto-character-image"><img src={character.image} alt={character.name} /><span>{character.role}</span><button type="button" onClick={(event) => { event.stopPropagation(); setSelectedCharacter(character); }}>编辑</button></div><div className="auto-card-copy"><h3>{character.name}</h3><p>{character.gender} · {character.age}</p><div className="auto-tag-row"><span>出场 {shots.filter((shot) => shot.characterIds.includes(character.id)).length} 镜</span><span>形象已绑定</span></div><div className="auto-card-description">{character.description}</div></div></article>)}</div></section>}

        {tab === "scenes" && <section className="auto-content"><div className="auto-page-context"><span className="auto-eyebrow">SCENE DESIGN / {scenes.length}</span><p>同一场景的画面基准会在多个镜头中保持一致。</p></div><div className="auto-scene-grid">{scenes.map((scene) => <article className="auto-scene-card" key={scene.id} onClick={() => setSelectedScene(scene)}><div className="auto-scene-image"><img src={scene.image} alt={scene.name} /><span>{scene.time}</span></div><div className="auto-card-copy"><div className="auto-card-heading"><h3>{scene.name}</h3><button type="button" onClick={(event) => { event.stopPropagation(); setSelectedScene(scene); }}>↗</button></div><div className="auto-tag-row"><span>{shots.filter((shot) => shot.sceneId === scene.id).length} 个镜头</span><span>{new Set(shots.filter((shot) => shot.sceneId === scene.id).flatMap((shot) => shot.characterIds)).size} 个角色</span></div><div className="auto-card-description">{scene.description}</div></div></article>)}</div></section>}

        {tab === "storyboard" && <section className="auto-content auto-storyboard-view"><div className="auto-quick-config"><label>生成模型<select value={model} onChange={(event) => setModel(event.target.value as ModelKey)}><option value="h3">MiniMax H3 · ≤15 秒</option><option value="seedance-mini">Seedance 2.0 mini · ≤15 秒</option><option value="seedance-pro">Seedance 2.0 pro · ≤15 秒</option></select></label><label>画面比例<select value={ratio} onChange={(event) => setRatio(event.target.value)}><option>16:9</option><option>9:16</option><option>1:1</option><option>4:3</option></select></label><label className="auto-toggle-label"><span>完成后自动下载</span><button type="button" className={`auto-toggle ${autoDownload ? "is-on" : ""}`} onClick={() => setAutoDownload((value) => !value)}><i /></button></label><label className="auto-toggle-label"><span>承接上一镜</span><button type="button" className={`auto-toggle ${inheritPreviousShot ? "is-on" : ""}`} aria-pressed={inheritPreviousShot} onClick={toggleInheritPreviousShot}><i /></button></label><div className="auto-queue-summary"><span className="status-dot" /> {activeCount ? `${activeCount} 个任务正在排队` : "队列空闲"}</div></div><div className="auto-table-shell"><table className="auto-storyboard-table"><thead><tr><th className="col-number">序号</th><th className="col-scene-no">场次</th><th className="col-time">时间 / 内外</th><th className="col-scene">场景</th><th className="col-cast">出场人物</th><th className="col-story">剧情 / 镜头</th><th className="col-duration">时长</th><th className="col-continuity">画面连续</th><th className="col-result">生成结果</th></tr></thead><tbody>{shots.map((shot) => { const scene = sceneMap.get(shot.sceneId); const cast = shot.characterIds.map((id) => characterMap.get(id)).filter(Boolean) as Character[]; return <tr key={shot.id}><td className="col-number"><span className="shot-number">{String(shot.number).padStart(2, "0")}</span></td><td className="col-scene-no"><strong>{shot.sceneNo}</strong><small>第 {getSceneIndex(shot)} 镜</small></td><td className="col-time"><span className="time-badge">{shot.time}</span></td><td className="col-scene"><button type="button" className="table-scene" onClick={() => scene && setSelectedScene(scene)}><img src={scene?.image} alt="" /><span>{scene?.name || "未命名"}</span></button></td><td className="col-cast"><div className="cast-list">{cast.map((character) => <button type="button" className="cast-chip" key={character.id} onClick={() => setSelectedCharacter(character)} title={character.name}><img src={character.image} alt="" /><span>{character.name}</span></button>)}</div></td><td className="col-story"><textarea value={shot.story} onChange={(event) => updateShot(shot.id, { story: event.target.value })} /><div className="camera-line">⌁ {shot.camera}</div></td><td className="col-duration"><select value={shot.duration} onChange={(event) => updateShot(shot.id, { duration: Number(event.target.value) })}>{Array.from({ length: model === "h3" ? 12 : 12 }, (_, index) => index + 4).map((value) => <option key={value} value={value}>{value}s</option>)}</select></td><td className="col-continuity"><select value={shot.continuity ? "yes" : "no"} disabled={!hasPreviousShot(shot)} onChange={(event) => updateShot(shot.id, { continuity: event.target.value === "yes" })}><option value="no">否</option><option value="yes">是</option></select>{shot.continuity && <small>承接上一镜</small>}</td><td className="col-result"><div className={`result-box is-${shot.status}`}>{shot.status === "ready" && shot.videoUrl ? <><video src={shot.videoUrl} controls playsInline /><button type="button" onClick={() => downloadUrl(shot.videoUrl, `${title}-${shot.sceneNo}-${getSceneIndex(shot)}.mp4`)}>⇩ 下载</button></> : shot.status === "processing" || shot.status === "queued" ? <><span className="result-spinner" /><strong>{shot.status === "queued" ? "排队中" : "生成中"}</strong><small>任务将按顺序处理</small><button type="button" onClick={() => { stopped.current.add(shot.id); updateShot(shot.id, { status: "stopped" }); }}>停止</button></> : shot.status === "failed" ? <><strong>生成失败</strong><small title={shot.error}>{shot.error}</small><button type="button" onClick={() => void generateShot(shot)}>重试</button></> : <><span className="result-placeholder">▶</span><strong>尚未生成</strong><button type="button" onClick={() => void generateShot(shot)}>生成本镜</button></>}</div></td></tr>; })}</tbody></table></div></section>}

        {tab === "settings" && <section className="auto-content"><div className="auto-settings-grid"><div className="auto-panel"><div className="auto-panel-title"><span>视频模型</span><span className="auto-file-hint">可按项目切换</span></div><div className="model-option-list">{([ ["h3", "MiniMax H3", "适合快速预览，单镜头最长 15 秒", "队列状态可见"], ["seedance-mini", "Seedance 2.0 mini", "平衡画面质量与速度", "支持中文动作描述"], ["seedance-pro", "Seedance 2.0 pro", "更高质量的电影感输出", "需要配置模型 ID"] ] as [ModelKey, string, string, string][]).map(([key, name, desc, tag]) => <button type="button" key={key} className={`model-option ${model === key ? "is-selected" : ""}`} onClick={() => setModel(key)}><span className="model-radio" /><div><strong>{name}</strong><small>{desc}</small></div><em>{tag}</em></button>)}</div></div><div className="auto-panel"><div className="auto-panel-title"><span>通用输出</span></div><div className="settings-fields"><label>默认画面比例<select value={ratio} onChange={(event) => setRatio(event.target.value)}><option>16:9</option><option>9:16</option><option>1:1</option><option>4:3</option></select></label><label>默认时长上限<select><option>15 秒</option><option>10 秒</option><option>5 秒</option></select></label><label className="settings-check"><input type="checkbox" checked={autoDownload} onChange={(event) => setAutoDownload(event.target.checked)} /><span>视频完成后自动下载到本地</span></label><p>下载命名格式：<strong>{title || "剧名"}-场次-场次内序号.mp4</strong></p></div></div></div></section>}
      </main>

      {selectedCharacter && <div className="auto-modal-backdrop" onClick={() => setSelectedCharacter(null)}><aside className="auto-drawer" onClick={(event) => event.stopPropagation()}><div className="auto-drawer-head"><div><span className="auto-eyebrow">CHARACTER PROFILE</span><h2>编辑角色</h2><p>修改角色信息，设定会同步到所有分镜</p></div><button type="button" onClick={() => setSelectedCharacter(null)}>×</button></div><div className="auto-drawer-body"><label className="drawer-image-field"><span>角色形象</span><img src={selectedCharacter.image} alt="" /><input type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadImage("character", selectedCharacter.id, file); }} /><small>点击上传替换图片</small></label><label>角色名称<input value={selectedCharacter.name} onChange={(event) => setSelectedCharacter({ ...selectedCharacter, name: event.target.value })} /></label><div className="drawer-two-col"><label>性别<select value={selectedCharacter.gender} onChange={(event) => setSelectedCharacter({ ...selectedCharacter, gender: event.target.value })}><option>男</option><option>女</option><option>未知</option></select></label><label>年龄<input value={selectedCharacter.age} onChange={(event) => setSelectedCharacter({ ...selectedCharacter, age: event.target.value })} /></label></div><label>职业 / 身份<input value={selectedCharacter.role} onChange={(event) => setSelectedCharacter({ ...selectedCharacter, role: event.target.value })} /></label><label>形象设定<textarea value={selectedCharacter.description} onChange={(event) => setSelectedCharacter({ ...selectedCharacter, description: event.target.value })} /></label><label>人物小传<textarea value={selectedCharacter.backstory} onChange={(event) => setSelectedCharacter({ ...selectedCharacter, backstory: event.target.value })} /></label></div><div className="auto-drawer-foot"><button type="button" className="auto-outline-button" onClick={() => setSelectedCharacter(null)}>取消</button><button type="button" className="auto-primary-button" onClick={() => { setCharacters((items) => items.some((item) => item.id === selectedCharacter.id) ? items.map((item) => item.id === selectedCharacter.id ? selectedCharacter : item) : [...items, selectedCharacter]); setSelectedCharacter(null); }}>保存角色</button></div></aside></div>}
      {selectedScene && <div className="auto-modal-backdrop" onClick={() => setSelectedScene(null)}><aside className="auto-drawer" onClick={(event) => event.stopPropagation()}><div className="auto-drawer-head"><div><span className="auto-eyebrow">SCENE PROFILE</span><h2>编辑场景</h2><p>保持多个镜头中的空间和光线一致</p></div><button type="button" onClick={() => setSelectedScene(null)}>×</button></div><div className="auto-drawer-body"><label className="drawer-image-field"><span>场景基准图</span><img src={selectedScene.image} alt="" /><input type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadImage("scene", selectedScene.id, file); }} /><small>点击上传替换图片</small></label><label>场景名称<input value={selectedScene.name} onChange={(event) => setSelectedScene({ ...selectedScene, name: event.target.value })} /></label><label>时间 / 内外<select value={selectedScene.time} onChange={(event) => setSelectedScene({ ...selectedScene, time: event.target.value })}><option>日 / 内</option><option>日 / 外</option><option>夜 / 内</option><option>夜 / 外</option><option>黄昏 / 外</option></select></label><label>场景设定<textarea className="drawer-large-textarea" value={selectedScene.description} onChange={(event) => setSelectedScene({ ...selectedScene, description: event.target.value })} /></label><div className="auto-note-box"><span>⌁</span><p>该设定会作为场景提示词，随每个关联分镜一起发送给视频模型。</p></div></div><div className="auto-drawer-foot"><button type="button" className="auto-outline-button" onClick={() => setSelectedScene(null)}>取消</button><button type="button" className="auto-primary-button" onClick={() => { setScenes((items) => items.some((item) => item.id === selectedScene.id) ? items.map((item) => item.id === selectedScene.id ? selectedScene : item) : [...items, selectedScene]); setSelectedScene(null); }}>保存场景</button></div></aside></div>}
    </div>
  );
}
