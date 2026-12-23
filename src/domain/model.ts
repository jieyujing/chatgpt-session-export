export type Role = "user" | "assistant";
export type ContentNode =
  | { text: string; raw?: boolean; math?: boolean }
  | { k: string; c: ContentNode[]; href?: string; lang?: string };
export interface Message {
  id: string;
  role: Role;
  source: "dom" | "api";
  stableId: boolean;
  seq: number | null;
  content: ContentNode;
  labels: string[];
  body?: Element;
}
export interface ExportDocument {
  title: string;
  meta: string;
  ms: Message[];
}
export interface Page {
  records: Message[];
  info: { start_cursor: string | null; has_previous_page: boolean };
  title?: string;
}
export function messageKey(m: Message): string {
  return JSON.stringify([m.id, m.role, m.seq, m.content, m.labels]);
}
function uniqueIndex(ms: Message[]): Map<string, number> {
  const index = new Map<string, number>();
  for (const [i, m] of ms.entries()) {
    if (!m.id || index.has(m.id))
      throw new Error("消息 ID 缺失或重复，无法验证分支。");
    index.set(m.id, i);
  }
  return index;
}
export function assertVisibleSubset(
  snapshot: Message[],
  visible: Message[],
): void {
  if (!visible.length) throw new Error("当前页面没有可验证消息。");
  const index = uniqueIndex(snapshot);
  uniqueIndex(visible);
  let last = -1;
  for (const m of visible) {
    const i = index.get(m.id);
    if (
      i === undefined ||
      i <= last ||
      messageKey(snapshot[i]) !== messageKey(m)
    )
      throw new Error("当前可见内容或分支已变化，请关闭后重新扫描。");
    last = i;
  }
}
export function assertApiBranch(history: Message[], visible: Message[]): void {
  if (!visible.length || visible.some((m) => !m.stableId))
    throw new Error("没有可靠的页面消息 ID，无法验证接口分支；保留网页记录。");
  const index = uniqueIndex(history);
  uniqueIndex(visible);
  let last = -1;
  for (const m of visible) {
    const i = index.get(m.id);
    if (i === undefined || i <= last || history[i].role !== m.role)
      throw new Error("接口消息与当前分支不匹配；保留网页记录。");
    last = i;
  }
}
export function mergePages(newestFirst: Page[]): Message[] {
  const result = new Map<string, Message>();
  for (const page of [...newestFirst].reverse()) {
    uniqueIndex(page.records);
    const existing = [...result.keys()];
    const overlap = page.records
      .filter((m) => result.has(m.id))
      .map((m) => m.id);
    if (
      overlap.length &&
      (overlap.some((id, i) => page.records[i]?.id !== id) ||
        overlap.some(
          (id, i) => existing[existing.length - overlap.length + i] !== id,
        ))
    )
      throw new Error("分页重叠顺序异常。");
    for (const m of page.records) {
      const old = result.get(m.id);
      if (
        old &&
        (old.role !== m.role ||
          JSON.stringify(old.content) !== JSON.stringify(m.content))
      )
        throw new Error("分页消息内容冲突。");
      if (!old) result.set(m.id, m);
    }
  }
  if (!result.size) throw new Error("接口未返回可导出的问答。");
  return [...result.values()].map((m, i) => ({ ...m, seq: i + 1 }));
}
export function preserveSelection(
  old: Message[],
  next: Message[],
  indices: Set<number>,
): Set<number> {
  const index = uniqueIndex(next);
  const out = new Set<number>();
  for (const i of indices) {
    const m = old[i],
      j = m && index.get(m.id);
    if (
      m &&
      m.stableId &&
      j !== undefined &&
      next[j].stableId &&
      next[j].role === m.role
    )
      out.add(j);
  }
  return out;
}
