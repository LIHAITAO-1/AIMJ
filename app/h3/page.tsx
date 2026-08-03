import type { Metadata } from "next";
import PublicH3Studio from "@/components/PublicH3Studio";

export const metadata: Metadata = {
  title: "MiniMax H3 视频生成 | 叮咛短剧",
  description: "使用 MiniMax H3 生成文字、图片和参考图视频",
};

export default function H3Page() {
  return <PublicH3Studio />;
}
