const baseUrl = (process.env.AUTO_ANALYSIS_WORKER_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const token = process.env.AUTO_ANALYSIS_WORKER_TOKEN || "";
const headers = token ? { "x-auto-analysis-worker-token": token } : {};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || `WORKER_HTTP_${response.status}`);
  return data;
}

async function run() {
  for (;;) {
    try {
      const { claimed } = await request("/api/auto/analysis/worker/claim", {});
      if (!claimed) {
        await delay(800);
        continue;
      }
      await request("/api/auto/analysis/worker/execute", {
        jobId: claimed.job.id,
        workerToken: claimed.workerToken,
      });
    } catch (error) {
      console.error("Auto analysis worker:", error instanceof Error ? error.message : error);
      await delay(2000);
    }
  }
}

void run();
