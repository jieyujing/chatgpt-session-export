import { cleanComponents } from "../parser/components";
import type { ContentNode, Message, ExportDocument } from "./model";

export const scopeLabels = {
  whole: "整段会话",
  select: "选择问答",
  answers: "仅选回答",
} as const;
export type ScopeMode = keyof typeof scopeLabels;

export function eligible(mode: ScopeMode, message: Message) {
  return mode !== "answers" || message.role === "assistant";
}

export function answerSelection(
  messages: readonly Message[],
  previous?: ReadonlySet<number>,
) {
  return new Set(
    messages.flatMap((m, i) =>
      eligible("answers", m) && (!previous || previous.has(i)) ? [i] : [],
    ),
  );
}

type ScopeState = {
  messages: readonly Message[];
  mode: ScopeMode;
  selected: ReadonlySet<number>;
  // Provenance of an explicit bulk selection, never an instruction to select more.
  bulkAnswers: boolean;
  historyApplied: boolean;
  // No longer gates export; kept optional so older callers remain compatible.
  accepted?: boolean;
  conversationTitle?: string;
  busy: boolean;
  printPreview: boolean;
};

function contentText(n: ContentNode): string {
  if ("text" in n) return n.raw ? cleanComponents(n.text) : n.text;
  return n.k === "br" ? " " : n.c.map(contentText).join("");
}

export function exportScope(state: ScopeState) {
  const {
    messages,
    mode,
    selected,
    bulkAnswers,
    historyApplied,
    conversationTitle,
    busy,
    printPreview,
  } = state;
  const records = messages.filter(
    (m, i) => mode === "whole" || (selected.has(i) && eligible(mode, m)),
  );
  const questions = records.filter((m) => m.role === "user").length;
  const answers = records.length - questions;
  const partial = mode === "whole" || bulkAnswers || historyApplied;
  const ready = !busy && records.length > 0;
  const firstUser = messages.find((m) => m.role === "user");
  const fallbackTitle = firstUser
    ? contentText(firstUser.content).replace(/\s+/g, " ").trim()
    : "";
  const title =
    Array.from(
      ((conversationTitle || "").replace(/\s+/g, " ").trim() ||
        fallbackTitle ||
        "ChatGPT 会话") as string,
    )
      .slice(0, 120)
      .join("")
      .trim() || "ChatGPT 会话";
  const action = printPreview
    ? "打开 PDF 打印预览"
    : partial
      ? "导出部分记录"
      : "导出选段";
  // Preview and execution share naming, including sanitization and the partial marker.
  // Naming alone never creates an export document or bypasses the readiness gate.
  function filename(date: Date): string {
    const day = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
    const fileTitle =
      Array.from(
        title
          .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
          .replace(/\s+/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-+|-+$/g, ""),
      )
        .slice(0, 80)
        .join("")
        .replace(/^-+|-+$/g, "") || "ChatGPT-会话";
    return `${fileTitle}-${day}${partial ? "-部分" : ""}`;
  }
  // Format the snapshot only on execution. No document can be obtained while blocked.
  function prepare(date: Date): { out: ExportDocument; name: string } {
    const label = partial ? "部分记录（历史完整性及分支未独立核实）" : "选段";
    const meta = `${label} · ${records.length} 条 · ${date.toLocaleString("zh-CN", { hour12: false })}`;
    const name = filename(date);
    return { out: { title, meta, ms: records }, name };
  }
  return {
    title,
    filename,
    questions,
    answers,
    partial,
    action,
    prepare: ready ? prepare : null,
  };
}
