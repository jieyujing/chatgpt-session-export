import { collect, streaming, pagemeta, route, state } from "../adapters/dom";
import { htmlFile, markdown, plain, labels } from "../exporters/document";
import { pngFiles, zipFiles, download, print } from "../exporters/files";
import { capture, type Captured } from "../adapters/api";
import { assertVisibleSubset } from "../domain/model";
import { prepareHistory, verifyBranch } from "../domain/history";
import { throwIfAborted } from "../domain/operations";
const doc = document;
let host: HTMLDivElement | undefined,
  root: ShadowRoot | undefined,
  activeModal: HTMLDivElement | null = null,
  ctl: HTMLButtonElement | undefined,
  closeActive: (() => void) | null = null,
  activeUrl: string | undefined;
const E = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  txt = "",
  cls = "",
): HTMLElementTagNameMap[K] => {
  const e = doc.createElement(tag);
  if (txt) e.textContent = txt;
  if (cls) e.className = cls;
  return e;
};
const button = (txt: string, fn: () => void, cls = ""): HTMLButtonElement => {
  const e = E("button", txt, cls);
  e.type = "button";
  e.addEventListener("click", fn);
  return e;
};
const sheet =
  ":host{all:initial;font:14px/1.45 system-ui,sans-serif;color:#142231}*{box-sizing:border-box}button,select{font:inherit;border:1px solid #aebdcc;border-radius:8px;background:#fff;color:#152336;padding:7px 10px;cursor:pointer}button:disabled,select:disabled{opacity:.5;cursor:default}.primary,.launch{background:#17604d;color:#fff;border:0}.launch{position:fixed;right:20px;bottom:115px;z-index:2147483645;box-shadow:0 2px 8px #0004}.back{position:fixed;inset:0;background:#0006;z-index:2147483646;display:grid;place-items:center}.pane{background:#fff;max-height:90vh;width:min(760px,95vw);padding:18px;border-radius:14px;display:grid;grid-template-rows:auto auto auto minmax(0,1fr) auto;gap:12px;box-shadow:0 12px 42px #0003}.line{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.list{overflow:auto;min-height:0;border:1px solid #d6e0e9;border-radius:8px}.round{padding:9px 10px;border-bottom:1px solid #e6edf2}.round:last-child{border-bottom:0}.row{display:flex;gap:8px;padding:4px 0}.snippet{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:95%}.status{color:#385269}.warning{color:#8e4312}h2{font-size:21px;margin:0 auto 0 0}.num{font-weight:bold}.foot{display:grid;gap:5px}.empty{padding:12px}";
function mount() {
  if (!host && doc.body) {
    host = E("div");
    host.dataset.localChatExport = "";
    root = host.attachShadow({ mode: "open" });
    const css = E("style", sheet);
    root.append(css);
    ctl = button("导出会话", open, "launch");
    root.append(ctl);
    doc.body.append(host);
  }
  if (activeModal && activeUrl !== state()) closeActive?.();
  if (ctl) ctl.hidden = !route();
}
function open() {
  if (!route() || activeModal || !root) return;
  const shadow = root;
  const url = state(),
    controller = new AbortController(),
    signal = controller.signal;
  let ms = collect(),
    domSnapshot = ms,
    mode = "whole",
    selected = new Set<number>(),
    accepted = false,
    closed = false,
    busy = false,
    includeAll = false;
  const prior = doc.activeElement;
  activeUrl = url;
  closeActive = close;
  const back = E("div", "", "back"),
    pane = E("section", "", "pane");
  back.append(pane);
  shadow.append(back);
  activeModal = back;
  pane.setAttribute("role", "dialog");
  pane.setAttribute("aria-modal", "true");
  pane.setAttribute("aria-label", "导出 ChatGPT 当前会话");
  const top = E("div", "", "line"),
    head = E("h2", "导出当前会话");
  top.append(head, button("关闭", close));
  const controls = E("div", "", "line"),
    modes = E("select");
  modes.setAttribute("aria-label", "导出范围");
  for (const [v, t] of [
    ["whole", "整段会话"],
    ["select", "选择问答"],
    ["answers", "仅选回答"],
  ]) {
    const e = E("option", t);
    e.value = v;
    modes.append(e);
  }
  let loading: AbortController | null = null,
    pending: Awaited<ReturnType<typeof prepareHistory>> | null = null,
    uncertain = false;
  const load = button("加载历史", () => {
      if (loading) cancelHistory();
      else void loadEarlier();
    }),
    useHistory = button("确认使用未核实的历史", () => {
      if (pending) applyHistory(pending, true);
    }),
    all = button("选择已加载的全部回答", () => {
      selected = new Set(
        ms.flatMap((m, i) => (m.role === "assistant" ? [i] : [])),
      );
      includeAll = true;
      accepted = false;
      render();
    });
  const clear = button("清空选择", () => {
    selected.clear();
    includeAll = false;
    accepted = false;
    render();
  });
  controls.append(modes, load, useHistory, all, clear);
  const msg = E("div", "", "status"),
    list = E("div", "", "list"),
    foot = E("div", "", "foot"),
    selection = E("div", "", "num"),
    confirmation = E("label", "", "line"),
    affirm = E("input"),
    confirmLabel = E("span", "已了解完整性无法核实，保存为部分记录。");
  affirm.type = "checkbox";
  confirmation.append(affirm, confirmLabel);
  const actions = E("div", "", "line"),
    format = E("select");
  format.setAttribute("aria-label", "文件格式");
  for (const f of ["MD", "HTML", "PNG", "PDF"]) {
    const o = E("option", f);
    o.value = f;
    format.append(o);
  }
  const run = button("导出", doExport, "primary"),
    feedback = E("div", "", "status");
  feedback.setAttribute("aria-live", "polite");
  actions.append(format, run);
  foot.append(selection, confirmation, actions, feedback);
  pane.append(top, controls, msg, list, foot);
  const visibleNow = () =>
    mode === "whole"
      ? ms
      : ms.filter(
          (m, i) =>
            selected.has(i) && (mode !== "answers" || m.role === "assistant"),
        );
  let apiRoot: Captured | null = null;
  const checkPage = () => {
    throwIfAborted(signal);
    if (closed || !route() || state() !== url)
      throw Error("已取消，或当前会话已切换。请重新打开导出。");
    if (streaming()) throw Error("回答仍在生成。请等待结束后重试。");
    const now = collect();
    assertVisibleSubset(domSnapshot, now);
    return now;
  };
  const check = () => {
    const now = checkPage();
    if (apiRoot) {
      if (capture?.current() !== apiRoot)
        throw Error("会话数据已刷新，请重新打开导出。");
      if (verifyBranch(ms, now) === "uncertain" && !uncertain)
        throw Error("可见消息不足，请重新打开导出。");
    }
  };
  function close() {
    closed = true;
    cancelHistory();
    controller.abort(new Error("已取消导出。"));
    activeModal = null;
    closeActive = null;
    back.remove();
    if (prior instanceof HTMLElement) prior.focus();
  }
  pane.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    if (e.key === "Tab") {
      const xs = [
        ...pane.querySelectorAll<
          HTMLButtonElement | HTMLSelectElement | HTMLInputElement
        >("button,select,input"),
      ].filter((x) => !x.disabled && x.getClientRects().length);
      if (e.shiftKey && shadow.activeElement === xs[0]) {
        e.preventDefault();
        xs.at(-1)?.focus();
      } else if (!e.shiftKey && shadow.activeElement === xs.at(-1)) {
        e.preventDefault();
        xs[0]?.focus();
      }
    }
  });
  modes.addEventListener("change", () => {
    mode = modes.value;
    accepted = false;
    includeAll = false;
    if (mode === "answers")
      selected = new Set(
        [...selected].filter((i) => ms[i]?.role === "assistant"),
      );
    render();
  });
  affirm.addEventListener("change", () => {
    accepted = affirm.checked;
    update();
  });
  format.addEventListener("change", update);
  function update() {
    const a = visibleNow(),
      uq = a.filter((m) => m.role === "user").length,
      ap = a.length - uq,
      q = mode === "whole" || includeAll;
    selection.textContent =
      "已选 " +
      uq +
      " 个问题、" +
      ap +
      " 个回答 · " +
      (apiRoot
        ? uncertain
          ? "历史分支未核实"
          : "页面锚点已匹配，历史分支未独立核实"
        : "当前可见分支") +
      " · 不含附件原件";
    confirmation.style.display = q || apiRoot ? "flex" : "none";
    affirm.checked = accepted;
    affirm.disabled = busy;
    run.disabled = busy || !a.length || ((q || !!apiRoot) && !accepted);
    format.disabled = busy;
    modes.disabled = busy;
    load.hidden = !!apiRoot;
    load.disabled = busy;
    load.textContent = loading ? "取消加载" : "重试加载历史";
    useHistory.hidden = !pending;
    run.textContent =
      format.value === "PDF"
        ? "打开 PDF 打印预览"
        : q || apiRoot
          ? "导出部分记录"
          : "导出选段";
    all.hidden = mode !== "answers";
    all.disabled = busy;
    clear.hidden = mode === "whole";
    clear.disabled = busy;
  }
  function render() {
    const y = list.scrollTop,
      rounds: number[][] = [];
    list.replaceChildren();
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].role === "user" || !rounds.length) rounds.push([]);
      rounds.at(-1)!.push(i);
    }
    if (!rounds.length)
      list.append(
        E(
          "div",
          "未识别到会话消息。可等待页面加载后重试；不会生成空文件。",
          "empty",
        ),
      );
    const changed = () => {
      includeAll = false;
      accepted = false;
      update();
    };
    function checkbox(
      initial: boolean,
      change: (value: boolean) => void,
      label: string,
    ) {
      const c = E("input");
      c.type = "checkbox";
      c.checked = initial;
      c.disabled = busy;
      c.setAttribute("aria-label", label);
      c.addEventListener("change", () => change(c.checked));
      return c;
    }
    for (const [j, g] of rounds.entries()) {
      const ids = g.filter(
        (i) => mode !== "answers" || ms[i].role === "assistant",
      );
      if (!ids.length) continue;
      const card = E("div", "", "round"),
        title = E("label", "", "line");
      if (mode === "select" && ids.length > 1) {
        const b = checkbox(
          ids.every((i) => selected.has(i)),
          (v) => {
            ids.forEach((i) => (v ? selected.add(i) : selected.delete(i)));
            changed();
            render();
          },
          "选择第 " + (j + 1) + " 轮",
        );
        b.indeterminate = ids.some((i) => selected.has(i)) && !b.checked;
        title.append(b);
      }
      title.append(E("strong", "第 " + (j + 1) + " 轮"));
      card.append(title);
      for (const i of ids) {
        const m = ms[i],
          label = E("label", "", "row"),
          preview =
            plain(m.content).replace(/\s+/g, " ").trim().slice(0, 200) ||
            "[无可预览文本]";
        if (mode !== "whole")
          label.append(
            checkbox(
              selected.has(i),
              (v) => {
                v ? selected.add(i) : selected.delete(i);
                changed();
                if (mode === "select") {
                  const group = title.querySelector("input");
                  if (group) {
                    group.checked = ids.every((k) => selected.has(k));
                    group.indeterminate =
                      ids.some((k) => selected.has(k)) && !group.checked;
                  }
                }
              },
              "第 " + (j + 1) + " 轮" + labels[m.role],
            ),
          );
        label.append(E("span", labels[m.role] + "：" + preview, "snippet"));
        card.append(label);
      }
      list.append(card);
    }
    const meta = pagemeta(ms);
    msg.textContent =
      "当前识别 " +
      ms.length +
      " 条。" +
      (meta.gap ? "可见轮次编号不连续。" : "") +
      "网页无法独立核实历史是否完整；整段和全选回答需确认后另存为部分记录。";
    list.scrollTop = y;
    update();
  }
  function cancelHistory() {
    loading?.abort();
    loading = null;
    pending = null;
    if (!closed) {
      feedback.textContent = "已取消加载，保留网页记录。";
      update();
    }
  }
  function failed(e: unknown) {
    loading = null;
    pending = null;
    feedback.textContent = e instanceof Error ? e.message : String(e);
    feedback.className = "warning";
    update();
  }
  function applyHistory(
    candidate: Awaited<ReturnType<typeof prepareHistory>>,
    confirmed: boolean,
  ) {
    try {
      const next = candidate.apply(selected, confirmed);
      const lost = selected.size - next.selected.size;
      ms = next.records;
      selected = next.selected;
      apiRoot = next.root;
      uncertain = next.uncertain;
      loading = null;
      pending = null;
      accepted = false;
      includeAll = false;
      feedback.className = lost || uncertain ? "warning" : "status";
      feedback.textContent =
        `已加载 ${ms.length} 条记录，历史完整性未核实。` +
        (lost ? `${lost} 条选择无法可靠匹配，请重新选择。` : "");
      render();
    } catch (e) {
      failed(e);
    }
  }
  async function loadEarlier() {
    if (busy || loading || !capture || apiRoot) return;
    const task = new AbortController();
    loading = task;
    feedback.className = "status";
    feedback.textContent = "正在获取历史，可继续选择或导出网页记录。";
    update();
    try {
      const candidate = await prepareHistory(
        capture,
        location.origin,
        domSnapshot,
        task.signal,
        checkPage,
        (n) => {
          if (loading === task) feedback.textContent = `正在加载第 ${n} 页…`;
        },
      );
      if (loading !== task) return;
      if (candidate.status === "uncertain") {
        pending = candidate;
        feedback.className = "warning";
        feedback.textContent =
          "可靠消息不足两条，无法核实分支。确认替换网页记录？无法匹配的选择不会保留。";
        update();
      } else applyHistory(candidate, false);
    } catch (e) {
      if (loading === task) failed(e);
    }
  }
  async function doExport() {
    if (busy) return;
    try {
      check();
      const f = format.value,
        q = mode === "whole" || includeAll,
        a = visibleNow();
      if (!a.length || ((q || !!apiRoot) && !accepted)) return;
      if (loading) cancelHistory();
      const title =
        mode === "answers" || a.every((m) => m.role === "assistant")
          ? "ChatGPT 回答选段"
          : mode === "whole"
            ? "ChatGPT 会话记录"
            : "ChatGPT 问答选段";
      const date = new Date(),
        meta =
          (q || apiRoot ? "部分记录（历史完整性及分支未独立核实）" : "选段") +
          " · " +
          a.length +
          " 条 · " +
          date.toLocaleString("zh-CN", { hour12: false });
      const out = { title, meta, ms: a },
        name =
          title.replaceAll(" ", "-") +
          "-" +
          date.toISOString().slice(0, 10) +
          (q || apiRoot ? "-部分" : "");
      busy = true;
      feedback.className = "status";
      feedback.textContent = "正在准备本地文件…";
      render();
      if (f === "PDF") {
        print(out);
        feedback.textContent =
          "请在打印预览选择「另存为 PDF」。关闭预览不代表已保存。";
      } else {
        let file,
          ext = f.toLowerCase();
        if (f === "MD")
          file = new Blob([markdown(out)], {
            type: "text/markdown;charset=utf-8",
          });
        else if (f === "HTML")
          file = new Blob([htmlFile(out)], { type: "text/html;charset=utf-8" });
        else {
          const imgs = await pngFiles(out, check, signal, (i, n) => {
            feedback.textContent = "正在生成 PNG " + i + "/" + n + " 页…";
          });
          if (imgs.length === 1) file = imgs[0];
          else {
            file = await zipFiles(imgs, check);
            ext = "zip";
          }
        }
        check();
        download(file, name + "." + ext);
        feedback.textContent = "已交给浏览器下载。";
      }
    } catch (e) {
      if (!closed) {
        feedback.textContent = e instanceof Error ? e.message : String(e);
        feedback.className = "warning";
      }
    } finally {
      if (!closed) {
        busy = false;
        render();
      }
    }
  }
  render();
  modes.focus();
  void loadEarlier();
}

export { mount };
