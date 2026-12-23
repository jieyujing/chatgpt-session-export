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
  const blobUrl = vi.fn(() => "blob:fixture");
  const click = vi.fn();
  Object.assign(w, {
    fetch: vi.fn(),
    TextEncoder,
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
    const modes = shadow.querySelector("select")!;
    modes.value = "answers";
    modes.dispatchEvent(new w.Event("change"));
    (shadow.querySelector(".round input") as HTMLInputElement).click();
    const button = shadow.querySelector(".primary") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    expect(blobUrl).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    w.close();
  }
});
