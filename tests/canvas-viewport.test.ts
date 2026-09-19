import { describe, expect, it } from "vitest";
import {
  canvasNodeIntersectsSelection,
  selectCanvasNodes,
  viewportToWorld,
  worldToViewport,
  zoomPanAtViewportPoint,
} from "@/lib/episode-editor/canvas-viewport";
import type { CanvasNode } from "@/lib/episode-editor/canvas";

const node = (id: string, x: number, y: number): CanvasNode => ({
  id,
  kind: "text",
  title: id,
  x,
  y,
});

describe("画布视口工具", () => {
  it("可以在视口坐标和世界坐标之间互转", () => {
    const pan = { x: 120, y: -40 };
    const zoom = 1.5;
    const world = { x: 240, y: 160 };
    const viewport = worldToViewport(world, pan, zoom);

    expect(viewport).toEqual({ x: 480, y: 200 });
    expect(viewportToWorld(viewport, pan, zoom)).toEqual(world);
  });

  it("缩放时保持鼠标指向的世界位置不漂移", () => {
    const point = { x: 460, y: 280 };
    const pan = { x: 120, y: 40 };
    const nextPan = zoomPanAtViewportPoint(point, pan, 1, 1.5);

    expect(viewportToWorld(point, pan, 1)).toEqual(viewportToWorld(point, nextPan, 1.5));
  });

  it("节点只要部分进入框选区域就会被选中", () => {
    const nodes = [node("partial", 100, 100), node("outside", 500, 500)];
    const selection = { left: 0, top: 0, right: 110, bottom: 110 };

    expect(canvasNodeIntersectsSelection(nodes[0], selection, { x: 0, y: 0 }, 1)).toBe(true);
    expect(selectCanvasNodes(nodes, selection, { x: 0, y: 0 }, 1)).toEqual(["partial"]);
  });

  it("空框选不会误选节点", () => {
    expect(selectCanvasNodes([node("one", 100, 100)], { left: 10, top: 10, right: 10, bottom: 10 }, { x: 0, y: 0 }, 1)).toEqual([]);
  });
});
