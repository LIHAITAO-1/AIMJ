"use client";

import { useState, useEffect } from "react";
import { db } from "@/lib/db";
import { formatJimengVideoErrorForUser } from "@/lib/jimeng-errors";
import { exportDramaToJson, downloadBlob } from "@/lib/export";
import type { Shot } from "@/lib/types";
import { createId } from "@/lib/id";

interface Props {
  chapterId: string | null;
  dramaId: string;
}

export default function VideoSection({ chapterId, dramaId }: Props) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [mode, setMode] = useState<"text2video" | "image2video-first" | "image2video-first-last" | "image2video-camera">("text2video");
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(5);
  const [imageUrl, setImageUrl] = useState("");
  const [startImageUrl, setStartImageUrl] = useState("");
  const [endImageUrl, setEndImageUrl] = useState("");
  const [cameraScript, setCameraScript] = useState("");
  const [rawResult, setRawResult] = useState("");
  const [loading, setLoading] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyResult, setVerifyResult] = useState("");

  useEffect(() => {
    if (!chapterId) {
      setShots([]);
      return;
    }
    db.shots.where("chapterId").equals(chapterId).sortBy("order").then(setShots);
  }, [chapterId]);

  async function generateShots() {
    if (!chapterId) {
      alert("请先完成剧本、人物、场景与音色");
      return;
    }
    if (!prompt.trim()) {
      alert("请输入视频生成提示词");
      return;
    }
    if ((mode === "image2video-first" || mode === "image2video-camera") && !imageUrl.trim()) {
      alert("请填写首帧图片 URL");
      return;
    }
    if (mode === "image2video-first-last" && (!startImageUrl.trim() || !endImageUrl.trim())) {
      alert("请填写首帧和尾帧图片 URL");
      return;
    }
    setLoading(true);
    setRawResult("");
    try {
      const reqBody: Record<string, unknown> = {
        mode,
        prompt: prompt.trim(),
        duration,
      };
      if (mode === "image2video-first" || mode === "image2video-camera") reqBody.imageUrl = imageUrl.trim();
      if (mode === "image2video-first-last") {
        reqBody.startImageUrl = startImageUrl.trim();
        reqBody.endImageUrl = endImageUrl.trim();
      }
      if (mode === "image2video-camera") reqBody.cameraScript = cameraScript.trim();

      const res = await fetch("/api/jimeng/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reqBody),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "调用即梦接口失败");
      }
      setRawResult(JSON.stringify(data.result, null, 2));

      const now = new Date().toISOString();
      const shot: Shot = {
        id: createId(),
        chapterId,
        order: shots.length,
        sceneId: "",
        characterIds: [],
        scriptLine: prompt.trim(),
        durationMs: duration * 1000,
        cameraNote: mode === "image2video-camera" ? cameraScript : undefined,
        videoFragmentUrl: "",
        createdAt: now,
        updatedAt: now,
      };
      await db.shots.add(shot);
      setShots((prev) => [...prev, shot]);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      alert("生成失败：" + formatJimengVideoErrorForUser(raw));
    } finally {
      setLoading(false);
    }
  }

  async function exportLocal() {
    try {
      const data = await exportDramaToJson(dramaId);
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const name = `漫剧_${data.drama.title}_${new Date().toISOString().slice(0, 10)}.json`;
      downloadBlob(blob, name);
    } catch (e) {
      alert("导出失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  async function verifyConnectivity() {
    setVerifyLoading(true);
    setVerifyResult("");
    try {
      const res = await fetch("/api/jimeng/verify", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "连通性测试失败");
      setVerifyResult(JSON.stringify(data, null, 2));
      alert(data.ok ? "连通性测试通过：Action/Version 配置可用" : "连通性测试未全部通过，请查看返回详情");
    } catch (e) {
      alert("连通性测试失败：" + (e instanceof Error ? e.message : String(e)));
    } finally {
      setVerifyLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h3 className="mb-2 font-medium text-stage-accent">运镜与成片</h3>
        <p className="mb-2 text-sm text-stage-muted">
          已接入即梦视频 API（文生视频、图生视频首帧、首尾帧、运镜），可直接发起生成。
        </p>
        <div className="grid gap-2 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm text-stage-muted">生成模式</label>
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="text2video">文生视频</option>
              <option value="image2video-first">图生视频（首帧）</option>
              <option value="image2video-first-last">图生视频（首尾帧）</option>
              <option value="image2video-camera">图生视频（运镜）</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm text-stage-muted">时长（秒）</label>
            <input
              type="number"
              min={2}
              max={30}
              className="input"
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value || 5))}
            />
          </div>
        </div>
        <div className="mt-2">
          <label className="mb-1 block text-sm text-stage-muted">提示词 Prompt</label>
          <textarea className="input min-h-[84px]" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </div>
        {(mode === "image2video-first" || mode === "image2video-camera") && (
          <div className="mt-2">
            <label className="mb-1 block text-sm text-stage-muted">首帧图片 URL</label>
            <input className="input" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} />
          </div>
        )}
        {mode === "image2video-first-last" && (
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm text-stage-muted">首帧图片 URL</label>
              <input className="input" value={startImageUrl} onChange={(e) => setStartImageUrl(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-sm text-stage-muted">尾帧图片 URL</label>
              <input className="input" value={endImageUrl} onChange={(e) => setEndImageUrl(e.target.value)} />
            </div>
          </div>
        )}
        {mode === "image2video-camera" && (
          <div className="mt-2">
            <label className="mb-1 block text-sm text-stage-muted">运镜脚本</label>
            <textarea className="input min-h-[72px]" value={cameraScript} onChange={(e) => setCameraScript(e.target.value)} />
          </div>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={generateShots}
            disabled={!chapterId || loading}
            className="btn-primary"
          >
            {loading ? "生成中..." : "生成视频"}
          </button>
          <button type="button" onClick={verifyConnectivity} className="btn-secondary" disabled={verifyLoading}>
            {verifyLoading ? "测试中..." : "连通性测试"}
          </button>
          <button type="button" onClick={exportLocal} className="btn-secondary">
            保存到本地
          </button>
        </div>
        {!!rawResult && (
          <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-stage-border bg-black/40 p-3 text-xs text-green-300">
            {rawResult}
          </pre>
        )}
        {!!verifyResult && (
          <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-stage-border bg-black/40 p-3 text-xs text-cyan-300">
            {verifyResult}
          </pre>
        )}
      </div>
      <div className="space-y-2">
        {shots.map((s, i) => (
          <div key={s.id} className="card flex items-center gap-3">
            <span className="text-stage-muted">#{i + 1}</span>
            <span className="text-white">{s.scriptLine}</span>
            <span className="text-sm text-stage-muted">{s.durationMs}ms</span>
          </div>
        ))}
      </div>
    </div>
  );
}
