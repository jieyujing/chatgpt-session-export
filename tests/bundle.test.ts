import { it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
it("installs bundle on fixture, opens UI, selects answer, and hands MD to browser", async () => {
  const dom = new JSDOM(
    '<main><div data-message-author-role="user" data-message-id="u"><p>Question</p></div><div data-message-author-role="assistant" data-message-id="a"><div class="markdown"><strong>Answer</strong></div></div></main>',
    { url: "https://chatgpt.com/c/demo", runScripts: "outside-only" },
  );
  const w = dom.window;
  w.document.title = "投屏功能只读分析 - ChatGPT";
  const blobs: Blob[] = [];
  const blobUrl = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return "blob:fixture";
  });
  const click = vi.fn();
  Object.assign(w, {
    fetch: vi.fn(),
    TextEncoder,
    Blob,
    markdownit: require("markdown-it"),
    katex: require("katex"),
    texmath: require("markdown-it-texmath"),
  });
  Object.assign(w.URL, { createObjectURL: blobUrl, revokeObjectURL: vi.fn() });
  w.HTMLAnchorElement.prototype.click = click;
  try {
    w.eval(readFileSync("dist/ChatGPT-Session-Export.user.js", "utf8"));
    const wrapper = w.fetch;
    w.eval(readFileSync("dist/ChatGPT-Session-Export.user.js", "utf8"));
    expect(w.fetch).toBe(wrapper);
    const shadow = w.document.querySelector(
      "[data-local-chat-export]",
    )!.shadowRoot!;
    (shadow.querySelector(".launch") as HTMLElement).click();
    const mode = (value: "whole" | "select" | "answers") =>
      shadow
        .querySelector<HTMLInputElement>(
          `input[name="scope"][value="${value}"]`,
        )!
        .click();
    mode("answers");
    (shadow.querySelector(".round input") as HTMLInputElement).click();
    const button = shadow.querySelector(".primary") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    expect(blobUrl).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toMatch(
      /投屏功能只读分析-.*\.md$/,
    );
    expect(
      (click.mock.contexts[0] as HTMLAnchorElement).download,
    ).not.toContain("会话记录");
    expect(await blobs[0].text()).toContain("# 投屏功能只读分析");
    expect(button.textContent?.trim()).toBe("完成");
    [...shadow.querySelectorAll("button")]
      .find((b) => b.textContent?.trim() === "再导出一次")!
      .click();
    (shadow.querySelector(".row input") as HTMLInputElement).click();
    const all = [...shadow.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "全选已加载回答",
    )!;
    all.click();
    expect(button.disabled).toBe(false);
    expect(button.textContent?.trim()).toBe("导出为 MD");
    expect(shadow.querySelector(".badge")?.textContent).toContain("部分记录");
    expect(shadow.querySelector(".filename-code")?.textContent).toMatch(
      /-部分\.md$/,
    );
    expect(shadow.querySelector(".foot input")).toBeNull();
    expect(shadow.textContent).not.toContain("已了解完整性无法核实");
    mode("select");
    expect(button.disabled).toBe(false);
    expect(button.textContent?.trim()).toBe("导出为 MD");
    expect(shadow.querySelector(".badge")?.textContent).toContain("部分记录");
    expect(
      [...shadow.querySelectorAll<HTMLInputElement>(".row input")].map(
        (e) => e.checked,
      ),
    ).toEqual([false, true]);
    button.click();
    expect(click).toHaveBeenCalledTimes(2);
    expect((click.mock.contexts[1] as HTMLAnchorElement).download).toMatch(
      /投屏功能只读分析-.*-部分\.md$/,
    );
  } finally {
    w.close();
  }
});
