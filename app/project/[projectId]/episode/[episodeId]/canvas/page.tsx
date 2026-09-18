"use client";

import { useParams, useSearchParams } from "next/navigation";
import { CanvasWorkspace } from "@/components/episode-editor/CanvasWorkspace";
import type { CanvasMode } from "@/lib/episode-editor/canvas";

export default function CanvasPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const modeParam = searchParams.get("mode");
  return <CanvasWorkspace projectId={String(params.projectId)} episodeId={String(params.episodeId)} initialShotId={searchParams.get("shotId") || ""} initialMode={modeParam === "scene" ? "scene" as CanvasMode : "shot"} />;
}
