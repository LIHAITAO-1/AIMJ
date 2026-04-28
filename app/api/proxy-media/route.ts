import { NextRequest, NextResponse } from "next/server";

const FETCH_TIMEOUT_MS = 120_000;

function validateTargetUrl(urlStr: unknown): URL | null {
  if (typeof urlStr !== "string" || !urlStr.trim()) return null;
  let u: URL;
  try {
    u = new URL(urlStr.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;

  const allowed =
    /\.volces\.com$/i.test(host) ||
    /\.volcengineapi\.com$/i.test(host) ||
    /\.volcengine\.com$/i.test(host) ||
    /\.byteimg\.com$/i.test(host) ||
    /\.pstatp\.com$/i.test(host) ||
    /\.snssdk\.com$/i.test(host) ||
    /\.byted-static\.com$/i.test(host) ||
    /minimax/i.test(host) ||
    /\.mux\.com$/i.test(host) ||
    /\.blob\.vercel-storage\.com$/i.test(host) ||
    /\.cloudfront\.net$/i.test(host) ||
    /\.amazonaws\.com$/i.test(host) ||
    /\.akamaized\.net$/i.test(host) ||
    /\.googleapis\.com$/i.test(host) ||
    /\.qq\.com$/i.test(host);

  return allowed ? u : null;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { url?: string };
    const u = validateTargetUrl(body?.url);
    if (!u) {
      return NextResponse.json({ error: "不允许的媒体地址" }, { status: 400 });
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
    const upstream = await fetch(u.toString(), {
      signal: ac.signal,
      headers: { "User-Agent": "AIMJ-VideoCache/1.0" },
      redirect: "follow",
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return NextResponse.json({ error: `上游返回 ${upstream.status}` }, { status: 502 });
    }

    const ct = upstream.headers.get("content-type") || "application/octet-stream";
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": ct,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "拉取失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
