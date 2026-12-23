// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { markdown, htmlFile } from "../src/exporters/document";
import { collect } from "../src/adapters/dom";
import { rawFor, cleanBoxes } from "../src/parser/components";
import type { Message } from "../src/domain/model";
const require = createRequire(import.meta.url);
beforeAll(() => {
  Object.assign(globalThis, {
    markdownit: require("markdown-it"),
    katex: require("katex"),
    texmath: require("markdown-it-texmath"),
  });
});
const msg = (text: string): Message => ({
  id: "a",
  role: "assistant",
  source: "api",
  stableId: true,
  seq: 1,
  content: { raw: true, text },
  labels: [],
});
const out = (text: string) => ({
  title: "测试 <script>",
  meta: "部分记录",
  ms: [msg(text)],
});
describe("document formats", () => {
  it("keeps fenced code and markdown", () => {
    expect(markdown(out("**bold**\n\n```js\nlet a=1;\n```"))).toContain(
      "```js\nlet a=1;\n```",
    );
  });
  it("renders markdown and math to safe HTML", () => {
    const html = htmlFile(
      out("**bold**\n\n$x^2$\n\n<script>alert(1)</script>"),
    );
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<math");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Content-Security-Policy");
  });
  it("does not emit external image or javascript URL", () => {
    const html = htmlFile(
      out("![x](https://example.com/a.png)\n\n[bad](javascript:alert(1))"),
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript:');
  });
  it("converts special CodeBlock and Link without modifying code fences", () => {
    const raw = rawFor({
      content: {
        parts: [
          '<CodeBlock language="js">\nconsole.log(1)\n</CodeBlock>\n<Link url="https://example.com" title="Go"/>',
        ],
      },
    });
    expect(raw).toContain("```js");
    expect(raw).toContain("[Go](<https://example.com/>)");
  });
  it("flattens simple box layout", () => {
    expect(cleanBoxes("<box>\n<text>hello</text>\n</box>")).toContain("hello");
    expect(cleanBoxes("<box>\n<text>hello</text>\n</box>")).not.toContain(
      "<box>",
    );
  });
  it("collects DOM content and filters controls/media", () => {
    document.body.innerHTML =
      '<main><div data-message-author-role="user" data-message-id="u"><p>Hello</p><button>Ignore</button><img alt="photo"></div><div data-message-author-role="assistant" data-message-id="a"><div class="markdown"><strong>World</strong></div></div></main>';
    const ms = collect();
    expect(ms.map((m) => m.id)).toEqual(["u", "a"]);
    expect(ms.every((m) => m.stableId)).toBe(true);
    const md = markdown({ title: "t", meta: "m", ms });
    expect(md).toContain("**World**");
    expect(md).not.toContain("Ignore");
    expect(md).toContain("photo");
  });
  it("bundled userscript keeps metadata and formats", () => {
    const code = readFileSync("dist/ChatGPT-Session-Export.user.js", "utf8");
    expect(code.startsWith("// ==UserScript==")).toBe(true);
    expect(code).toContain("@version      0.3.2");
    expect(code).toContain("另存为 PDF");
    expect(code).toContain("html2canvas");
  });
});

it("renders DOM KaTeX annotation to MathML in HTML", () => {
  document.body.innerHTML =
    '<main><div data-message-author-role="assistant" data-message-id="a"><span class="katex"><annotation encoding="application/x-tex">x^2</annotation></span></div></main>';
  expect(htmlFile({ title: "t", meta: "m", ms: collect() })).toContain("<math");
});
