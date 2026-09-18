import type { Metadata } from "next";
import AutoStudio from "@/components/AutoStudio";

export const metadata: Metadata = {
  title: "Auto 剧本视频工作台",
  description: "从剧本自动提取角色、场景与分镜，并批量生成视频",
};

// Auto 页面需要每次从最新构建读取入口，避免生产代理长期缓存旧版分镜交互。
export const dynamic = "force-dynamic";

export default function AutoPage() {
  return <AutoStudio />;
}
