import AutoCanvasWorkspace from "@/components/auto-studio/AutoCanvasWorkspace";
import type { CanvasMode } from "@/lib/episode-editor/canvas";

export default function AutoCanvasPage({ searchParams }: { searchParams: { projectId?: string; workspace?: string; shotId?: string; mode?: string } }) {
  const mode: CanvasMode = searchParams.mode === "scene" ? "scene" : "shot";
  return <AutoCanvasWorkspace projectId={searchParams.projectId || ""} workspaceKey={searchParams.workspace || ""} initialShotId={searchParams.shotId || ""} initialMode={mode} />;
}
