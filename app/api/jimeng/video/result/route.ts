import { NextRequest, NextResponse } from "next/server";
import { coerceJimengVideoResolution, getJimengVideoResult, JimengVideoMode, JimengVideoResolution } from "@/lib/jimeng";

interface ReqBody {
  taskId: string;
  mode?: JimengVideoMode;
  resolution?: JimengVideoResolution;
}

/**
 * 浏览器地址栏只会发 GET，看不到 POST 的 JSON，用户容易误以为「没有返回」。
 * GET 仅作说明用；真实查询必须用 POST + JSON 请求体。
 */
export async function GET() {
  return NextResponse.json({
    ok: false,
    hint: "此接口是 POST，在地址栏打开不会有查询结果 JSON。",
    howToViewInBrowser:
      "Chrome/Edge：F12 打开开发者工具 → 「网络」(Network) → 筛选 jimeng → 找到对 video/result 的 POST 请求 → 点开 → 「响应」(Response) 面板里即为 JSON。",
    postBody: {
      taskId: "string（必填，来自生成视频接口返回的 taskId）",
      mode: "text2video | image2video-first | image2video-first-last | image2video-camera（建议与生成时一致）",
      resolution: "720p | 1080p（建议与生成时一致）",
    },
    curlExample:
      'curl -s -X POST "http://localhost:3000/api/jimeng/video/result" -H "Content-Type: application/json" -d "{\\"taskId\\":\\"你的taskId\\",\\"mode\\":\\"image2video-first\\",\\"resolution\\":\\"720p\\"}"',
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ReqBody;
    const taskId = body?.taskId?.trim();
    if (!taskId) {
      return NextResponse.json({ error: "缺少 taskId 参数" }, { status: 400 });
    }
    const resolution = coerceJimengVideoResolution(body.resolution);
    const result = await getJimengVideoResult(taskId, body.mode, resolution);
    if (result.videoUrl) {
      return NextResponse.json({ ok: true, status: "ready", videoUrl: result.videoUrl, result: result.raw });
    }
    if (result.failed) {
      return NextResponse.json({
        ok: true,
        status: "failed",
        error: result.failMessage || "视频生成失败",
        result: result.raw,
      });
    }
    return NextResponse.json({ ok: true, status: "processing", result: result.raw });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "查询即梦视频结果失败";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

