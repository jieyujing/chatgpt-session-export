export function throwIfAborted(signal: AbortSignal): void {
  signal.throwIfAborted();
}
export function abortable<T>(
  promise: PromiseLike<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    Promise.resolve(promise)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel));
  });
}
export async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  parent: AbortSignal,
  ms = 20000,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(parent.reason);
  parent.addEventListener("abort", cancel, { once: true });
  if (parent.aborted) cancel();
  const timer = setTimeout(
    () => controller.abort(new Error("请求超时，请重试。")),
    ms,
  );
  try {
    throwIfAborted(controller.signal);
    return await abortable(fn(controller.signal), controller.signal);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", cancel);
  }
}
export function planPages(
  total: number,
  intervals: [number, number][],
  height = 1200,
  maxPages = 100,
): [number, number][] {
  if (!Number.isFinite(total) || total <= 0 || height <= 10)
    throw new Error("无效页面尺寸。");
  const parts: [number, number][] = [];
  for (let start = 0; start < total; ) {
    let end = Math.min(total, start + height);
    if (end < total) {
      let old: number;
      do {
        old = end;
        for (const [a, b] of intervals)
          if (a < end && b > end) end = Math.min(end, a);
      } while (end < old);
      if (end <= start + 10)
        throw new Error("内容无法安全分页，请改用 HTML 或 PDF。");
    }
    parts.push([start, end]);
    if (parts.length > maxPages)
      throw new Error("图片超过 100 页，请分段选择或改用 HTML/PDF。");
    start = end;
  }
  return parts;
}
