import { delay, loadHistory, type FetchCapture } from "../adapters/api";
import { assertApiBranch, preserveSelection, type Message } from "./model";

type Source = Pick<FetchCapture, "current" | "request">;
export function verifyBranch(records: Message[], visible: Message[]) {
  const anchors = visible.filter((m) => m.stableId);
  if (anchors.length) assertApiBranch(records, anchors);
  return anchors.length >= 2 ? "matched" : "uncertain";
}

// Keep the candidate separate until the latest selection and page are checked.
export async function prepareHistory(
  source: Source,
  origin: string,
  snapshot: Message[],
  signal: AbortSignal,
  check: () => Message[],
  progress: (n: number) => void,
) {
  signal.throwIfAborted();
  check();
  const deadline = Date.now() + 3000;
  let root = source.current();
  while (!root && Date.now() < deadline) {
    await delay(Math.min(100, deadline - Date.now()), signal);
    root = source.current();
  }
  signal.throwIfAborted();
  if (!root) throw Error("未捕获当前会话请求，请刷新页面后重试。");
  const validate = () => {
    signal.throwIfAborted();
    const visible = check();
    if (source.current() !== root)
      throw Error("会话数据已刷新，请重新打开导出。");
    return visible;
  };
  validate();
  const records = await loadHistory(
    root,
    source.request.bind(source),
    origin,
    signal,
    validate,
    progress,
  );
  // Check even the original anchors that may have scrolled out during pagination.
  verifyBranch(records, snapshot);
  const status = verifyBranch(records, validate());
  return {
    status,
    apply(selected: Set<number>, confirmed: boolean) {
      const latest = verifyBranch(records, validate());
      if (!confirmed && (status === "uncertain" || latest === "uncertain"))
        throw Error("可见消息不足，请重新核对后加载。");
      return {
        root,
        records,
        selected: preserveSelection(snapshot, records, selected),
        uncertain: latest === "uncertain",
      };
    },
  };
}
