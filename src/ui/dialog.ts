import {
  answerSelection,
  eligible,
  exportScope,
  type ScopeMode,
} from "../domain/exportScope";
import {
  collect,
  streaming,
  conversationTitle,
  pagemeta,
  route,
  state,
} from "../adapters/dom";
import { htmlFile, markdown, plain, labels } from "../exporters/document";
import { pngFile, download, print } from "../exporters/files";
import { capture, type Captured } from "../adapters/api";
import {
  assertApiBranch,
  assertVisibleSubset,
  preserveSelection,
} from "../domain/model";
import { prepareHistory, verifyBranch } from "../domain/history";
import { throwIfAborted } from "../domain/operations";
import { icon } from "./icons";
import { sheet } from "./styles";
import { mountTimeline, setTimelineSuppressed, syncTimeline } from "./timeline";
import {
  el,
  button,
  createView,
  formats,
  notice,
  spinner,
  type Format,
} from "./view";

type Candidate = Awaited<ReturnType<typeof prepareHistory>>;
type HistoryState =
  | { kind: "idle" }
  | { kind: "loading"; page: number }
  | { kind: "pending" }
  | { kind: "failed"; message: string }
  | { kind: "cancelled"; forExport: boolean }
  | { kind: "dismissed" }
  | { kind: "applied"; lost: number };
type ResultFile = {
  name: string;
  format: Format;
  count: number;
  partial: boolean;
};
type ExportState =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "rendering"; current: number; total: number }
  | { kind: "cancelled" }
  | { kind: "success" | "print"; file: ResultFile }
  | { kind: "failed"; message: string };

const doc = document;
let host: HTMLDivElement | undefined;
let root: ShadowRoot | undefined;
let ctl: HTMLButtonElement | undefined;
let activeUrl: string | undefined;
let closeActive: (() => void) | null = null;
let refreshActive: (() => void) | null = null;

export function mount() {
  if (!host && doc.body) {
    host = el("div");
    host.dataset.localChatExport = "";
    root = host.attachShadow({ mode: "open" });
    root.append(el("style", sheet));
    ctl = button("导出会话", open, "launch launch-fab", "download-simple");
    ctl.setAttribute("aria-haspopup", "dialog");
    ctl.setAttribute("aria-controls", "export-dialog");
    root.append(ctl);
    mountTimeline(root);
    doc.body.append(host);
  }
  if (root) mountTimeline(root);
  if (closeActive && activeUrl !== state()) closeActive();
  else refreshActive?.();
  if (ctl) ctl.hidden = !route();
  syncTimeline();
}

function open() {
  if (!route() || closeActive || !root) return;
  const shadow = root;
  const url = state();
  const lifetime = new AbortController();
  let ms = collect();
  let domSnapshot = ms;
  let mode: ScopeMode = "whole";
  let selected = new Set<number>();
  const expandedMessages = new Set<string>();
  let bulkAnswers = false;
  let closed = false;
  let format: Format = "MD";
  let apiRoot: Captured | null = null;
  let uncertain = false;
  let history: HistoryState = { kind: "idle" };
  let result: ExportState = { kind: "idle" };
  let historyTask: AbortController | null = null;
  let pending: Candidate | null = null;
  let exportTask: AbortController | null = null;
  let isStreaming = streaming();
  let pageProblem = "";
  let historyKey = "";
  let feedbackKey = "";
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  const prior =
    doc.activeElement instanceof HTMLElement &&
    doc.activeElement !== host &&
    doc.activeElement !== doc.body &&
    doc.activeElement !== doc.documentElement
      ? doc.activeElement
      : ctl;
  // Native inert removes host-page controls from both keyboard and accessibility navigation.
  const background = [...doc.body.children]
    .filter(
      (node): node is HTMLElement =>
        node instanceof HTMLElement && node !== host,
    )
    .map((node) => ({ node, inert: node.inert }));
  for (const { node } of background) node.inert = true;
  const priorOverflow = doc.body.style.overflow;
  doc.body.style.overflow = "hidden";

  const v = createView(
    close,
    (next) => {
      if (busy()) return;
      mode = next;
      if (mode === "answers") selected = answerSelection(ms, selected);
      resetResult();
      render(true);
      announce(
        `已切换为${v.modes.get(next)?.parentElement?.textContent || ""}，已选 ${currentScope().questions} 个问题、${currentScope().answers} 个回答。`,
      );
    },
    (next) => {
      if (busy()) return;
      format = next;
      resetResult();
      render();
      announce(`已选择 ${formatLabel(next)} 格式。`);
    },
  );
  shadow.append(v.back);
  activeUrl = url;
  closeActive = close;
  refreshActive = refreshPage;
  setTimelineSuppressed(true);

  const focusKey = (key: string) => {
    const node = [
      ...v.pane.querySelectorAll<HTMLElement>("[data-focus-key]"),
    ].find(
      (node) =>
        node.dataset.focusKey === key &&
        !node.hasAttribute("disabled") &&
        !node.closest("[hidden]"),
    );
    node?.focus({ preventScroll: true });
  };
  function announce(text: string) {
    clearTimeout(announceTimer);
    v.live.textContent = "";
    announceTimer = setTimeout(() => {
      if (!closed) v.live.textContent = text;
    }, 50);
  }
  function busy() {
    return exportTask !== null;
  }
  function resetResult() {
    if (!busy()) result = { kind: "idle" };
  }
  function formatLabel(f = format) {
    return formats.find((item) => item.value === f)!.label;
  }
  function currentScope() {
    return exportScope({
      messages: ms,
      mode,
      selected,
      bulkAnswers,
      historyApplied: !!apiRoot,
      conversationTitle: sessionTitle(),
      busy: busy(),
      printPreview: format === "PDF",
    });
  }
  function sessionTitle() {
    return (
      conversationTitle() ||
      apiRoot?.root.title ||
      capture?.current()?.root.title ||
      plain(ms.find((m) => m.role === "user")?.content || { text: "" })
        .replace(/\s+/g, " ")
        .trim()
    );
  }
  function checkPage() {
    throwIfAborted(lifetime.signal);
    if (closed || !route() || state() !== url)
      throw Error("当前会话已切换，请重新打开导出。");
    if (streaming()) throw Error("回答仍在生成。请等待结束后重试。");
    const now = collect();
    try {
      assertVisibleSubset(domSnapshot, now);
    } catch (error) {
      if (domSnapshot.length) pageProblem = errorText(error);
      throw error;
    }
    return now;
  }
  function check() {
    const now = checkPage();
    if (!apiRoot) return;
    try {
      if (capture?.current() !== apiRoot)
        throw Error("会话数据已刷新，请重新打开导出。");
      if (verifyBranch(ms, now) === "uncertain" && !uncertain)
        throw Error("可见消息不足，请重新打开导出。");
    } catch (error) {
      pageProblem = errorText(error);
      throw error;
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    stopHistory();
    exportTask?.abort(new Error("已取消导出。"));
    lifetime.abort();
    clearTimeout(announceTimer);
    doc.removeEventListener("focusin", keepFocus, true);
    for (const { node, inert } of background) node.inert = inert;
    if (doc.body.style.overflow === "hidden")
      doc.body.style.overflow = priorOverflow;
    v.back.remove();
    closeActive = refreshActive = null;
    setTimelineSuppressed(false);
    if (prior?.isConnected) prior.focus();
    else ctl?.focus();
  }
  function keepFocus(event: FocusEvent) {
    if (!closed && !event.composedPath().includes(v.pane))
      v.closeButton.focus();
  }
  doc.addEventListener("focusin", keepFocus, true);
  v.pane.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      const nodes = [
        ...v.pane.querySelectorAll<HTMLElement>("button,input,[tabindex='0']"),
      ].filter(
        (node) =>
          !node.hasAttribute("disabled") &&
          node.getClientRects().length &&
          !(
            node instanceof HTMLInputElement &&
            node.type === "radio" &&
            !node.checked
          ),
      );
      const first = nodes[0],
        last = nodes.at(-1),
        active = shadow.activeElement;
      if (event.shiftKey && (active === first || !v.pane.contains(active))) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !v.pane.contains(active))
      ) {
        event.preventDefault();
        first?.focus();
      }
    }
  });
  v.run.addEventListener("click", () => {
    if (result.kind === "success" || result.kind === "print") close();
    else void doExport();
  });

  function contextualButton(
    text: string,
    fn: () => void,
    key: string,
    glyph?: Parameters<typeof icon>[0],
    style?: string,
  ) {
    const node = button(text, fn, style || "btn btn-secondary btn-sm", glyph);
    node.dataset.focusKey = key;
    node.disabled = busy();
    return node;
  }
  function renderHistory() {
    const gap = pagemeta(ms).gap;
    const key = JSON.stringify([
      history,
      isStreaming,
      pageProblem,
      gap,
      busy(),
      uncertain,
      ms.length,
    ]);
    if (key === historyKey) return;
    historyKey = key;
    v.historyRegion.replaceChildren();
    if (gap)
      v.historyRegion.append(
        notice(
          "warn",
          "可见轮次编号不连续",
          "页面可能没有展示全部轮次，导出前请核对最早一轮和已选条数。",
        ),
      );
    if (pageProblem) {
      v.historyRegion.append(
        notice("warn", "页面内容已变化，请重新读取", pageProblem, [
          contextualButton(
            "重新读取页面",
            rescanPage,
            "rescan",
            "arrow-clockwise",
          ),
        ]),
      );
    }
    if (isStreaming) {
      v.historyRegion.append(
        notice(
          "warn",
          "回答仍在生成中",
          "请等当前回答生成结束后再导出，避免保存不完整的内容。",
          [
            contextualButton(
              "重新检查",
              () => refreshPage(true),
              "recheck",
              "arrow-clockwise",
            ),
          ],
        ),
      );
    }
    let card: HTMLElement | null = null;
    switch (history.kind) {
      case "loading":
        card = notice(
          "loading",
          "正在补充更早的记录…",
          history.page
            ? `正在加载第 ${history.page} 页；完成并核验后更新列表。你可以先勾选，也可以直接导出当前记录。`
            : "正在等待当前会话请求。你可以先勾选，也可以直接导出当前记录。",
          [
            contextualButton(
              "取消加载",
              () => {
                stopHistory();
                history = { kind: "cancelled", forExport: false };
                render();
              },
              "history-cancel",
              undefined,
              "btn btn-ghost btn-sm",
            ),
          ],
        );
        break;
      case "failed":
        card = notice("error", "历史加载失败", history.message, [
          contextualButton(
            "重试加载",
            () => void loadEarlier(),
            "history-retry",
            "arrow-clockwise",
          ),
        ]);
        card
          .querySelector(".notice-body")
          ?.append(
            el(
              "div",
              "不加载历史，也可以继续导出当前网页记录。",
              "notice-hint",
            ),
          );
        break;
      case "pending":
        card = notice(
          "warn",
          "无法核实当前分支",
          "可靠消息不足 2 条，无法确认历史记录与当前分支一致。采用后可能替换网页内容，无法匹配的选择不会保留。",
          [
            contextualButton(
              "采用未核实的历史",
              () => {
                if (pending) applyHistory(pending, true);
              },
              "history-accept",
              undefined,
              "btn btn-amber btn-sm",
            ),
            contextualButton(
              "保留网页记录",
              () => {
                stopHistory();
                history = { kind: "dismissed" };
                render();
              },
              "history-reject",
            ),
          ],
        );
        card
          .querySelector(".notice-body")
          ?.append(
            el(
              "div",
              "不采用历史，也可以直接导出当前网页记录。",
              "notice-hint",
            ),
          );
        break;
      case "cancelled":
        card = notice(
          "info",
          history.forExport ? "已停止加载历史" : "已取消加载，保留网页记录",
          history.forExport
            ? "本次导出只包含当前已加载的内容，历史记录未补充。"
            : "当前列表只含网页消息，仍可继续选择或导出。",
          [
            contextualButton(
              "继续加载",
              () => void loadEarlier(),
              "history-retry",
              "arrow-clockwise",
              "btn btn-ghost btn-sm",
            ),
          ],
        );
        break;
      case "dismissed":
        card = notice(
          "info",
          "已保留网页记录",
          "未采用历史记录，当前列表只含网页消息。",
          [
            contextualButton(
              "重新加载",
              () => void loadEarlier(),
              "history-retry",
              "arrow-clockwise",
              "btn btn-ghost btn-sm",
            ),
          ],
        );
        break;
      case "applied":
        card = notice(
          "success",
          `已采用${uncertain ? "未核实的历史" : "历史记录"} · 共 ${ms.length} 条`,
          uncertain
            ? "历史与当前分支的一致性未核实，导出将标记为部分记录。"
            : "历史完整性及分支未独立核实，导出将标记为部分记录。",
        );
        if (history.lost) {
          const lost = el("div", "", "lost-note");
          lost.append(
            icon("warning-circle"),
            el(
              "span",
              `有 ${history.lost} 条选择无法可靠匹配，已取消勾选，请重新核对并选择。`,
            ),
          );
          card.querySelector(".notice-body")?.append(lost);
        }
        break;
    }
    if (card) {
      if (isStreaming || pageProblem) {
        for (const control of card.querySelectorAll("button"))
          control.disabled = true;
      }
      v.historyRegion.append(card);
    }
  }
  function renderToolbar() {
    const count =
      mode === "whole" ? ms.length : ms.filter((m) => eligible(mode, m)).length;
    v.listCount.textContent = `${mode === "whole" ? "已加载" : "显示"} ${count} 条`;
    v.toolbarRight.replaceChildren();
    if (mode === "whole")
      v.toolbarRight.append(
        el("span", "全部已加载消息都会导出", "toolbar-hint"),
      );
    else {
      if (mode === "answers") {
        const all = contextualButton(
          "全选已加载回答",
          () => {
            selected = answerSelection(ms);
            bulkAnswers = true;
            resetResult();
            render(true);
            announceCounts();
          },
          "select-all",
          "list-checks",
          "link-btn",
        );
        const ids = [...answerSelection(ms)];
        all.disabled =
          busy() || !ids.length || ids.every((id) => selected.has(id));
        v.toolbarRight.append(all);
      } else
        v.toolbarRight.append(el("span", "可逐条或按轮勾选", "toolbar-hint"));
      const clear = contextualButton(
        "清空选择",
        () => {
          selected.clear();
          bulkAnswers = false;
          resetResult();
          render(true);
          announceCounts();
        },
        "clear",
        undefined,
        "link-btn",
      );
      clear.disabled = busy() || !selected.size;
      v.toolbarRight.append(clear);
    }
  }
  function announceCounts() {
    const scope = currentScope();
    announce(
      `已选 ${scope.questions} 个问题、${scope.answers} 个回答${scope.partial ? "，将保存为部分记录" : ""}。`,
    );
  }
  function renderList() {
    const y = v.list.scrollTop;
    v.messages.replaceChildren();
    const rounds: number[][] = [];
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].role === "user" || !rounds.length) rounds.push([]);
      rounds.at(-1)!.push(i);
    }
    if (!rounds.length) {
      const empty = el("div", "", "empty-state");
      const glyph = el("div", "", "empty-icon");
      glyph.append(icon("file-text"));
      empty.append(
        glyph,
        el("h3", "还没有可导出的消息"),
        el("p", "页面里还没有识别到对话。等页面加载完成后，重新读取一次。"),
        contextualButton(
          "重新读取页面",
          rescanPage,
          "empty-reload",
          "arrow-clockwise",
        ),
      );
      v.messages.append(empty);
    }
    function checkbox(
      checked: boolean,
      text: string,
      key: string,
      change: (checked: boolean) => void,
    ) {
      const wrap = el("span", "", "check");
      const input = el("input");
      input.type = "checkbox";
      input.checked = checked;
      input.disabled = busy();
      input.dataset.focusKey = key;
      input.setAttribute("aria-label", text);
      input.addEventListener("change", () => {
        if (!busy()) change(input.checked);
      });
      wrap.append(input, el("span", "", "box"));
      return { wrap, input };
    }
    for (const [j, group] of rounds.entries()) {
      const ids = group.filter((i) => eligible(mode, ms[i]));
      if (!ids.length) continue;
      const card = el("section", "", "round");
      card.setAttribute("aria-label", `第 ${j + 1} 轮`);
      const head = el("div", "", "round-head");
      let roundCheck: HTMLInputElement | undefined;
      if (mode === "select" && ids.length > 1) {
        const label = el("label");
        const box = checkbox(
          false,
          `选择第 ${j + 1} 轮的全部消息`,
          `round-${j}`,
          (checked) => {
            ids.forEach((i) =>
              checked ? selected.add(i) : selected.delete(i),
            );
            bulkAnswers = false;
            resetResult();
            render(true);
            announceCounts();
          },
        );
        roundCheck = box.input;
        label.append(box.wrap);
        head.append(label);
      }
      head.append(
        el("span", `第 ${j + 1} 轮`, "round-index"),
        el("span", "", "round-rule"),
        el("span", `${ids.length} 条`, "round-count"),
      );
      const body = el("div", "", "round-body");
      const syncRound = () => {
        const n = ids.filter((i) => selected.has(i)).length;
        card.classList.toggle("has-selection", mode !== "whole" && n > 0);
        if (roundCheck) {
          roundCheck.checked = n === ids.length;
          roundCheck.indeterminate = n > 0 && n < ids.length;
        }
      };
      for (const i of ids) {
        const message = ms[i];
        const row = el(mode === "whole" ? "div" : "label", "", "row msg-row");
        row.classList.toggle(
          "is-selected",
          mode !== "whole" && selected.has(i),
        );
        if (mode !== "whole") {
          const box = checkbox(
            selected.has(i),
            `第 ${j + 1} 轮${labels[message.role]}`,
            `msg-${i}`,
            (checked) => {
              checked ? selected.add(i) : selected.delete(i);
              bulkAnswers = false;
              row.classList.toggle("is-selected", checked);
              syncRound();
              resetResult();
              render();
              announceCounts();
            },
          );
          row.append(box.wrap);
        }
        const snippet = el(
          "span",
          plain(message.content).replace(/\s+/g, " ").trim() ||
            "[无可预览文本]",
          "snippet",
        );
        snippet.title = snippet.textContent || "";
        snippet.id = `export-message-${i}`;
        row.append(
          el("span", labels[message.role], `role role--${message.role}`),
          snippet,
        );
        const item = el("div", "", "message-item");
        item.append(row);
        if ((snippet.textContent || "").length > 72) {
          const expand = button(
            "",
            () => {
              if (expandedMessages.has(message.id))
                expandedMessages.delete(message.id);
              else expandedMessages.add(message.id);
              syncExpansion();
            },
            "snippet-toggle",
          );
          expand.dataset.focusKey = `preview-${i}`;
          expand.setAttribute("aria-controls", snippet.id);
          expand.disabled = busy();
          const syncExpansion = () => {
            const expanded = expandedMessages.has(message.id);
            snippet.classList.toggle("is-expanded", expanded);
            expand.textContent = expanded ? "收起" : "全文";
            expand.setAttribute(
              "aria-label",
              `${expanded ? "收起" : "展开"}第 ${j + 1} 轮${labels[message.role]}全文`,
            );
            expand.setAttribute("aria-expanded", String(expanded));
          };
          syncExpansion();
          item.append(expand);
        }
        body.append(item);
      }
      syncRound();
      card.append(head, body);
      v.messages.append(card);
    }
    v.list.scrollTop = y;
  }
  function renderSummary() {
    const scope = currentScope();
    const count = scope.questions + scope.answers;
    v.q.textContent = String(scope.questions);
    v.a.textContent = String(scope.answers);
    v.sessionName.textContent = scope.title;
    v.sessionName.title = scope.title;
    v.badge.className = `badge badge--${!ms.length ? "muted" : scope.partial ? "partial" : "visible"}`;
    v.badge.replaceChildren(
      icon(
        !ms.length ? "info" : scope.partial ? "warning-circle" : "shield-check",
      ),
      doc.createTextNode(
        !ms.length
          ? "无可导出内容"
          : scope.partial
            ? "部分记录"
            : "当前可见选段",
      ),
    );
    v.summaryNote.textContent = !ms.length
      ? "页面里还没有识别到对话。"
      : scope.partial
        ? bulkAnswers
          ? "全选只包含点击时已加载的回答，之后加载的历史不会自动追加。"
          : apiRoot
            ? "已采用历史记录，历史完整性及分支未独立核实。"
            : "包含当前已加载的全部消息，历史完整性及分支未独立核实。"
        : "仅包含当前勾选且网页已展示的内容。";
    v.filenameLabel.textContent =
      format === "PDF" ? "打印标题预览" : "文件名预览";
    v.filename.textContent = count
      ? scope.filename(new Date()) +
        (format === "PDF" ? "" : `.${format.toLowerCase()}`)
      : "—";
    v.filename.title =
      (v.filename.textContent || "") +
      (format === "PDF" ? "；PDF 保存名以浏览器为准。" : "");
  }
  function statusCard(
    tone: "progress" | "success" | "info" | "error",
    title: string,
  ) {
    const card = el("div", "", `status-card status-card--${tone}`);
    card.setAttribute("role", tone === "error" ? "alert" : "status");
    const head = el("div", "", "status-head");
    head.append(
      tone === "progress"
        ? spinner()
        : icon(
            tone === "success"
              ? "check-circle"
              : tone === "error"
                ? "warning-circle"
                : "printer",
          ),
      el("div", title, "status-title"),
    );
    card.append(head);
    return card;
  }
  function renderFeedback() {
    const key = JSON.stringify(result);
    if (key === feedbackKey) return;
    feedbackKey = key;
    v.feedback.replaceChildren();
    if (result.kind === "idle") return;
    if (result.kind === "cancelled") {
      v.feedback.append(
        notice("info", "已取消导出", "没有生成文件，当前选择已保留。"),
      );
      return;
    }
    if (result.kind === "preparing" || result.kind === "rendering") {
      const card = statusCard(
        "progress",
        result.kind === "rendering" ? "正在生成 PNG 长图" : "正在准备本地文件…",
      );
      if (result.kind === "rendering") {
        const { current, total } = result;
        card
          .querySelector(".status-head")
          ?.append(el("span", `第 ${current} / ${total} 段`, "status-step"));
        const progress = el("div", "", "progress");
        progress.setAttribute("role", "progressbar");
        progress.setAttribute("aria-label", "PNG 长图渲染进度");
        progress.setAttribute("aria-valuemin", "0");
        progress.setAttribute("aria-valuemax", String(total));
        // pngFile reports a segment BEFORE rendering it, not after it has completed.
        const completed = Math.max(0, current - 1);
        progress.setAttribute("aria-valuenow", String(completed));
        progress.setAttribute(
          "aria-valuetext",
          `正在处理第 ${current} 段，共 ${total} 段`,
        );
        const fill = el("span");
        fill.style.width = `${Math.round((completed / total) * 100)}%`;
        progress.append(fill);
        const meta = el("div", "", "progress-meta");
        meta.append(
          el("span", `${Math.round((completed / total) * 100)}% 已完成`),
          el("span", "本地分段渲染"),
        );
        card.append(progress, meta);
      }
      card.append(
        el(
          "p",
          format === "PNG"
            ? "长图在本地分段渲染并拼接，请保持页面打开。"
            : `${formatLabel()} · 正在生成所选记录。`,
          "status-text",
        ),
      );
      if (format === "PNG") {
        const actions = el("div", "", "status-actions");
        const cancel = button("取消导出", cancelExport);
        cancel.dataset.focusKey = "cancel-export";
        actions.append(cancel);
        card.append(actions);
      }
      v.feedback.append(card);
    } else if (result.kind === "failed") {
      const card = statusCard("error", `${formatLabel()} 导出失败`);
      card.append(el("p", result.message, "status-text"));
      const actions = el("div", "", "status-actions");
      if (pageProblem)
        actions.append(
          button("重新读取页面", rescanPage, undefined, "arrow-clockwise"),
        );
      else
        for (const next of ["HTML", "PDF"] as const) {
          if (next === format) continue;
          actions.append(
            button(`改用 ${next}`, () => {
              format = next;
              resetResult();
              render();
              v.run.focus();
            }),
          );
        }
      if (actions.childElementCount) card.append(actions);
      v.feedback.append(card);
    } else {
      const { file } = result;
      const isPrint = result.kind === "print";
      const card = statusCard(
        isPrint ? "info" : "success",
        isPrint ? "已打开打印预览" : "已交给浏览器下载",
      );
      card.append(
        el(
          "div",
          `${formatLabel(file.format)} · ${file.count} 条记录 · ${file.partial ? "部分记录" : "当前可见选段"}`,
          "status-sub",
        ),
      );
      const chip = el("div", "", "file-chip");
      chip.append(
        icon(formats.find((f) => f.value === file.format)!.glyph),
        el("span", file.name),
      );
      card.append(chip);
      if (isPrint) {
        const steps = el("ol", "", "print-steps");
        for (const [i, text] of [
          "在浏览器预览中选择「另存为 PDF」",
          "选择保存位置并确认保存",
        ].entries()) {
          const step = el("li");
          step.append(el("b", String(i + 1)), el("span", text));
          steps.append(step);
        }
        card.append(
          steps,
          el(
            "p",
            "关闭预览不代表已保存；脚本无法检测你是否完成了保存。",
            "status-text",
          ),
        );
      } else
        card.append(
          el(
            "p",
            "请在浏览器下载列表中查看。" +
              (file.partial
                ? "文件名带「-部分」，表示历史完整性及分支未经独立核实。"
                : ""),
            "status-text",
          ),
        );
      v.feedback.append(card);
    }
  }
  function renderActions() {
    const scope = currentScope();
    const done = result.kind === "success" || result.kind === "print";
    const processing = busy();
    v.rail.classList.toggle("is-result", processing || done);
    v.rail.classList.toggle("is-error", result.kind === "failed");
    v.formatFieldset.hidden = processing || done || result.kind === "failed";
    for (const [value, input] of v.modes) {
      input.checked = mode === value;
      input.disabled = processing;
    }
    for (const [value, input] of v.formatInputs) {
      input.checked = format === value;
      input.disabled = processing;
      input.parentElement?.classList.toggle("is-selected", input.checked);
    }
    v.scopeHint.textContent =
      mode === "whole"
        ? "导出当前已加载的全部问题与回答，将保存为部分记录。"
        : mode === "select"
          ? "按轮次或单条勾选；切到「仅选回答」会移除已选问题。"
          : "只勾选回答；全选只包含点击时已加载的回答。";
    const reason = isStreaming
      ? "回答仍在生成，结束后再导出。"
      : pageProblem
        ? "页面内容已变化，请重新读取后再导出。"
        : !ms.length
          ? "没有可导出的消息。"
          : !(scope.questions + scope.answers)
            ? "至少选择 1 个问题或回答。"
            : "";
    v.reason.hidden = !reason || done || processing;
    v.reason.replaceChildren(icon("info"), el("span", reason));
    v.reason.classList.toggle("cta-reason--warn", isStreaming || !!pageProblem);
    const caption = done
      ? "完成"
      : processing
        ? format === "PNG"
          ? "正在生成 PNG 长图…"
          : "正在准备…"
        : result.kind === "failed"
          ? format === "PDF"
            ? "重试打开打印预览"
            : `重试导出 ${format}`
          : format === "PDF"
            ? "打开 PDF 打印预览"
            : `导出为 ${format}`;
    v.run.replaceChildren(doc.createTextNode(caption));
    if (!done)
      v.run.prepend(
        processing
          ? spinner()
          : icon(format === "PDF" ? "printer" : "download-simple"),
      );
    v.run.disabled = !done && (!scope.prepare || isStreaming || !!pageProblem);
    v.run.setAttribute("aria-busy", String(processing));
    // Keep progress announcements and Cancel usable to assistive technology;
    // aria-busy on the entire modal would defer its live regions until completion.
    v.closeButton.title = processing ? "关闭将取消当前导出" : "关闭导出窗口";
    v.secondary.replaceChildren();
    if (done) {
      const again = button(
        result.kind === "print" ? "再次打开打印预览" : "再导出一次",
        () => {
          const wasPrint = result.kind === "print";
          result = { kind: "idle" };
          render();
          if (wasPrint) void doExport();
          else {
            v.run.focus();
            announce("已返回导出设置，当前选择已保留。");
          }
        },
        "btn btn-ghost",
      );
      again.dataset.focusKey = "again";
      v.secondary.append(again);
    }
    v.helper.textContent = processing
      ? "关闭窗口也会取消导出；取消导出保留当前窗口内的选择。"
      : done
        ? "不含附件原件。"
        : !ms.length
          ? "不会生成空文件。"
          : history.kind === "loading"
            ? "现在导出会停止加载历史，只保存当前已加载的内容。"
            : scope.partial
              ? "文件名与打印标题会带「-部分」，不含附件原件。"
              : "只保存当前可见的选段，不含附件原件。";
  }
  function render(list = false) {
    if (closed) return;
    const focused = shadow.activeElement;
    const key =
      focused instanceof HTMLElement ? focused.dataset.focusKey : undefined;
    if (list) renderList();
    renderHistory();
    renderToolbar();
    renderSummary();
    renderFeedback();
    renderActions();
    if (focused && !focused.isConnected) {
      if (key) focusKey(key);
      if (!v.pane.contains(shadow.activeElement))
        v.modes.get(mode)?.focus({ preventScroll: true });
    }
  }
  function stopHistory() {
    historyTask?.abort();
    historyTask = null;
    pending = null;
  }
  function historyFailed(error: unknown) {
    historyTask = null;
    pending = null;
    history = { kind: "failed", message: errorText(error) };
    render();
  }
  function applyHistory(candidate: Candidate, confirmed: boolean) {
    if (busy() || closed) return;
    try {
      const next = candidate.apply(selected, confirmed);
      const lost = selected.size - next.selected.size;
      ms = next.records;
      selected = next.selected;
      apiRoot = next.root;
      uncertain = next.uncertain;
      historyTask = null;
      pending = null;
      bulkAnswers = false;
      history = { kind: "applied", lost };
      resetResult();
      render(true);
      announce(
        `已采用历史记录，共 ${ms.length} 条。${lost ? `有 ${lost} 条选择无法匹配，请重新核对。` : ""}`,
      );
    } catch (error) {
      historyFailed(error);
    }
  }
  async function loadEarlier() {
    if (
      busy() ||
      historyTask ||
      !capture ||
      apiRoot ||
      closed ||
      isStreaming ||
      !ms.length ||
      pageProblem
    )
      return;
    const task = new AbortController();
    historyTask = task;
    history = { kind: "loading", page: 0 };
    render();
    try {
      const candidate = await prepareHistory(
        capture,
        location.origin,
        domSnapshot,
        task.signal,
        checkPage,
        (page) => {
          if (historyTask !== task || closed) return;
          history = { kind: "loading", page };
          render();
        },
      );
      if (historyTask !== task || closed) return;
      if (candidate.status === "uncertain") {
        pending = candidate;
        history = { kind: "pending" };
        render();
      } else applyHistory(candidate, false);
    } catch (error) {
      if (historyTask === task && !closed) historyFailed(error);
    }
  }
  // Explicit reread is also the recovery path for empty/changed pages. It never keeps
  // a pending candidate or an API provenance flag from the previous snapshot.
  function rescanPage() {
    if (busy() || closed || state() !== url) return;
    stopHistory();
    const next = collect();
    let moved: Set<number>;
    try {
      moved = preserveSelection(ms, next, selected);
    } catch (error) {
      pageProblem = errorText(error);
      render();
      return;
    }
    const lost = selected.size - moved.size;
    ms = domSnapshot = next;
    selected = moved;
    apiRoot = null;
    uncertain = false;
    // Rereading moves the old selection only. It must not erase the provenance
    // of an explicit select-all snapshot or select newly arrived answers.
    pageProblem = "";
    isStreaming = streaming();
    history = { kind: "idle" };
    result = { kind: "idle" };
    render(true);
    announce(
      `已重新读取 ${ms.length} 条消息。${lost ? `${lost} 条选择无法可靠匹配，请重新核对。` : ""}`,
    );
    void loadEarlier();
  }
  function refreshPage(explicit = false) {
    if (closed) return;
    const next = streaming();
    if (next === isStreaming) {
      if (explicit)
        announce(next ? "回答仍在生成，请稍候。" : "回答已结束，可以导出。");
      return;
    }
    const wasStreaming = isStreaming;
    isStreaming = next;
    if (next) {
      stopHistory();
      if (history.kind === "loading" || history.kind === "pending")
        history = { kind: "cancelled", forExport: false };
    } else if (wasStreaming && !busy()) {
      // A completed answer changes content, not branch identity. Only automatically
      // rescan when every original reliable ID still matches this page's branch.
      const anchors = domSnapshot.filter((m) => m.stableId);
      try {
        const now = collect();
        if (anchors.length !== domSnapshot.length || !anchors.length)
          throw Error("回答已结束，请重新读取页面后导出。");
        assertApiBranch(now, anchors);
        rescanPage();
        return;
      } catch (error) {
        pageProblem = errorText(error);
      }
    }
    render();
  }
  function cancelExport() {
    const task = exportTask;
    if (!task) return;
    // Detach task identity before aborting: a rejected/late renderer cannot mutate
    // this UI, download, or unlock controls belonging to a subsequent export.
    exportTask = null;
    task.abort(new Error("已取消导出。"));
    result = { kind: "cancelled" };
    render(true);
    v.run.focus();
    announce("已取消导出，当前选择已保留。");
  }
  async function doExport() {
    if (busy() || closed) return;
    isStreaming = streaming();
    const scope = currentScope();
    if (!scope.prepare || isStreaming || pageProblem) {
      render();
      return;
    }
    let task: AbortController | null = null;
    try {
      check();
      const f = format;
      const { out, name } = scope.prepare(new Date());
      if (historyTask || pending) {
        const wasLoading = history.kind === "loading";
        stopHistory();
        history = wasLoading
          ? { kind: "cancelled", forExport: true }
          : { kind: "dismissed" };
      }
      task = new AbortController();
      exportTask = task;
      const ownTask = task;
      const taskCheck = () => {
        throwIfAborted(ownTask.signal);
        check();
      };
      result = { kind: "preparing" };
      render(true);
      const file: ResultFile = {
        name: name + (f === "PDF" ? "" : `.${f.toLowerCase()}`),
        format: f,
        count: out.ms.length,
        partial: scope.partial,
      };
      if (f === "PDF") {
        // Keep this synchronous with the click, otherwise popup blockers reject it.
        print(out, name);
        result = { kind: "print", file };
      } else {
        let blob: Blob;
        if (f === "MD")
          blob = new Blob([markdown(out)], {
            type: "text/markdown;charset=utf-8",
          });
        else if (f === "HTML")
          blob = new Blob([htmlFile(out)], { type: "text/html;charset=utf-8" });
        else
          blob = await pngFile(
            out,
            taskCheck,
            ownTask.signal,
            (current, total) => {
              if (exportTask !== ownTask || closed) return;
              result = { kind: "rendering", current, total };
              render();
              announce(`正在生成 PNG 长图，第 ${current} 段，共 ${total} 段。`);
            },
          );
        if (exportTask !== task || closed) return;
        taskCheck();
        download(blob, file.name);
        result = { kind: "success", file };
      }
      announce(
        f === "PDF"
          ? "已打开打印预览，请在浏览器中另存为 PDF。"
          : "已交给浏览器下载，请在下载列表中查看。",
      );
    } catch (error) {
      if (!closed && (!task || exportTask === task))
        result = { kind: "failed", message: errorText(error) };
    } finally {
      if (!closed && (!task || exportTask === task)) {
        exportTask = null;
        render(true);
        // Keep keyboard focus in a useful place after the triggering control is disabled.
        v.run.focus({ preventScroll: true });
      }
    }
  }
  render(true);
  v.modes.get(mode)?.focus();
  void loadEarlier();
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
