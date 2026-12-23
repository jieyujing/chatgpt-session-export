// Optional browser QA: npm install --no-save --package-lock=false playwright html2canvas@1.4.1
// Then: npx playwright install chromium && node scripts/verify-ui.mjs
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
// Reuse a separately installed test environment without changing runtime dependencies.
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const repo = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const out = await mkdtemp(join(tmpdir(), "session-export-ui-"));
console.log("Verification evidence:", out);
await mkdir(out, { recursive: true });
const bundle = await readFile(
  repo + "/dist/ChatGPT-Session-Export.user.js",
  "utf8",
);
const data = [
  ["user", "我在整理城市雨水花园的资料，想先弄清它和普通花坛的区别。"],
  [
    "assistant",
    "雨水花园与普通花坛最大的区别，是它要有意识地承接、滞蓄并净化雨水径流。它通常由进水口、蓄水层、种植土、植物和溢流口组成，而普通花坛主要考虑观赏与排水通畅。",
  ],
  ["user", "如果小区里想改造一块低洼绿地，第一步该做什么？"],
  [
    "assistant",
    "先做现状调查：记录积水范围、土壤下渗速度、雨水汇入方向，再估算能承接的雨量。高程没理清之前，不建议直接选植物或做铺装。",
  ],
  ["user", "预算有限的话，哪些部分可以简化？"],
  [
    "assistant",
    "优先保留影响安全与效果的部分：溢流口、进水口和植物缓冲带。铺装和装饰性构筑物可以后做，只要先把径流路径和高程理清楚。",
  ],
  ["user", "维护上有什么容易被忽略的地方？"],
  [
    "assistant",
    "雨季前清理进水口和溢流口，是最容易被忽略却最影响效果的一项。第一年还要观察植物成活率和局部积水情况，及时补植或调整覆盖层。",
  ],
];
const messages = data.map(([role, text], i) => ({
  id: "m" + i,
  author: { role },
  channel: "final",
  recipient: "all",
  content: { parts: [text] },
}));
const old = [
  {
    id: "old-q",
    author: { role: "user" },
    content: { parts: ["雨水花园适合哪些场地？"] },
  },
  {
    id: "old-a",
    author: { role: "assistant" },
    channel: "final",
    recipient: "all",
    content: { parts: ["适合有汇水条件、远离建筑基础且能够安全溢流的绿地。"] },
  },
];
const fixture =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>城市雨水花园怎么设计 - ChatGPT</title><style>body{margin:0;background:#f8f7f3;color:#263c30;font:15px/1.7 system-ui}header{height:56px;padding:0 24px;display:flex;align-items:center;border-bottom:1px solid #e6e2d7}main{max-width:760px;margin:32px auto;padding:0 20px}main>div{margin:20px 0;padding:16px;border-radius:16px}main>[data-message-author-role=user]{background:#e8eee8;margin-left:20%}h1{font-size:24px}#compose{position:fixed;bottom:20px;left:15%;right:15%;border-radius:24px;background:white;border:1px solid #cfcfc3;padding:16px;color:#7a877f}button#host-control{margin-left:auto}</style></head><body><header>ChatGPT · 本地验收夹具<button id="host-control">宿主页操作</button></header><main><h1>城市雨水花园怎么设计</h1>' +
  data
    .map(
      ([role, text], i) =>
        `<div data-message-author-role="${role}" data-message-id="m${i}"><div class="markdown">${text}</div></div>`,
    )
    .join("") +
  '</main><div id="compose">询问任何问题</div></body></html>';
const browser = await chromium.launch();
const errors = [];
async function setup(
  w = 1440,
  h = 900,
  {
    capture = true,
    weak = false,
    empty = false,
    generating = false,
    failHistory = false,
  } = {},
) {
  const page = await browser.newPage({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (e) => errors.push(e.message));
  let release;
  const gate = new Promise((r) => (release = r));
  await page.route("https://chatgpt.com/**", async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/c/demo")
      return route.fulfill({
        contentType: "text/html",
        body: empty
          ? fixture.replace(/<main>[\s\S]*?<\/main>/, "<main></main>")
          : (weak
              ? fixture.replace(/data-message-id="[^"]*"/g, "")
              : fixture
            ).replace(
              "</main>",
              (generating
                ? '<button data-testid="stop-button">停止生成</button>'
                : "") + "</main>",
            ),
      });
    if (u.pathname === "/backend-api/conversations/demo")
      return route.fulfill({
        json: {
          messages,
          page_info: { has_previous_page: true, start_cursor: "older" },
        },
      });
    if (u.pathname.endsWith("/messages")) {
      await gate;
      if (failHistory) return route.fulfill({ status: 403, body: "forbidden" });
      return route
        .fulfill({
          json: {
            messages: [...old, messages[0]],
            page_info: { has_previous_page: false, start_cursor: null },
          },
        })
        .catch(() => {});
    }
    return route.abort();
  });
  await page.goto("https://chatgpt.com/c/demo");
  await page.addScriptTag({
    path: repo + "/node_modules/markdown-it/dist/markdown-it.min.js",
  });
  await page.addScriptTag({
    path: repo + "/node_modules/katex/dist/katex.min.js",
  });
  await page.addScriptTag({
    path: repo + "/node_modules/markdown-it-texmath/texmath.js",
  });
  await page.addScriptTag({
    path:
      process.env.HTML2CANVAS_PATH ||
      repo + "/node_modules/html2canvas/dist/html2canvas.min.js",
  });
  await page.addScriptTag({ content: bundle });
  if (capture)
    await page.evaluate(async () => {
      await fetch("/backend-api/conversations/demo").then((r) => r.json());
      await new Promise((r) => setTimeout(r, 80));
    });
  await page.getByRole("button", { name: "导出会话", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  return { page, release };
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function screenshot(page, name) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: out + "/" + name + ".png" });
}
async function metrics(page) {
  return page.evaluate(() => {
    const root = document.querySelector("[data-local-chat-export]").shadowRoot;
    const dialog = root.querySelector(".dialog"),
      rail = root.querySelector(".rail"),
      run = root.querySelector(".primary");
    const rect = (e) => {
      const r = e.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        bottom: r.bottom,
        right: r.right,
      };
    };
    const d = rect(dialog),
      r = rect(rail),
      cta = rect(run);
    return {
      viewport: [innerWidth, innerHeight],
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      dialog: d,
      rail: { ...r, scroll: rail.scrollHeight, client: rail.clientHeight },
      cta,
      ctaInViewport: cta.bottom <= innerHeight + 1 && cta.y >= 0,
      msgHeight: root.querySelector(".message-scroll").clientHeight,
    };
  });
}

try {
  const { page, release } = await setup();
  await page.getByText("正在补充更早的记录…", { exact: true }).waitFor();
  await screenshot(page, "01-loading-desktop");
  console.log("loading", await metrics(page));
  await page.getByRole("radio", { name: /选择问答/ }).check();
  await page
    .getByRole("checkbox", { name: "第 1 轮问题", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "第 1 轮回答", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "第 2 轮回答", exact: true })
    .check();
  await screenshot(page, "02-select-desktop");
  // Focus remains on Cancel when a pagination response applies (focus fallback remains inside dialog).
  await button(page, "取消加载").focus();
  release();
  await page.getByText("已采用历史记录 · 共 10 条", { exact: true }).waitFor();
  await screenshot(page, "03-applied-desktop");
  assert.equal(await page.locator(".row input:checked").count(), 3);
  await page.getByRole("radio", { name: /HTML.*保留排版样式/ }).check();
  const downloadPromise = page.waitForEvent("download");
  await button(page, "导出为 HTML").click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /-部分\.html$/);
  await download.saveAs(out + "/conversation.html");
  const html = await readFile(out + "/conversation.html", "utf8");
  assert.match(html, /部分记录/);
  assert.match(html, /城市雨水花园怎么设计/);
  await page.getByText("已交给浏览器下载", { exact: true }).waitFor();
  await screenshot(page, "04-success-desktop");
  await button(page, "再导出一次").click();
  await page.getByRole("radio", { name: /PNG 长图/ }).check();
  const pngPromise = page.waitForEvent("download", { timeout: 30000 });
  await button(page, "导出为 PNG").click();
  await page
    .getByText("正在生成 PNG 长图", { exact: true })
    .waitFor()
    .catch(() => {});
  const pngDownload = await pngPromise;
  await pngDownload.saveAs(out + "/conversation.png");
  const pngBytes = await readFile(out + "/conversation.png");
  assert.equal(pngBytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  console.log(
    "real PNG bytes",
    pngBytes.length,
    "name",
    pngDownload.suggestedFilename(),
  );
  await button(page, "完成").click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.close();
  for (const [w, h] of [
    [1440, 900],
    [1024, 768],
    [390, 844],
    [375, 667],
    [844, 390],
  ]) {
    const { page: p, release: r } = await setup(w, h);
    await screenshot(p, `05-loading-${w}x${h}`);
    const m = await metrics(p);
    assert.equal(m.overflow, 0, JSON.stringify(m));
    assert.equal(m.ctaInViewport, true, JSON.stringify(m));
    console.log("viewport gate", JSON.stringify(m));
    await p.getByRole("radio", { name: /仅选回答/ }).check();
    await button(p, "全选已加载回答").click();
    await button(p, "取消加载").click();
    // Check real radio keyboard and focus trap.
    const dlg = p.getByRole("dialog");
    await dlg.getByRole("button", { name: "关闭导出窗口" }).focus();
    await p.keyboard.press("Shift+Tab");
    assert.equal(
      await p.evaluate(() =>
        document
          .querySelector("[data-local-chat-export]")
          .shadowRoot.activeElement?.classList.contains("primary"),
      ),
      true,
    );
    await p.getByRole("radio", { name: /Markdown/ }).check();
    const dp = p.waitForEvent("download");
    await button(p, "导出为 MD").click();
    await dp;
    await screenshot(p, `06-success-${w}x${h}`);
    const after = await metrics(p);
    assert.equal(after.overflow, 0);
    // short-height layouts may scroll the complete dialog body to the primary action.
    await button(p, "完成").scrollIntoViewIfNeeded();
    assert.equal((await metrics(p)).ctaInViewport, true);
    await button(p, "完成").click();
    r();
    await p.close();
  }
  assert.deepEqual(errors, []);
  console.log("ALL PRODUCTION UI BROWSER CHECKS PASSED");

  // Pending branch evidence: preserve the visible records rather than silently adopting history.
  const weak = await setup(1440, 900, { weak: true });
  weak.release();
  await button(weak.page, "采用未核实的历史").waitFor();
  await screenshot(weak.page, "07-pending");
  await button(weak.page, "保留网页记录").click();
  assert.equal(await weak.page.locator(".row").count(), 8);
  await weak.page.getByText("已保留网页记录", { exact: true }).waitFor();
  await weak.page.close();
  // Failed history is independent of successful export feedback.
  const failed = await setup(1440, 900, { failHistory: true });
  failed.release();
  await failed.page.getByText("历史加载失败", { exact: true }).waitFor();
  await screenshot(failed.page, "08-history-failed");
  const dp = failed.page.waitForEvent("download");
  await button(failed.page, "导出为 MD").click();
  await dp;
  assert.match(
    await failed.page.locator(".history-region").textContent(),
    /403/,
  );
  assert.match(
    await failed.page.locator(".rail-feedback").textContent(),
    /已交给浏览器下载/,
  );
  await failed.page.close();
  // Empty state is actionable, and never enables a blank export.
  const empty = await setup(390, 844, { empty: true, capture: false });
  assert.equal(await button(empty.page, "导出为 MD").isDisabled(), true);
  await screenshot(empty.page, "09-empty-mobile");
  await button(empty.page, "重新读取页面").click();
  assert.equal(await button(empty.page, "导出为 MD").isDisabled(), true);
  empty.release();
  await empty.page.close();
  // Actual renderer wrapped after its real canvas was drawn: cancel must remove iframe,
  // discard its late output, and not interfere with the next MD task.
  const png = await setup();
  await button(png.page, "取消加载").click();
  await png.page.evaluate(() => {
    const render = window.html2canvas;
    window.html2canvas = async (...args) => {
      const page = await render(...args);
      window.__lateCanvas = page;
      await new Promise((resolve) => (window.__releaseRender = resolve));
      return page;
    };
  });
  await png.page.getByRole("radio", { name: /PNG 长图/ }).check();
  const downloads = [];
  png.page.on("download", (d) => downloads.push(d));
  await button(png.page, "导出为 PNG").click();
  await png.page.waitForFunction(() => !!window.__lateCanvas);
  await screenshot(png.page, "10-png-inflight");
  await button(png.page, "取消导出").focus();
  await button(png.page, "取消导出").click();
  assert.equal(await png.page.locator("iframe").count(), 0);
  assert.match(
    await png.page.locator(".rail-feedback").textContent(),
    /已取消导出/,
  );
  await png.page.getByRole("radio", { name: /Markdown/ }).check();
  const mdp = png.page.waitForEvent("download");
  await button(png.page, "导出为 MD").click();
  await mdp;
  await png.page.evaluate(() => window.__releaseRender());
  await png.page.waitForFunction(
    () => window.__lateCanvas.width === 0 && window.__lateCanvas.height === 0,
  );
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].suggestedFilename(), /\.md$/);
  await png.page.close();
  png.release();
  // PDF opens the actual print document. Saving the print result is explicitly not claimed.
  const pdf = await setup();
  await button(pdf.page, "取消加载").click();
  await pdf.page.getByRole("radio", { name: /PDF.*打印预览/ }).check();
  const pp = pdf.page.waitForEvent("popup");
  await button(pdf.page, "打开 PDF 打印预览").click();
  const popup = await pp;
  await pdf.page.getByText("已打开打印预览", { exact: true }).waitFor();
  assert.match(await popup.title(), /-部分$/);
  await screenshot(pdf.page, "11-print-preview");
  await popup.close();
  await button(pdf.page, "完成").click();
  await pdf.page.close();
  pdf.release();
  assert.deepEqual(errors, []);
  console.log("ALL ADDITIONAL PRODUCTION STATE CHECKS PASSED");
} finally {
  await browser.close();
}
