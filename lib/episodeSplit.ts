export interface SplitEpisode {
  title: string;
  content: string;
}

const EPISODE_HEADER_RE =
  /(?:^|\n)\s*(第\s*(?:\d+|[一二三四五六七八九十百千两]+)\s*(?:集|话|幕|章))\s*(?:[:：\-—]\s*(.*))?\s*(?:\n|$)/g;

export function splitScriptToEpisodes(fullText: string): SplitEpisode[] {
  const text = (fullText || "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  const matches: Array<{ index: number; rawTitle: string; extra?: string }> = [];
  EPISODE_HEADER_RE.lastIndex = 0;
  let m: RegExpExecArray | null = EPISODE_HEADER_RE.exec(text);
  while (m) {
    if (typeof m.index === "number") {
      matches.push({ index: m.index, rawTitle: m[1], extra: m[2] });
    }
    m = EPISODE_HEADER_RE.exec(text);
  }

  // 如果没有明显集数标记：当作单集
  if (matches.length === 0) {
    return [{ title: "第1集", content: text }];
  }

  const episodes: SplitEpisode[] = [];
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const start = current.index;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const chunk = text.slice(start, end).trim();
    const title = (current.rawTitle + (current.extra ? ` ${current.extra.trim()}` : "")).trim();
    episodes.push({ title, content: chunk });
  }

  // 过滤空
  return episodes.filter((e) => e.content.trim().length > 0);
}

