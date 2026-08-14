import { NextRequest, NextResponse } from "next/server";
import mammoth from "mammoth";

export async function POST(req: NextRequest) {
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const { text } = await req.json();
    return NextResponse.json({ text: String(text || "").trim() });
  }
  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  if (!file) {
    return NextResponse.json({ error: "请上传文件或传入 text" }, { status: 400 });
  }
  const name = (file.name || "").toLowerCase();
  const buf = Buffer.from(await file.arrayBuffer());

  if (name.endsWith(".docx") || name.endsWith(".doc")) {
    try {
      const result = await mammoth.extractRawText({ buffer: buf });
      return NextResponse.json({ text: (result.value || "").trim() });
    } catch (e) {
      return NextResponse.json(
        { error: "Word 解析失败：" + (e instanceof Error ? e.message : String(e)) },
        { status: 400 }
      );
    }
  }

  if (name.endsWith(".pdf")) {
    try {
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const data = new Uint8Array(buf);
      const doc = await getDocument({ data }).promise;
      const numPages = doc.numPages;
      const pages: string[] = [];
      for (let i = 1; i <= numPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ("str" in item ? item.str || "" : ""))
          .join("");
        pages.push(text);
      }
      return NextResponse.json({ text: pages.join("\n\n").trim() });
    } catch (e) {
      return NextResponse.json(
        { error: "PDF 解析失败：" + (e instanceof Error ? e.message : String(e)) },
        { status: 400 }
      );
    }
  }

  if (name.endsWith(".txt") || name.endsWith(".md")) {
    return NextResponse.json({ text: buf.toString("utf8").replace(/^\uFEFF/, "").trim() });
  }

  return NextResponse.json(
    { error: "仅支持 .docx / .doc / .pdf 或直接粘贴文本" },
    { status: 400 }
  );
}
