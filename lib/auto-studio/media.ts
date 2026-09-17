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
