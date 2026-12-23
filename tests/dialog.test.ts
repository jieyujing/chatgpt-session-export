// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExportDocument } from "../src/domain/model";

const files = vi.hoisted(() => ({
  pngFile: vi.fn(),
  download: vi.fn(),
  print: vi.fn(),
}));
vi.mock("../src/exporters/files", () => files);
vi.mock("../src/adapters/api", () => ({ capture: null }));

let shadow: ShadowRoot;
let mount: () => void;
function fixture() {
  document.body.innerHTML =
    '<main><div data-message-author-role="user" data-message-id="u">问题内容</div><div data-message-author-role="assistant" data-message-id="a"><div class="markdown">回答内容</div></div></main><button id="outside">外部按钮</button>';
}
const query = <T extends HTMLElement = HTMLElement>(selector: string) =>
  shadow.querySelector<T>(selector)!;
function click(text: string) {
  const node = [...shadow.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === text && !b.closest("[hidden]"),
  );
  expect(node, `button: ${text}`).toBeTruthy();
  node!.click();
}
function mode(value: string) {
  query<HTMLInputElement>(`input[name="scope"][value="${value}"]`).click();
}
function format(value: string) {
  query<HTMLInputElement>(`input[name="format"][value="${value}"]`).click();
}
function run() {
  return query<HTMLButtonElement>(".primary");
}
function progressRenderer() {
  let resolve!: (blob: Blob) => void;
  let signal!: AbortSignal;
  let check!: () => void;
  let progress!: (i: number, n: number) => void;
  const promise = new Promise<Blob>((done) => {
    resolve = done;
  });
  files.pngFile.mockImplementationOnce(
    (
      _out: ExportDocument,
      verify: () => void,
      s: AbortSignal,
      p: typeof progress,
    ) => {
      signal = s;
      check = verify;
      progress = p;
      p(1, 3);
      return promise;
    },
  );
  return {
    resolve,
    get signal() {
      return signal;
    },
    get check() {
      return check;
    },
    step(i: number) {
      progress(i, 3);
    },
  };
}
beforeEach(async () => {
  vi.resetModules();
  files.pngFile.mockReset();
  files.download.mockReset();
  files.print.mockReset();
  history.replaceState(null, "", "/c/demo");
  document.title = "真实会话 / 测试 - ChatGPT";
  fixture();
  ({ mount } = await import("../src/ui/dialog"));
  mount();
  shadow = document.querySelector("[data-local-chat-export]")!.shadowRoot!;
  click("导出会话");
});
afterEach(() => {
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]')?.click();
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

it("renders scoped radios, live summary and the same sanitized preview as the download", () => {
  expect(query(".pane").getAttribute("aria-labelledby")).toBe("export-title");
  expect(shadow.querySelectorAll('input[name="scope"]')).toHaveLength(3);
  expect(shadow.querySelectorAll('input[name="format"]')).toHaveLength(4);
  expect(query(".counts").textContent).toBe("1个问题1个回答");
  const preview = query(".filename-code").textContent;
  expect(preview).toMatch(/^真实会话-测试-.*-部分\.md$/);
  run().click();
  expect(files.download).toHaveBeenCalledOnce();
  expect(files.download.mock.calls[0][1]).toBe(preview);
  expect(query(".rail-feedback").textContent).toContain("已交给浏览器下载");
  expect(query(".rail-feedback").textContent).toContain(preview);
  expect(run().textContent).toBe("完成");
  click("再导出一次");
  expect(run().textContent).toBe("导出为 MD");
  expect(query(".rail-feedback").textContent).toBe("");
});

it("updates row selection, tri-state round checkboxes and disabled reasons without losing focus", () => {
  mode("select");
  expect(run().disabled).toBe(true);
  expect(query(".cta-reason").textContent).toContain("至少选择 1 个问题或回答");
  const rows = [...shadow.querySelectorAll<HTMLInputElement>(".row input")];
  rows[0].focus();
  rows[0].click();
  expect(shadow.activeElement).toBe(rows[0]);
  expect(query<HTMLInputElement>(".round-head input").indeterminate).toBe(true);
  expect(query(".counts").textContent).toBe("1个问题0个回答");
  query<HTMLInputElement>(".round-head input").click();
  expect(query<HTMLInputElement>(".round-head input").indeterminate).toBe(
    false,
  );
  expect(query<HTMLInputElement>(".round-head input").checked).toBe(true);
  expect(query(".counts").textContent).toBe("1个问题1个回答");
  click("清空选择");
  expect(run().disabled).toBe(true);
  expect(query(".counts").textContent).toBe("0个问题0个回答");
});

it("keeps select-all reversible and clears the bulk marker on a manual adjustment", () => {
  mode("answers");
  click("全选已加载回答");
  expect(query(".badge").textContent).toContain("部分记录");
  expect(query(".summary-note").textContent).toContain("点击时已加载");
  click("清空选择");
  expect(query(".counts").textContent).toBe("0个问题0个回答");
  click("全选已加载回答");
  query<HTMLInputElement>(".row input").click();
  query<HTMLInputElement>(".row input").click();
  expect(query(".badge").textContent).toContain("当前可见选段");
  expect(query(".filename-code").textContent).not.toContain("-部分");
  mode("select");
  expect(query(".counts").textContent).toBe("0个问题1个回答");
});

it("lets touch and keyboard users expand a long preview without changing selection", () => {
  document.querySelector(".markdown")!.textContent =
    "很长的回答需要逐条核对内容。".repeat(20);
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]').click();
  click("导出会话");
  mode("answers");
  const expand = query<HTMLButtonElement>(".snippet-toggle");
  expect(expand.getAttribute("aria-expanded")).toBe("false");
  expand.click();
  expect(expand.getAttribute("aria-expanded")).toBe("true");
  expect(query(".snippet").classList.contains("is-expanded")).toBe(true);
  expect(query<HTMLInputElement>(".row input").checked).toBe(false);
  expect(query(".counts").textContent).toBe("0个问题0个回答");
  expand.click();
  expect(expand.getAttribute("aria-expanded")).toBe("false");
});

it("cancels PNG, ignores late progress/completion, and allows a fresh export with an independent signal", async () => {
  const old = progressRenderer();
  format("PNG");
  run().click();
  expect(run().disabled).toBe(true);
  expect(query('input[name="scope"]').hasAttribute("disabled")).toBe(true);
  expect(query('[role="progressbar"]').getAttribute("aria-valuenow")).toBe("0");
  query<HTMLButtonElement>('[data-focus-key="cancel-export"]').focus();
  old.step(2);
  expect(shadow.activeElement).toBe(query('[data-focus-key="cancel-export"]'));
  expect(query('[role="progressbar"]').getAttribute("aria-valuenow")).toBe("1");
  expect(query(".status-step").textContent).toBe("第 2 / 3 段");
  click("取消导出");
  expect(old.signal.aborted).toBe(true);
  expect(run().disabled).toBe(false);
  expect(query(".rail-feedback").textContent).toContain("已取消导出");
  const next = progressRenderer();
  run().click();
  old.step(3);
  old.resolve(new Blob(["stale"]));
  await Promise.resolve();
  expect(files.download).not.toHaveBeenCalled();
  expect(run().disabled).toBe(true);
  expect(query(".status-step").textContent).toBe("第 1 / 3 段");
  expect(next.signal.aborted).toBe(false);
  next.resolve(new Blob(["new"]));
  await vi.waitFor(() => expect(files.download).toHaveBeenCalledOnce());
  expect(query(".rail-feedback").textContent).toContain("已交给浏览器下载");
});

it("shows export errors with a recovery format and retains selected records", async () => {
  mode("answers");
  query<HTMLInputElement>(".row input").click();
  files.pngFile.mockRejectedValueOnce(
    new Error("会话内容过长，请改用 HTML 或 PDF。"),
  );
  format("PNG");
  run().click();
  await vi.waitFor(() =>
    expect(query(".rail-feedback").textContent).toContain("内容过长"),
  );
  expect(run().textContent).toBe("重试导出 PNG");
  expect(query(".rail-feedback [role='alert']")).toBeTruthy();
  click("改用 HTML");
  expect(run().textContent).toBe("导出为 HTML");
  expect(query<HTMLInputElement>(".row input").checked).toBe(true);
  expect(files.download).not.toHaveBeenCalled();
  run().click();
  expect(files.download).toHaveBeenCalledOnce();
  expect(files.download.mock.calls[0][1]).toMatch(/\.html$/);
});

it("distinguishes PDF print-preview handoff from a saved file and retries the real print operation", () => {
  format("PDF");
  expect(query(".filename-label").textContent).toBe("打印标题预览");
  expect(query(".filename-code").textContent).not.toMatch(/\.pdf$/);
  run().click();
  expect(files.print).toHaveBeenCalledOnce();
  expect(files.download).not.toHaveBeenCalled();
  expect(query(".rail-feedback").textContent).toContain("关闭预览不代表已保存");
  click("再次打开打印预览");
  expect(files.print).toHaveBeenCalledTimes(2);
  click("完成");
  expect(shadow.querySelector(".pane")).toBeNull();
});

it("blocks during streaming and rereads the final answer automatically, retaining reliable selections", async () => {
  mode("answers");
  query<HTMLInputElement>(".row input").click();
  const stop = document.createElement("button");
  stop.dataset.testid = "stop-button";
  document.querySelector("main")!.append(stop);
  mount();
  expect(run().disabled).toBe(true);
  expect(query(".history-region").textContent).toContain("回答仍在生成中");
  document.querySelector(".markdown")!.textContent = "最终生成的回答";
  stop.remove();
  mount();
  expect(run().disabled).toBe(false);
  expect(query<HTMLInputElement>(".row input").checked).toBe(true);
  expect(query(".snippet").textContent).toBe("最终生成的回答");
  run().click();
  const blob: Blob = files.download.mock.calls[0][0];
  // jsdom's Blob does not expose text(); inspect through FileReader instead.
  const body = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
  expect(body).toContain("最终生成的回答");
});

it("keeps select-all provenance without adding new answers when generation finishes", () => {
  mode("answers");
  click("全选已加载回答");
  const stop = document.createElement("button");
  stop.dataset.testid = "stop-button";
  document.querySelector("main")!.append(stop);
  mount();
  document.querySelector(".markdown")!.textContent = "最终回答";
  document
    .querySelector("main")!
    .insertAdjacentHTML(
      "beforeend",
      '<div data-message-author-role="user" data-message-id="u2">新问题</div><div data-message-author-role="assistant" data-message-id="a2">新回答</div>',
    );
  stop.remove();
  mount();
  expect(
    [...shadow.querySelectorAll<HTMLInputElement>(".row input")].map(
      (input) => input.checked,
    ),
  ).toEqual([true, false]);
  expect(query(".badge").textContent).toBe("部分记录");
  expect(query(".filename-code").textContent).toMatch(/-部分\.md$/);
  expect(query(".counts").textContent).toBe("0个问题1个回答");
});

it("rechecks before exporting and prevents a changed branch from being silently exported", () => {
  document
    .querySelector('[data-message-id="a"]')!
    .setAttribute("data-message-id", "different");
  run().click();
  expect(files.download).not.toHaveBeenCalled();
  expect(query(".history-region").textContent).toContain("页面内容已变化");
  expect(run().disabled).toBe(true);
  click("重新读取页面");
  expect(run().disabled).toBe(false);
});

it("has an actionable empty state and never creates an empty export", () => {
  document.querySelector("main")!.replaceChildren();
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]').click();
  click("导出会话");
  expect(run().disabled).toBe(true);
  expect(query(".empty-state").textContent).toContain("还没有可导出的消息");
  expect(query(".filename-code").textContent).toBe("—");
  document.querySelector("main")!.innerHTML =
    '<div data-message-author-role="user" data-message-id="new">新消息</div>';
  click("重新读取页面");
  expect(query(".counts").textContent).toBe("1个问题0个回答");
  expect(run().disabled).toBe(false);
});

it("does not parse conversation titles or messages as UI markup", () => {
  document.title = "<img src=x onerror=alert(1)> - ChatGPT";
  document.querySelector(".markdown")!.textContent =
    "<script>alert(1)</script><img src=x onerror=alert(1)>";
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]').click();
  click("导出会话");
  expect(query(".session-name").textContent).toContain("<img");
  expect(shadow.querySelector("img,script")).toBeNull();
  expect(query(".message-list").textContent).toContain("<script>");
});

it("cancels work on close, restores host inert/scroll state and returns focus to the entry", async () => {
  expect(document.querySelector<HTMLElement>("main")!.inert).toBe(true);
  expect(document.body.style.overflow).toBe("hidden");
  const pending = progressRenderer();
  format("PNG");
  run().click();
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]').click();
  expect(pending.signal.aborted).toBe(true);
  expect(document.querySelector<HTMLElement>("main")!.inert).not.toBe(true);
  expect(document.body.style.overflow).toBe("");
  expect(shadow.activeElement).toBe(query(".launch"));
  pending.resolve(new Blob(["late"]));
  await Promise.resolve();
  expect(files.download).not.toHaveBeenCalled();
});

it("closes on route change and Escape without resetting the host's pre-existing inert state", () => {
  // Close the first instance, then reopen with a pre-existing inert host child.
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]').click();
  document.querySelector<HTMLElement>("main")!.inert = true;
  click("导出会话");
  query(".pane").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  expect(document.querySelector<HTMLElement>("main")!.inert).toBe(true);
  click("导出会话");
  history.replaceState(null, "", "/c/other");
  mount();
  expect(shadow.querySelector(".pane")).toBeNull();
});

it("hides the conversation timeline while the export dialog is open and restores it on close", () => {
  const timeline = query<HTMLDivElement>(".timeline-bar");
  expect(shadow.querySelectorAll(".timeline-dot")).toHaveLength(1);
  expect(timeline.hidden).toBe(true);
  query<HTMLButtonElement>('[aria-label="关闭导出窗口"]').click();
  expect(timeline.hidden).toBe(false);
  click("导出会话");
  expect(timeline.hidden).toBe(true);
});
