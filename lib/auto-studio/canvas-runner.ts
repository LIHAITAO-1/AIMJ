import type { CanvasDocument, CanvasNode } from "@/lib/episode-editor/canvas";
import { validateCanvasConnection } from "@/lib/episode-editor/canvas";

const generator = (node: CanvasNode) => node.kind.endsWith("-generate");

// Prefer branches reaching an output. A scratch generator is never charged just because it exists.
export function planCanvas(doc: CanvasDocument, selected: string[] = []) {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]));
  const chosen = selected
    .map((id) => nodes.get(id))
    .filter((n): n is CanvasNode => !!n && (generator(n) || n.kind === "output"));
  const outputs = doc.nodes.filter(
    (node) => node.kind === "output" && doc.edges.some((edge) => edge.target === node.id),
  );
  const targets = chosen.length ? chosen : outputs.length ? outputs : doc.nodes.filter(generator);
  const seen = new Set<string>(),
    visiting = new Set<string>();
  const plan: CanvasNode[] = [];
  function visit(node: CanvasNode) {
    if (visiting.has(node.id)) throw new Error(`画布存在循环连线：${node.title}`);
    if (seen.has(node.id)) return;
    visiting.add(node.id);
    const inputs = doc.edges.filter((edge) => edge.target === node.id);
    if (
      !node.url &&
      node.generationMode === "first-last" &&
      ["start-frame", "end-frame"].some((port) => !inputs.some((edge) => edge.targetPort === port))
    )
      throw new Error(`${node.title} 缺少首尾帧连线`);
    if (!node.url && node.generationMode === "video-to-audio") throw new Error("暂不支持视频提取音频");
    for (const edge of inputs) {
      const source = nodes.get(edge.source);
      if (!source) throw new Error(`${node.title} 缺少上游节点`);
      const issue = validateCanvasConnection(
        source,
        edge.sourcePort || "output",
        node,
        edge.targetPort || "input",
      );
      if (issue) throw new Error(`${node.title}：${issue}`);
      if (source.kind === "reroute" || (!generator(source) && doc.edges.some((e) => e.target === source.id)))
        throw new Error(`${source.title} 请直接连接到生成节点`);
      if ((source.kind === "video" || source.kind === "image") && !source.url)
        throw new Error(`${source.title} 还没有上传素材`);
      if (source.kind === "text" && !source.text?.trim()) throw new Error(`${source.title} 提示词为空`);
      visit(source);
    }
    visiting.delete(node.id);
    seen.add(node.id);
    if (generator(node) && !node.url) plan.push(node);
  }
  targets.forEach(visit);
  return plan;
}

export async function executeCanvas(
  doc: CanvasDocument,
  plan: CanvasNode[],
  signal: AbortSignal,
  execute: (node: CanvasNode, snapshot: CanvasDocument, index: number) => Promise<string | undefined>,
) {
  let snapshot = doc;
  for (let index = 0; index < plan.length; index++) {
    const node = plan[index];
    signal.throwIfAborted();
    const url = await execute(node, snapshot, index);
    signal.throwIfAborted();
    if (!url) throw new Error(`${node.title} 未返回结果，已停止后续节点`);
    snapshot = {
      ...snapshot,
      nodes: snapshot.nodes.map((item) => (item.id === node.id ? { ...item, url } : item)),
    };
  }
  return snapshot;
}
