import type { CanvasDocument, CanvasNode } from "@/lib/episode-editor/canvas";

export type CanvasReferenceMedia = {
  images: string[];
  videos: string[];
};

function mediaKind(node: CanvasNode): "image" | "video" | undefined {
  if (node.kind === "image" || node.kind === "image-generate") return "image";
  if (node.kind === "video" || node.kind === "video-generate" || node.kind === "output") return "video";
  return undefined;
}

export function isReferenceVideoNode(node: CanvasNode | undefined): boolean {
  return node?.kind === "video-generate" && (node.generationMode === "reference-to-video" || node.toolMode === "reference-to-video");
}

export function collectCanvasReferenceMedia(document: CanvasDocument, targetNodeId: string): CanvasReferenceMedia {
  const nodesById = new Map(document.nodes.map((node) => [node.id, node]));
  const images: string[] = [];
  const videos: string[] = [];
  const seenImages = new Set<string>();
  const seenVideos = new Set<string>();

  for (const edge of document.edges) {
    if (edge.target !== targetNodeId) continue;
    const source = nodesById.get(edge.source);
    const url = source?.url?.trim();
    const kind = source ? mediaKind(source) : undefined;
    if (!url || !kind) continue;
    if (kind === "image" && (!edge.targetPort || edge.targetPort === "reference-image" || edge.targetPort === "start-frame" || edge.targetPort === "end-frame") && !seenImages.has(url)) {
      seenImages.add(url);
      images.push(url);
    }
    if (kind === "video" && (!edge.targetPort || edge.targetPort === "reference-video" || edge.targetPort === "source-video") && !seenVideos.has(url)) {
      seenVideos.add(url);
      videos.push(url);
    }
  }

  return { images, videos };
}
