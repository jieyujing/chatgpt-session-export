import type { ScopeMode } from "../domain/exportScope";
import { icon } from "./icons";

export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  className = "",
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};

export function button(
  text: string,
  click: () => void,
  className = "btn btn-secondary btn-sm",
  glyph?: Parameters<typeof icon>[0],
) {
  const node = el("button", text, className);
  node.type = "button";
  if (glyph) node.prepend(icon(glyph));
  node.addEventListener("click", click);
  return node;
}

export type Format = "MD" | "HTML" | "PNG" | "PDF";
export const formats: {
  value: Format;
  label: string;
  hint: string;
  glyph: Parameters<typeof icon>[0];
}[] = [
  { value: "MD", label: "Markdown", hint: "继续编辑整理", glyph: "file-text" },
  { value: "HTML", label: "HTML", hint: "保留排版样式", glyph: "file-code" },
  {
    value: "PNG",
    label: "PNG 长图",
    hint: "分享长图，较慢",
    glyph: "file-png",
  },
  { value: "PDF", label: "PDF", hint: "打印预览中另存", glyph: "file-pdf" },
];

export function spinner() {
  const node = el("span", "", "spinner");
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function notice(
  tone: "loading" | "success" | "warn" | "error" | "info",
  title: string,
  description: string,
  actions: HTMLButtonElement[] = [],
) {
  const node = el("div", "", `notice notice--${tone}`);
  const body = el("div", "", "notice-body");
  node.setAttribute(
    "role",
    tone === "error" || tone === "warn" ? "alert" : "status",
  );
  node.append(
    tone === "loading"
      ? spinner()
      : icon(
          tone === "success"
            ? "check-circle"
            : tone === "info"
              ? "info"
              : "warning-circle",
        ),
    body,
  );
  body.append(
    el("div", title, "notice-title"),
    el("div", description, "notice-desc"),
  );
  if (actions.length) {
    const row = el("div", "", "notice-actions");
    row.append(...actions);
    body.append(row);
  }
  return node;
}

// Static shell only. Conversation text, errors and file names are always textContent.
export function createView(
  close: () => void,
  onMode: (mode: ScopeMode) => void,
  onFormat: (format: Format) => void,
) {
  const back = el("div", "", "back");
  const pane = el("section", "", "pane dialog");
  pane.setAttribute("role", "dialog");
  pane.setAttribute("aria-modal", "true");
  pane.setAttribute("aria-labelledby", "export-title");
  pane.setAttribute("aria-describedby", "export-session");
  pane.id = "export-dialog";
  pane.tabIndex = -1;
  back.append(pane);

  const head = el("header", "", "dialog-head");
  const copy = el("div", "", "head-copy");
  const eyebrow = el("div", "本地生成 · 内容不会上传", "eyebrow");
  eyebrow.prepend(icon("shield-check"));
  const title = el("h2", "导出当前会话");
  title.id = "export-title";
  const session = el("p", "", "session-title");
  session.id = "export-session";
  const sessionName = el("span", "", "session-name");
  session.append(el("span", "会话", "session-label"), sessionName);
  copy.append(eyebrow, title, session);
  const closeButton = button("", close, "icon-btn", "x");
  closeButton.setAttribute("aria-label", "关闭导出窗口");
  closeButton.dataset.focusKey = "close";
  head.append(copy, closeButton);

  const body = el("div", "", "dialog-body");
  const workspace = el("div", "", "workspace");
  const main = el("div", "", "main");
  const scope = el("fieldset", "", "scope-fieldset");
  scope.append(el("legend", "导出范围", "sr-only"));
  const segmented = el("div", "", "segmented");
  const modes = new Map<ScopeMode, HTMLInputElement>();
  const choices: [ScopeMode, string, Parameters<typeof icon>[0]][] = [
    ["whole", "整段会话", "stack"],
    ["select", "选择问答", "list-checks"],
    ["answers", "仅选回答", "chat-dots"],
  ];
  for (const [value, text, glyph] of choices) {
    const label = el("label", "", "seg");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "scope";
    radio.value = value;
    radio.dataset.focusKey = `scope-${value}`;
    radio.setAttribute("aria-describedby", "export-scope-hint");
    radio.addEventListener("change", () => {
      if (radio.checked) onMode(value);
    });
    const caption = el("span", text);
    caption.prepend(icon(glyph));
    label.append(radio, caption);
    segmented.append(label);
    modes.set(value, radio);
  }
  const scopeHint = el("p", "", "scope-hint");
  scopeHint.id = "export-scope-hint";
  scope.append(segmented, scopeHint);
  const historyRegion = el("div", "", "history-region");
  const toolbar = el("div", "", "list-toolbar");
  const toolbarLeft = el("div", "", "toolbar-left");
  const listCount = el("span", "", "list-count");
  toolbarLeft.append(el("span", "会话内容", "list-title"), listCount);
  const toolbarRight = el("div", "", "toolbar-right");
  toolbar.append(toolbarLeft, toolbarRight);
  const list = el("div", "", "list message-scroll");
  list.tabIndex = 0;
  list.setAttribute("role", "region");
  list.setAttribute("aria-label", "可导出的会话内容");
  const messages = el("div", "", "message-list");
  list.append(messages);
  main.append(scope, historyRegion, toolbar, list);

  const rail = el("aside", "", "rail");
  rail.setAttribute("aria-label", "导出摘要与操作");
  const summary = el("section", "", "summary-card");
  const summaryTop = el("div", "", "summary-top");
  const badge = el("span", "", "badge");
  summaryTop.append(el("span", "导出摘要", "rail-label"), badge);
  const counts = el("div", "", "counts");
  const q = el("span", "0", "count-num");
  const a = el("span", "0", "count-num");
  for (const [number, label] of [
    [q, "个问题"],
    [a, "个回答"],
  ] as const) {
    const count = el("div", "", "count");
    count.append(number, el("span", label, "count-label"));
    counts.append(count);
  }
  const summaryNote = el("p", "", "summary-note");
  const filenameRow = el("div", "", "filename-row");
  const filenameLabel = el("span", "", "filename-label");
  const filename = el("code", "", "filename-code");
  filenameRow.append(filenameLabel, filename);
  summary.append(summaryTop, counts, summaryNote, filenameRow);

  const formatFieldset = el("fieldset", "", "format-fieldset");
  formatFieldset.append(el("legend", "文件格式", "rail-label"));
  const grid = el("div", "", "format-grid");
  const formatInputs = new Map<Format, HTMLInputElement>();
  for (const f of formats) {
    const card = el("label", "", "format-card");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "format";
    radio.value = f.value;
    radio.dataset.focusKey = `format-${f.value}`;
    radio.addEventListener("change", () => {
      if (radio.checked) onFormat(f.value);
    });
    const top = el("span", "", "fc-top");
    const mark = el("span", "", "fc-icon");
    mark.append(icon(f.glyph));
    top.append(mark, el("span", f.label, "fc-title"));
    const check = el("span", "", "fc-check");
    check.append(icon("check"));
    card.append(radio, top, el("span", f.hint, "fc-desc"), check);
    grid.append(card);
    formatInputs.set(f.value, radio);
  }
  formatFieldset.append(grid);
  const feedback = el("div", "", "rail-feedback");
  const cta = el("div", "", "cta-area");
  const reason = el("p", "", "cta-reason");
  reason.id = "export-reason";
  const run = button("导出为 MD", () => {}, "btn btn-primary btn-lg primary");
  run.dataset.focusKey = "export";
  const secondary = el("div", "", "cta-stack");
  const helper = el("p", "", "cta-helper");
  helper.id = "export-helper";
  run.setAttribute("aria-describedby", `${reason.id} ${helper.id}`);
  cta.append(reason, run, secondary, helper);
  rail.append(summary, formatFieldset, feedback, cta);
  workspace.append(main, rail);
  body.append(workspace);
  const live = el("div", "", "sr-only");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");
  pane.append(head, body, live);

  return {
    back,
    pane,
    closeButton,
    sessionName,
    modes,
    scopeHint,
    historyRegion,
    toolbarRight,
    listCount,
    list,
    messages,
    rail,
    badge,
    q,
    a,
    summaryNote,
    filenameLabel,
    filename,
    formatInputs,
    formatFieldset,
    feedback,
    reason,
    run,
    secondary,
    helper,
    live,
  };
}
