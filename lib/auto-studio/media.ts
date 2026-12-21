const persistedAutoImageUrls = new Map<string, Promise<string>>();

export function persistLegacyAutoImageUrl(imageUrl: string): Promise<string> {
  const source = new URL(imageUrl, window.location.origin);
  if (source.pathname !== "/api/auto/images/file") return Promise.resolve(imageUrl);
  const cached = persistedAutoImageUrls.get(source.toString());
  if (cached) return cached;
  const request = fetch("/api/auto/images/persist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      taskId: source.searchParams.get("taskId") || "",
      filename: source.searchParams.get("filename") || "",
      subfolder: source.searchParams.get("subfolder") || "",
      type: source.searchParams.get("type") || "output",
    }),
  })
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok || typeof data.url !== "string") {
        throw new Error(data.error || "旧图片持久化失败");
      }
      return data.url;
    })
    .catch((error) => {
      persistedAutoImageUrls.delete(source.toString());
      throw error;
    });
  persistedAutoImageUrls.set(source.toString(), request);
  return request;
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("图片读取失败"));
    reader.readAsDataURL(file);
  });
}


export async function resolveReferenceImage(image: string) {
  const source = image.trim();
  if (!source || source.startsWith("data:")) return source;
  const absoluteUrl = /^https?:\/\//i.test(source)
    ? source
    : new URL(source, window.location.origin).toString();
  // 将本站图片转成 data URL，既能兼容 H3 服务端上传，也能避免把 localhost 地址交给外部模型。
  if (new URL(absoluteUrl).origin === window.location.origin) {
    try {
      const response = await fetch(absoluteUrl);
      if (response.ok) return fileToDataUrl(await response.blob());
    } catch {
      // 读取失败时保留原 URL，让后端返回明确的模型错误。
    }
  }
  return absoluteUrl;
}

// AutoDL 只接收外部 URL；本站或 data URL 参考图先转存为公开地址。
export async function resolveAutoDLReferenceImage(image: string) {
  const resolved = await resolveReferenceImage(image);
  if (!resolved.startsWith("data:")) return resolved;
  const response = await fetch("/api/storage/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dataUrl: resolved,
      filename: `autodl-reference-${Date.now()}.png`,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.url !== "string") {
    throw new Error(data.error || "AutoDL 参考图上传失败，请先配置云端存储");
  }
  return data.url;
}
