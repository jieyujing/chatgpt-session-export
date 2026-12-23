import type { Message, ExportDocument } from "./model";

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
  busy: boolean;
  printPreview: boolean;
};

export function exportScope(state: ScopeState) {
  const {
    messages,
    mode,
    selected,
    bulkAnswers,
    historyApplied,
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
  const action = printPreview
    ? "打开 PDF 打印预览"
    : partial
      ? "导出部分记录"
      : "导出选段";
  // Format the snapshot only on execution. No document can be obtained while blocked.
  function prepare(date: Date): { out: ExportDocument; name: string } {
    const title =
      mode === "whole"
        ? "ChatGPT 会话记录"
        : questions === 0
          ? "ChatGPT 回答选段"
          : "ChatGPT 问答选段";
    const label = partial ? "部分记录（历史完整性及分支未独立核实）" : "选段";
    const meta = `${label} · ${records.length} 条 · ${date.toLocaleString("zh-CN", { hour12: false })}`;
    const day = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
    const name = `${title.replaceAll(" ", "-")}-${day}${partial ? "-部分" : ""}`;
    return { out: { title, meta, ms: records }, name };
  }
  return {
    questions,
    answers,
    partial,
    action,
    prepare: ready ? prepare : null,
  };
}
