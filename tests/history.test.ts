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
      (x) => x.textContent?.trim() === name && !x.hidden,
    )!;
  button("导出会话").click();
  const mode = (value: "whole" | "select" | "answers") =>
    shadow
      .querySelector<HTMLInputElement>(`input[name="scope"][value="${value}"]`)!
      .click();
  mode("select");
  await w.fetch(endpoint);
  await vi.waitFor(() => expect(requests.length).toBe(1));
  const rows = () => [
    ...shadow.querySelectorAll<HTMLInputElement>(".row input"),
  ];
  return {
    downloads,
    blobs,
    run: shadow.querySelector<HTMLButtonElement>(".primary")!,
    button,
    mode,
    rows,
    shadow,
    requests,
    finish: (response = page(["older", "a"])) => finish(response),
  };
}
it("merges overlap and migrates a selection made during loading despite one missing ID", async () => {
  const t = await open(["a", "", "c"]);
  t.rows()[2].click();
  t.finish();
  await vi.waitFor(() => expect(t.rows()).toHaveLength(4));
  expect(t.rows().map((x) => x.checked)).toEqual([false, false, false, true]);
  expect(t.run.disabled).toBe(false);
  expect(t.run.textContent?.trim()).toBe("导出为 MD");
  expect(t.shadow.querySelector(".badge")?.textContent).toContain("部分记录");
  expect(t.shadow.querySelector(".filename-code")?.textContent).toMatch(
    /-部分\.md$/,
  );
  expect(t.shadow.querySelector(".foot input")).toBeNull();
  expect(t.shadow.textContent).not.toContain("已了解完整性无法核实");
  t.run.click();
  expect(t.downloads[0]).toMatch(/-部分\.md$/);
  const body = await t.blobs[0].text();
  expect(body).toContain("部分记录");
  expect(body).toContain("1 条");
  expect(body).toContain("# older");
  expect(body).not.toContain("## 问题\n\nolder");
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
    expect(t.run.textContent?.trim()).toBe("导出为 MD");
    expect(t.shadow.querySelector(".badge")?.textContent).toContain(
      "当前可见选段",
    );
    expect(t.shadow.querySelector(".filename-code")?.textContent).not.toContain(
      "-部分",
    );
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
it("keeps whole-conversation export partial when the loaded set changes", async () => {
  const t = await open(["a", "c"]);
  t.mode("whole");
  expect(t.run.disabled).toBe(false);
  t.finish();
  await vi.waitFor(() =>
    expect(t.shadow.querySelectorAll(".row")).toHaveLength(4),
  );
  expect(t.run.disabled).toBe(false);
  expect(t.run.textContent?.trim()).toBe("导出为 MD");
  expect(t.shadow.querySelector(".badge")?.textContent).toContain("部分记录");
  t.run.click();
  expect(t.downloads[0]).toMatch(/older-.*-部分\.md$/);
  expect(t.downloads[0]).not.toContain("会话记录");
  expect(await t.blobs[0].text()).toContain("4 条");
});
it("requires explicit consent before replacing the list with weak evidence", async () => {
  const t = await open(["a", ""]);
  t.finish();
  await vi.waitFor(() => expect(t.button("采用未核实的历史")).toBeTruthy());
  expect(t.rows()).toHaveLength(2);
  t.button("采用未核实的历史").click();
  expect(t.rows()).toHaveLength(4);
  t.rows()[0].click();
  expect(t.run.disabled).toBe(false);
  expect(t.run.textContent?.trim()).toBe("导出为 MD");
  expect(t.shadow.querySelector(".badge")?.textContent).toContain("部分记录");
  t.rows()[1].click();
  expect(t.run.disabled).toBe(false);
  expect(t.run.textContent?.trim()).toBe("导出为 MD");
  expect(t.shadow.querySelector(".badge")?.textContent).toContain("部分记录");
});
it("keeps the web records and selection when pending history is dismissed", async () => {
  const t = await open(["a", ""]);
  t.rows()[1].click();
  t.finish();
  await vi.waitFor(() => expect(t.button("保留网页记录")).toBeTruthy());
  const before = t.rows().map((row) => row.closest(".row")!.textContent);
  t.button("保留网页记录").click();
  expect(t.rows().map((row) => row.closest(".row")!.textContent)).toEqual(
    before,
  );
  expect(t.rows().map((row) => row.checked)).toEqual([false, true]);
  expect(t.button("采用未核实的历史")).toBeUndefined();
  expect(t.shadow.querySelector(".history-region")?.textContent).toContain(
    "已保留网页记录",
  );
  expect(t.button("重新加载")).toBeTruthy();
  expect(t.shadow.querySelector(".badge")?.textContent).toContain(
    "当前可见选段",
  );
  t.run.click();
  expect(t.downloads).toHaveLength(1);
  expect(t.downloads[0]).not.toContain("-部分");
  const body = await t.blobs[0].text();
  expect(body).toContain("visible 1");
  expect(body).not.toContain("## 问题\n\nvisible 0");
  expect(body).not.toMatch(/older|部分记录/);
});
it("keeps the lost-selection warning after adopting history and exporting", async () => {
  const t = await open(["a", "", "c"]);
  t.rows()[1].click();
  t.rows()[2].click();
  t.finish();
  await vi.waitFor(() => expect(t.rows()).toHaveLength(4));
  expect(t.rows().map((row) => row.checked)).toEqual([
    false,
    false,
    false,
    true,
  ]);
  const history = () => t.shadow.querySelector(".history-region")?.textContent;
  expect(history()).toMatch(/1 条.*无法可靠匹配/);
  expect(history()).toContain("请重新核对");
  t.rows()[1].click();
  expect(history()).toMatch(/1 条.*无法可靠匹配/);
  t.run.click();
  expect(t.downloads[0]).toMatch(/-部分\.md$/);
  expect(await t.blobs[0].text()).toContain("2 条");
  expect(history()).toMatch(/1 条.*无法可靠匹配/);
  expect(t.shadow.querySelector(".rail-feedback")?.textContent).toContain(
    "已交给浏览器下载",
  );
});
it.each(["download", "print failure"])(
  "does not overwrite a history failure with export feedback: %s",
  async (result) => {
    const t = await open(["a", "c"]);
    t.rows()[0].click();
    t.finish(new Response(null, { status: 403 }));
    await vi.waitFor(() =>
      expect(t.shadow.querySelector(".history-region")?.textContent).toContain(
        "403",
      ),
    );
    expect(t.button("重试加载")).toBeTruthy();
    if (result === "print failure") {
      dom.window.open = vi.fn(() => null);
      t.shadow
        .querySelector<HTMLInputElement>('input[name="format"][value="PDF"]')!
        .click();
      expect(t.run.textContent?.trim()).toBe("打开 PDF 打印预览");
    }
    t.run.click();
    const rail = t.shadow.querySelector(".rail-feedback")!;
    expect(rail.textContent).toContain(
      result === "download" ? "已交给浏览器下载" : "浏览器阻止了打印页",
    );
    expect(rail.textContent).not.toContain("403");
    expect(t.shadow.querySelector(".history-region")?.textContent).toContain(
      "403",
    );
    expect(t.button("重试加载")).toBeTruthy();
    expect(t.rows().map((row) => row.checked)).toEqual([true, false]);
    expect(t.downloads).toHaveLength(result === "download" ? 1 : 0);
  },
);
it("rejects a conflicting branch even with only one anchor, preserving selection", async () => {
  const t = await open(["other", ""]);
  t.rows()[0].click();
  t.finish();
  await vi.waitFor(() => expect(t.shadow.textContent).toContain("不匹配"));
  expect(t.rows()[0].checked).toBe(true);
  expect(t.button("采用未核实的历史")).toBeUndefined();
});
it("ignores a late response after cancellation and permits a fresh load", async () => {
  const t = await open(["a", "c"]);
  t.button("取消加载").click();
  expect(t.requests[0].aborted).toBe(true);
  t.finish();
  // Drain the late response's promise chain, not a simulated network delay.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(t.rows()).toHaveLength(2);
  expect(t.shadow.querySelector(".history-region")?.textContent).toContain(
    "已取消加载",
  );
  t.button("继续加载").click();
  await vi.waitFor(() => expect(t.requests).toHaveLength(2));
  expect(t.rows()).toHaveLength(2);
  t.finish();
  await vi.waitFor(() => expect(t.rows()).toHaveLength(4));
});
it("ignores a late history response after exporting without losing the result or selection", async () => {
  const t = await open(["a", "c"]);
  t.rows()[1].click();
  t.run.click();
  expect(t.requests[0].aborted).toBe(true);
  expect(t.downloads).toHaveLength(1);
  const body = await t.blobs[0].text();
  expect(body).toContain("visible 1");
  expect(body).not.toContain("## 问题\n\nvisible 0");
  expect(body).not.toMatch(/older|部分记录/);
  const history = t.shadow.querySelector(".history-region")!.textContent;
  const feedback = t.shadow.querySelector(".rail-feedback")!.textContent;
  expect(history).toContain("停止加载");
  expect(feedback).toContain("已交给浏览器下载");
  t.finish();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(t.rows()).toHaveLength(2);
  expect(t.rows().map((row) => row.checked)).toEqual([false, true]);
  expect(t.shadow.querySelector(".history-region")!.textContent).toBe(history);
  expect(t.shadow.querySelector(".rail-feedback")!.textContent).toBe(feedback);
  expect(t.shadow.querySelector(".primary")).toBe(t.run);
  expect(t.downloads).toHaveLength(1);
});
it("refuses to commit after a branch change while awaiting consent", async () => {
  const t = await open(["a"]);
  t.finish();
  await vi.waitFor(() => expect(t.button("采用未核实的历史")).toBeTruthy());
  dom.window.document
    .querySelector("[data-message-id]")!
    .setAttribute("data-message-id", "other");
  t.button("采用未核实的历史").click();
  expect(t.rows()).toHaveLength(1);
  expect(t.shadow.textContent).toContain("分支已变化");
});
it("closing the dialog immediately aborts the pending page", async () => {
  const t = await open(["a", "c"]);
  t.shadow
    .querySelector<HTMLButtonElement>('[aria-label="关闭导出窗口"]')!
    .click();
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
