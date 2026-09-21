import type { CanvasNode } from "@/lib/episode-editor/canvas";

export type CanvasViewportPoint = { x: number; y: number };
export type CanvasViewportRect = { left: number; top: number; right: number; bottom: number };
export type CanvasPan = { x: number; y: number };

export const CANVAS_NODE_WIDTH = 220;
export const CANVAS_NODE_HEIGHT = 150;

/** 将视口中的鼠标坐标转换为画布世界坐标。 */
export function viewportToWorld(point: CanvasViewportPoint, pan: CanvasPan, zoom: number): CanvasViewportPoint {
  return { x: (point.x - pan.x) / zoom, y: (point.y - pan.y) / zoom };
}

/** 将画布世界坐标转换为视口坐标。 */
export function worldToViewport(point: CanvasViewportPoint, pan: CanvasPan, zoom: number): CanvasViewportPoint {
  return { x: point.x * zoom + pan.x, y: point.y * zoom + pan.y };
}

/** 以鼠标位置为中心调整缩放，保证鼠标指向的世界位置不漂移。 */
export function zoomPanAtViewportPoint(point: CanvasViewportPoint, pan: CanvasPan, currentZoom: number, nextZoom: number): CanvasPan {
  return {
    x: point.x - (point.x - pan.x) * nextZoom / currentZoom,
    y: point.y - (point.y - pan.y) * nextZoom / currentZoom,
  };
}

export function viewportRectToWorld(rect: CanvasViewportRect, pan: CanvasPan, zoom: number): CanvasViewportRect {
  const topLeft = viewportToWorld({ x: rect.left, y: rect.top }, pan, zoom);
  const bottomRight = viewportToWorld({ x: rect.right, y: rect.bottom }, pan, zoom);
  return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
}

/** 统一处理反向拖拽，避免框选从右下向左上时出现负尺寸。 */
export function normalizeViewportRect(rect: CanvasViewportRect): CanvasViewportRect {
  return {
    left: Math.min(rect.left, rect.right),
    top: Math.min(rect.top, rect.bottom),
    right: Math.max(rect.left, rect.right),
    bottom: Math.max(rect.top, rect.bottom),
  };
}

export function canvasNodeIntersectsSelection(node: CanvasNode, selection: CanvasViewportRect, pan: CanvasPan, zoom: number): boolean {
  const worldSelection = viewportRectToWorld(selection, pan, zoom);
  return canvasBoundsOverlap(canvasNodeBounds(node), worldSelection);
}

export function selectCanvasNodes(nodes: CanvasNode[], selection: CanvasViewportRect, pan: CanvasPan, zoom: number): string[] {
  return nodes.filter((node) => canvasNodeIntersectsSelection(node, selection, pan, zoom)).map((node) => node.id);
}

export function canvasNodeBounds(node: CanvasNode): CanvasViewportRect {
  return { left: node.x, top: node.y, right: node.x + (node.width || CANVAS_NODE_WIDTH), bottom: node.y + (node.height || CANVAS_NODE_HEIGHT) };
}

export function canvasBoundsOverlap(a: CanvasViewportRect, b: CanvasViewportRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}
