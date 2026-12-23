import {
  delay,
  loadHistory,
  type Captured,
  type FetchCapture,
} from "../adapters/api";
import { assertApiBranch, preserveSelection, type Message } from "./model";

type Source = Pick<FetchCapture, "current" | "request">;
interface HistorySubscriber {
  signal: AbortSignal;
  check: () => void;
  progress: (pages: number) => void;
  resolve: (records: Message[]) => void;
  reject: (error: unknown) => void;
  onAbort: () => void;
}
interface HistoryJob {
  controller: AbortController;
  subscribers: Set<HistorySubscriber>;
  records?: Message[];
  pages: number;
  started: boolean;
}

const historyJobs = new Map<Captured, HistoryJob>();

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error("已取消。");
}
function removeSubscriber(
  root: Captured,
  job: HistoryJob,
  subscriber: HistorySubscriber,
  error?: unknown,
) {
  if (!job.subscribers.delete(subscriber)) return;
  subscriber.signal.removeEventListener("abort", subscriber.onAbort);
  if (error !== undefined) subscriber.reject(error);
  if (!job.subscribers.size) {
    job.controller.abort(error ?? new Error("已取消。"));
    historyJobs.delete(root);
  }
}
function startHistoryJob(
  root: Captured,
  request: FetchCapture["request"],
  origin: string,
  job: HistoryJob,
) {
  const check = () => {
    for (const subscriber of [...job.subscribers]) {
      if (subscriber.signal.aborted) {
        removeSubscriber(root, job, subscriber, abortReason(subscriber.signal));
        continue;
      }
      try {
        subscriber.check();
      } catch (error) {
        removeSubscriber(root, job, subscriber, error);
      }
    }
    if (!job.subscribers.size) throw new Error("已取消。");
  };
  const progress = (pages: number) => {
    job.pages = pages;
    for (const subscriber of job.subscribers) {
      try {
        subscriber.progress(pages);
      } catch {
        // A presentation callback must never break the shared request.
      }
    }
  };
  void loadHistory(
    root,
    request,
    origin,
    job.controller.signal,
    check,
    progress,
  )
    .then((records) => {
      job.records = records;
      const subscribers = [...job.subscribers];
      job.subscribers.clear();
      for (const subscriber of subscribers) {
        subscriber.signal.removeEventListener("abort", subscriber.onAbort);
        subscriber.resolve(records);
      }
    })
    .catch((error) => {
      const subscribers = [...job.subscribers];
      job.subscribers.clear();
      historyJobs.delete(root);
      for (const subscriber of subscribers) {
        subscriber.signal.removeEventListener("abort", subscriber.onAbort);
        subscriber.reject(error);
      }
    });
}

export function peekHistory(root: Captured): Message[] | null {
  return historyJobs.get(root)?.records ?? null;
}

/**
 * Share one pagination job between consumers of the same captured conversation:
 * the background timeline load and the export dialog. Each caller keeps its own
 * cancellation and validation; only the network work is shared.
 */
export function loadHistoryShared(
  root: Captured,
  request: FetchCapture["request"],
  origin: string,
  signal: AbortSignal,
  check: () => void,
  progress: (pages: number) => void,
): Promise<Message[]> {
  const existing = historyJobs.get(root);
  if (existing?.records) {
    try {
      if (signal.aborted) throw abortReason(signal);
      check();
    } catch (error) {
      return Promise.reject(error);
    }
    return Promise.resolve(existing.records);
  }
  let job = existing;
  if (!job) {
    for (const [key, old] of historyJobs)
      if (key !== root && !old.subscribers.size) historyJobs.delete(key);
    job = {
      controller: new AbortController(),
      subscribers: new Set(),
      pages: 0,
      started: false,
    };
    historyJobs.set(root, job);
  }
  const ownJob = job;
  return new Promise<Message[]>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const subscriber: HistorySubscriber = {
      signal,
      check,
      progress,
      resolve,
      reject,
      onAbort: () =>
        removeSubscriber(root, ownJob, subscriber, abortReason(signal)),
    };
    ownJob.subscribers.add(subscriber);
    signal.addEventListener("abort", subscriber.onAbort, { once: true });
    if (ownJob.pages) {
      try {
        progress(ownJob.pages);
      } catch {
        // See progress() in startHistoryJob.
      }
    }
    if (!ownJob.started) {
      ownJob.started = true;
      startHistoryJob(root, request, origin, ownJob);
    }
  });
}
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
  const records = await loadHistoryShared(
    root,
    source.request.bind(source),
    origin,
    signal,
    () => {
      validate();
    },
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
