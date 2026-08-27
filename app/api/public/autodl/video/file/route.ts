import { NextRequest, NextResponse } from "next/server";
import { fetchAutoDLVideoSource, queryAutoDLVideo } from "@/lib/autodl-comfyui";

// 使用服务端 Token 读取 AutoDL 临时视频地址，避免在浏览器中暴露鉴权信息。
export async function GET(request: NextRequest) {
  const taskId = request.nextUrl.searchParams.get("taskId")?.trim() || "";
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(taskId)) {
    return new NextResponse("缺少有效任务 ID", { status: 400 });
  }
  try {
    const result = await queryAutoDLVideo(taskId);
    if (result.status !== "ready" || !result.sourceUrl) {
      return new NextResponse(result.error || "AutoDL 视频尚未就绪", { status: 404 });
    }
    const upstream = await fetchAutoDLVideoSource(result.sourceUrl);
    if (!upstream.ok || !upstream.body) {
      return new NextResponse("AutoDL 视频文件暂时不可用", { status: 502 });
    }
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "video/mp4",
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "AutoDL 视频文件读取失败" },
      { status: 502 },
    );
  }
}
