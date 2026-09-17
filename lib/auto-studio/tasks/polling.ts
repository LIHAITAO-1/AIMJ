export type PollUntilOptions<T> = {
  deadline: number;
  intervalMs: number;
  timeoutMessage: string;
  poll: () => Promise<T | undefined>;
  signal?: AbortSignal;
};

function abortError(): Error {
  const error = new Error("请求已取消");
  error.name = "AbortError";
  return error;
}

function waitForNextPoll(intervalMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, intervalMs));
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 按间隔轮询，并在成功、失败、超时或取消时清理定时器。 */
export async function pollUntil<T>({ deadline, intervalMs, timeoutMessage, poll, signal }: PollUntilOptions<T>): Promise<T> {
  while (Date.now() < deadline) {
    await waitForNextPoll(intervalMs, signal);
    if (Date.now() >= deadline) break;
    const result = await poll();
    if (result !== undefined) return result;
  }
  throw new Error(timeoutMessage);
}
