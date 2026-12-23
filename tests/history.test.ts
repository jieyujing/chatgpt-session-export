import { it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { prepareHistory } from "../src/domain/history";
const endpoint = "https://chatgpt.com/backend-api/conversations/demo";
const script = readFileSync("dist/ChatGPT-Session-Export.user.js", "utf8");
let dom: JSDOM;
afterEach(() => {
  dom?.window.close();
  vi.useRealTimers();
});
function page(ids: string[], more = false) {
  const r = new Response(
    JSON.stringify({
      messages: ids.map((id) => ({
        id,
        author: { role: "user" },
        content: { parts: [id] },
      })),
      page_info: {
        has_previous_page: more,
        start_cursor: more ? "next" : null,
      },
    }),
  );
  return Object.defineProperty(r, "url", { value: endpoint });
}
async function open(ids: string[]) {
  dom = new JSDOM(
    "<main>" +
      ids
        .map(
          (id, i) =>
            `<div data-message-author-role="user" ${id ? `data-message-id="${id}"` : ""}>visible ${i}</div>`,
        )
        .join("") +
      "</main>",
    { url: "https://chatgpt.com/c/demo", runScripts: "outside-only" },
  );
  const w = dom.window;
  let finish!: (r: Response) => void;
  const requests: AbortSignal[] = [];
  const downloads: string[] = [],
    blobs: Blob[] = [];
  w.HTMLAnchorElement.prototype.click = function () {
    downloads.push(this.download);
  };
  Object.assign(w.URL, {
    createObjectURL: (blob: Blob) => {
      blobs.push(blob);
      return "blob:test";
    },
    revokeObjectURL: vi.fn(),
  });
  Object.assign(w, {
    Blob,
    TextEncoder,
    Headers,
    Request,
    fetch: async (url: string, init: RequestInit) => {
      if (url === endpoint) return page(["a", "b", "c"], true);
      requests.push(init.signal!);
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    },
  });
  w.eval(script);
  const shadow = w.document.querySelector(
    "[data-local-chat-export]",
  )!.shadowRoot!;
  const button = (name: string) =>
    [...shadow.querySelectorAll("button")].find(
      (x) => x.textContent === name && !x.hidden,
    )!;
  button("导出会话").click();
  const modes = shadow.querySelector("select")!;
  modes.value = "select";
  modes.dispatchEvent(new w.Event("change"));
  await w.fetch(endpoint);
  await vi.waitFor(() => expect(requests.length).toBe(1));
  const rows = () => [
    ...shadow.querySelectorAll<HTMLInputElement>(".row input"),
  ];
  return {
    downloads,
    blobs,
    run: shadow.querySelector<HTMLButtonElement>(".primary")!,
    confirm: shadow.querySelector<HTMLInputElement>(".foot input")!,
    button,
    rows,
    shadow,
    requests,
    finish: () => finish(page(["older", "a"])),
  };
}
it("merges overlap and migrates a selection made during loading despite one missing ID", async () => {
  const t = await open(["a", "", "c"]);
  t.rows()[2].click();
  t.finish();
  await vi.waitFor(() => expect(t.rows()).toHaveLength(4));
  expect(t.rows().map((x) => x.checked)).toEqual([false, false, false, true]);
  expect(t.run.disabled).toBe(true);
  t.run.dispatchEvent(new dom.window.Event("click"));
  expect(t.downloads).toHaveLength(0);
  t.confirm.click();
  t.run.click();
  expect(t.downloads[0]).toMatch(/-部分\.md$/);
  const body = await t.blobs[0].text();
  expect(body).toContain("部分记录");
  expect(body).toContain("1 条");
  expect(body).not.toContain("older");
  expect(body.trim().endsWith("c")).toBe(true);
});
it.each(["loading", "cancelled", "conflict", "awaiting consent"])(
  "exports only the visible selection while history is %s",
  async (phase) => {
    const t = await open(phase === "conflict" ? ["other", "c"] : ["a", ""]);
    t.rows()[0].click();
    if (phase === "cancelled") t.button("取消加载").click();
    if (phase === "conflict" || phase === "awaiting consent") {
      t.finish();
      await vi.waitFor(() =>
        expect(t.shadow.textContent).toContain(
          phase === "conflict" ? "不匹配" : "可靠消息不足",
        ),
      );
    }
    expect(t.run.textContent).toBe("导出选段");
    expect(t.run.disabled).toBe(false);
    t.run.click();
    if (phase === "loading") expect(t.requests[0].aborted).toBe(true);
    expect(t.downloads).toHaveLength(1);
    expect(t.downloads[0]).not.toContain("-部分");
    const body = await t.blobs[0].text();
    expect(body).toContain("visible 0");
    expect(body).not.toMatch(/visible 1|older|部分记录/);
  },
);
it("invalidates whole-conversation consent when the loaded set changes", async () => {
  const t = await open(["a", "c"]);
  const mode = t.shadow.querySelector("select")!;
  mode.value = "whole";
  mode.dispatchEvent(new dom.window.Event("change"));
  t.confirm.click();
  expect(t.run.disabled).toBe(false);
  t.finish();
  await vi.waitFor(() =>
    expect(t.shadow.querySelectorAll(".row")).toHaveLength(4),
  );
  expect(t.confirm.checked).toBe(false);
  expect(t.run.disabled).toBe(true);
  t.confirm.click();
  t.run.click();
  expect(t.downloads[0]).toMatch(/会话记录-.*-部分\.md$/);
  expect(await t.blobs[0].text()).toContain("4 条");
});
it("requires explicit consent before replacing the list with weak evidence", async () => {
  const t = await open(["a", ""]);
  t.finish();
  await vi.waitFor(() => expect(t.button("确认使用未核实的历史")).toBeTruthy());
  expect(t.rows()).toHaveLength(2);
  t.button("确认使用未核实的历史").click();
  expect(t.rows()).toHaveLength(4);
  t.rows()[0].click();
  expect(t.run.disabled).toBe(true);
  expect(t.confirm.checked).toBe(false);
  t.confirm.click();
  expect(t.run.disabled).toBe(false);
  t.rows()[1].click();
  expect(t.run.disabled).toBe(true);
  expect(t.confirm.checked).toBe(false);
});
it("rejects a conflicting branch even with only one anchor, preserving selection", async () => {
  const t = await open(["other", ""]);
  t.rows()[0].click();
  t.finish();
  await vi.waitFor(() => expect(t.shadow.textContent).toContain("不匹配"));
  expect(t.rows()[0].checked).toBe(true);
  expect(t.button("确认使用未核实的历史")).toBeUndefined();
});
it("ignores a late response after cancellation and permits a fresh load", async () => {
  const t = await open(["a", "c"]);
  t.button("取消加载").click();
  expect(t.requests[0].aborted).toBe(true);
  t.finish();
  t.button("重试加载历史").click();
  await vi.waitFor(() => expect(t.requests).toHaveLength(2));
  expect(t.rows()).toHaveLength(2);
  t.finish();
  await vi.waitFor(() => expect(t.rows()).toHaveLength(4));
});
it("refuses to commit after a branch change while awaiting consent", async () => {
  const t = await open(["a"]);
  t.finish();
  await vi.waitFor(() => expect(t.button("确认使用未核实的历史")).toBeTruthy());
  dom.window.document
    .querySelector("[data-message-id]")!
    .setAttribute("data-message-id", "other");
  t.button("确认使用未核实的历史").click();
  expect(t.rows()).toHaveLength(1);
  expect(t.shadow.textContent).toContain("分支已变化");
});
it("closing the dialog immediately aborts the pending page", async () => {
  const t = await open(["a", "c"]);
  t.button("关闭").click();
  expect(t.requests[0].aborted).toBe(true);
  t.finish();
  expect(t.shadow.querySelector(".pane")).toBeNull();
});
it("bounds capture wait to three seconds", async () => {
  vi.useFakeTimers();
  const result = prepareHistory(
    { current: () => null, request: vi.fn() },
    "",
    [],
    new AbortController().signal,
    () => [],
    vi.fn(),
  );
  const check = expect(result).rejects.toThrow("未捕获");
  await vi.advanceTimersByTimeAsync(3000);
  await check;
});
