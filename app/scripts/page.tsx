import type { Metadata } from "next";
import ScriptLibrary from "@/components/ScriptLibrary";

export const metadata: Metadata = { title: "剧本库 | 叙咔短剧", description: "上传、整理和阅读你的剧本文件" };

export default function ScriptsPage() {
  return <ScriptLibrary />;
}
