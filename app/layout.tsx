import type { Metadata } from "next";
import "./globals.css";
import SeedDefaults from "@/components/SeedDefaults";

export const metadata: Metadata = {
  title: "漫剧工坊 - 快速制作漫剧",
  description: "根据小说章节制作漫剧：剧本、人物、场景、音色、视频一站式工作流",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        <SeedDefaults />
        {children}
      </body>
    </html>
  );
}
