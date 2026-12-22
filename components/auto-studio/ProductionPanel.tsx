import { useEffect, useState, useRef } from "react";
import { batchActive, preflight, inheritedState, stateNames } from "@/lib/auto-studio/storyboard";
import { chooseTake } from "@/lib/auto-studio/tasks/video";
import { saveAutoProject } from "@/lib/auto-studio/projects";
import type { Shot, ShotState, ShotReview, StudioProject, VideoBatch } from "@/lib/auto-studio/types";

export async function queueCall(
  projectId: string,
  workspaceKey: string,
  action: "start" | "status" | "cancel",
  all = false,
): Promise<{ batch: VideoBatch; shots?: Shot[] }> {
  const response = await fetch("/api/auto/video/queue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, workspaceKey, action, all }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok || !data.batch) throw new Error(data.error || "后台队列暂不可用");
  return data;
}

export function BackgroundProgress({
  project,
  workspaceKey,
  onResult,
}: {
  project: StudioProject;
  workspaceKey: string;
  onResult: (batch: VideoBatch, shots?: Shot[]) => void;
}) {
  const [batch, setBatch] = useState(project.videoBatch!);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const projectId = project.id;
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      try {
        const result = await queueCall(projectId, workspaceKey, "status");
        if (stopped) return;
        setError("");
        setBatch(result.batch);
        if (!batchActive(result.batch)) {
          onResult(result.batch, result.shots);
          return;
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : "查询中断");
      }
      if (!stopped) timer = window.setTimeout(poll, 4000);
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [projectId, workspaceKey, onResult]);
  async function stop() {
    setStopping(true);
    try {
      const result = await queueCall(projectId, workspaceKey, "cancel");
      setBatch(result.batch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止失败");
      setStopping(false);
    }
  }
  return (
    <section className="production-card" aria-live="polite">
      <h2>{project.title} · 后台生成</h2>
      <progress max={batch.ids.length} value={batch.index} />
      <p>
        已处理 {batch.index}/{batch.ids.length} 镜 · 未完成 {batch.failed.length} 镜
      </p>
      <p>
        {error ||
          (batch.cancel || stopping ? "正在收回已提交的任务，不再提交新镜头" : batch.message || "等待后台处理")}
      </p>
      <p>现在可以关闭网页。为避免覆盖生成结果，此项目在批次结束前暂停编辑。</p>
      <button
        type="button"
        className="auto-outline-button"
        disabled={stopping || batch.cancel}
        onClick={() => void stop()}
      >
        停止后续镜头
      </button>
    </section>
  );
}

export function ProductionPanel({
  project,
  workspaceKey,
  disabled,
  onQueue,
  onPick,
  onReview,
}: {
  onReview: (id: string, review: ShotReview) => void;
  project: StudioProject;
  workspaceKey: string;
  disabled: boolean;
  onQueue: (batch: VideoBatch) => void;
  onPick: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const report = preflight(project, all);
  const [vision, setVision] = useState(false);
  const [progress, setProgress] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const ready = project.shots.filter((shot) => shot.status === "ready" && shot.videoUrl);
  const flagged = ready.filter((shot) => shot.review?.url === shot.videoUrl && shot.review.status === "review");
  async function processMedia(action: "edit" | "review") {
    if (disabled || busy || !ready.length || active.current) return;
    if (
      action === "review" &&
      vision &&
      !window.confirm(
        `将把 ${ready.length} 镜的抽帧、对应参考图和镜头描述发给配置的视觉服务，可能产生费用。是否继续？`,
      )
    )
      return;
    if (
      action === "edit" &&
      flagged.length &&
      !window.confirm(`还有 ${flagged.length} 镜存在质检疑点。是否仍然按当前版本导出？`)
    )
      return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setProgress("正在保存分镜…");
    try {
      await saveAutoProject(workspaceKey, project);
      const call = async (shot?: Shot) => {
        const response = await fetch("/api/auto/video/production", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            projectId: project.id,
            workspaceKey,
            action,
            vision,
            shotId: shot?.id,
            url: shot?.videoUrl,
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          throw new Error(data?.error || `处理失败（HTTP ${response.status}）`);
        }
        return response;
      };
      if (action === "edit") {
        setProgress("正在按镜号合成 MP4…");
        const response = await call();
        if (!response.headers.get("content-type")?.includes("video/mp4")) throw new Error("未收到成片文件");
        const href = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = href;
        link.download = `${project.title}-${project.audioLanguage}.mp4`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(href), 60000);
        setProgress("已生成成片，正在下载");
      } else {
        for (let index = 0; index < ready.length; index++) {
          const shot = ready[index];
          setProgress(`质检 ${index + 1}/${ready.length} · 第 ${shot.number} 镜`);
          const data = await (await call(shot)).json();
          if (!data.review || data.review.url !== shot.videoUrl) throw new Error("未收到有效质检结果");
          onReview(shot.id, data.review);
        }
        setProgress(`已检查 ${ready.length} 镜`);
      }
    } catch (err) {
      setError(controller.signal.aborted ? "已停止等待" : err instanceof Error ? err.message : "处理失败");
      setProgress("");
    } finally {
      setBusy(false);
      active.current = null;
    }
  }
  async function start() {
    if (disabled || busy || !report.valid.length || report.blocked.size) return;
    if (
      !window.confirm(
        `后台提交 ${report.valid.length} 镜，预计生成 ${report.seconds} 秒视频。将使用已配置的模型，可能产生费用。继续？`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await saveAutoProject(workspaceKey, project);
      const { batch } = await queueCall(project.id, workspaceKey, "start", all);
      onQueue(batch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "后台提交失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="production-checks">
      <div className="production-line">
        <strong>生成预检</strong>
        <select
          aria-label="预检范围"
          value={all ? "all" : "pending"}
          onChange={(e) => setAll(e.target.value === "all")}
        >
          <option value="pending">未完成镜头</option>
          <option value="all">全部重拍</option>
        </select>
        <span>
          可生成 {report.valid.length}/{report.targets.length} 镜 · 预计 {report.seconds} 秒
        </span>
        <label>
          每秒单价{" "}
          <input
            type="number"
            min="0"
            step="0.01"
            placeholder="选填"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
        {price && Number(price) >= 0 && (
          <span>预计费用 {(report.seconds * Number(price)).toFixed(2)}（不含配音和重试）</span>
        )}
        <button
          type="button"
          className="auto-outline-button"
          onClick={() => void start()}
          disabled={disabled || busy || !!report.blocked.size || !report.valid.length}
        >
          {busy && !progress ? "正在入队…" : "后台生成"}
        </button>
      </div>
      {!!report.blocked.size && (
        <details>
          <summary>{report.blocked.size} 镜需要处理，展开查看原因</summary>
          {report.targets
            .filter((s) => report.blocked.has(s.id))
            .map((s) => (
              <p key={s.id}>
                <button onClick={() => onPick(s.id)} type="button">
                  定位第 {s.number} 镜
                </button>{" "}
                · {report.blocked.get(s.id)}
              </p>
            ))}
        </details>
      )}
      <small>后台模式只批量生成视频，关闭网页不影响队列。独立配音和下载请返回分镜页处理。</small>
      <div className="production-line">
        <button
          type="button"
          className="auto-outline-button"
          onClick={() => void processMedia("review")}
          disabled={disabled || busy || !ready.length}
        >
          检查已生成镜头
        </button>
        <label>
          <input
            type="checkbox"
            style={{ width: "auto" }}
            checked={vision}
            disabled={busy}
            onChange={(e) => setVision(e.target.checked)}
          />{" "}
          同时进行 AI 抽帧质检
        </label>
        <button
          type="button"
          className="auto-outline-button"
          onClick={() => void processMedia("edit")}
          disabled={disabled || busy || !ready.length || ready.length !== project.shots.length}
        >
          按镜号导出 MP4
        </button>
        <small>当前语言配音优先，未配音使用原片 · 24 fps</small>
        {progress && <span role="status">{progress}</span>}
        {active.current && (
          <button type="button" onClick={() => active.current?.abort()}>
            停止等待
          </button>
        )}
      </div>
      {!!flagged.length && (
        <details open>
          <summary>需人工复核：{flagged.length} 镜</summary>
          {flagged.map((shot) => (
            <p key={shot.id}>
              <button type="button" onClick={() => onPick(shot.id)}>
                第 {shot.number} 镜
              </button>{" "}
              · {shot.review?.findings.join("；")}
            </p>
          ))}
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function ShotInspector({
  shot,
  shots,
  patch,
  close,
  disabled,
}: {
  shot: Shot;
  shots: Shot[];
  patch: (data: Partial<Shot>) => void;
  close: () => void;
  disabled: boolean;
}) {
  const [selected, setSelected] = useState(shot.takes?.find((t) => t.id !== shot.takeId)?.id);
  const take = shot.takes?.find((t) => t.id === selected);
  const inherited = inheritedState(
    shots.filter((s) => s.id !== shot.id),
    shot,
  );
  return (
    <div className="production-overlay" onClick={close}>
      <section
        className="production-card"
        role="dialog"
        aria-modal="true"
        aria-label="镜头版本与连续性"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="production-line">
          <h2>第 {shot.number} 镜 · 版本与连续性</h2>
          <button type="button" className="auto-outline-button" onClick={close}>
            关闭
          </button>
        </div>
        {shot.videoUrl && (
          <div className="take-comparison">
            <div>
              <strong>当前版本</strong>
              <video src={shot.finalVideoUrl || shot.videoUrl} controls playsInline />
            </div>
            {take && (
              <div>
                <strong>对比版本</strong>
                <video src={take.finalVideoUrl || take.videoUrl} controls playsInline />
              </div>
            )}
          </div>
        )}
        {shot.takes && shot.takes.length > 1 ? (
          <div className="production-line">
            <select value={selected || ""} aria-label="对比版本" onChange={(e) => setSelected(e.target.value)}>
              {shot.takes.map((v, i) => (
                <option key={v.id} value={v.id}>
                  版本 {i + 1} · {v.model || "原片"} {v.id === shot.takeId ? "（当前）" : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={disabled || !take || take.id === shot.takeId}
              className="auto-outline-button"
              onClick={() => {
                if (take) {
                  patch(chooseTake(shot, take.id));
                  setSelected(shot.takeId);
                }
              }}
            >
              使用对比版本
            </button>
          </div>
        ) : (
          <p>重拍成功后，可在这里对比并切回原片。</p>
        )}
        {take?.prompt && (
          <details>
            <summary>对比版本提示词</summary>
            <p>{take.prompt}</p>
          </details>
        )}
        {shot.review?.url === shot.videoUrl && (
          <p>
            {shot.review.engine} · {shot.review.findings.join("；") || "未检出明显异常"}
          </p>
        )}
        <h3>同场连续性</h3>
        <p>留空继承同场前镜，发生变化时在当前镜头改写；切机位时也可继承，不强制使用上一镜尾帧。</p>
        {(Object.keys(stateNames) as (keyof ShotState)[]).map((key) => (
          <label key={key}>
            {stateNames[key]}
            <input
              maxLength={240}
              disabled={disabled}
              placeholder={inherited[key] || "尚未设置"}
              value={shot.sceneState?.[key] || ""}
              onChange={(e) => patch({ sceneState: { ...shot.sceneState, [key]: e.target.value } })}
            />
          </label>
        ))}
        {shot.directorFrame && (
          <div className="production-line">
            <img src={shot.directorFrame.url} width={110} alt="导演台构图" />
            <span>{shot.directorFrame.note}</span>
            <button type="button" disabled={disabled} onClick={() => patch({ directorFrame: undefined })}>
              解除机位绑定
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
