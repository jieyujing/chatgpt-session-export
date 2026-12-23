// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { markdown, htmlFile } from "../src/exporters/document";
import { collect, conversationTitle } from "../src/adapters/dom";
import { decodePage } from "../src/adapters/api";
import { rawFor, cleanBoxes, cleanComponents } from "../src/parser/components";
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
  it("removes genui card and SVG markup while preserving labels", () => {
    const raw =
      '<card gap={2}> <svg viewBox="0 0 340 290" width="100%"> <rect x="70" y="8" width="200" height="46" rx="8" fill="#64748b" fillOpacity=".12" stroke="#64748b"/> <text x="84" y="36">XiaoyaTV Web 前端</text> <path d="M170 54 V84" stroke="#64748b" strokeWidth="1.5"/> <text x="84" y="72">选择影片 · 点击投屏</text> </svg> </card>';
    const cleaned = cleanComponents(raw);
    for (const tag of ["<card", "<svg", "<rect", "<path", "<text"])
      expect(cleaned).not.toContain(tag);
    expect(cleaned).toContain("XiaoyaTV Web 前端");
    expect(cleaned).toContain("选择影片 · 点击投屏");
  });
  it("renders genui markup as readable HTML instead of escaped tags", () => {
    const html = htmlFile(
      out(
        "<card gap={3}> 24:36 / 01:42:18 <spacer/> 投屏 选择投屏设备 <spacer/> 客厅红米电视 R70A DLNA </card>",
      ),
    );
    const article = new JSDOM(html).window.document.querySelector("article")!;
    expect(article.querySelector(".genui-card")).not.toBeNull();
    expect(article.textContent).not.toContain("<card");
    expect(article.textContent).not.toContain("<spacer");
    expect(article.textContent).not.toContain("genui-component-");
    expect(article.textContent).toContain("24:36 / 01:42:18");
    expect(article.textContent).toContain("客厅红米电视 R70A DLNA");
    expect(html).not.toContain("&lt;card");
  });
  it("renders genui SVG diagrams as inline SVG in HTML", () => {
    const raw =
      '<card gap={2}> <svg viewBox="0 0 340 290" width="100%"> <rect x="70" y="8" width="200" height="46" rx="8" fill="#64748b" fillOpacity=".12" stroke="#64748b"/> <path d="M170 54 V84" stroke="#64748b" strokeWidth="1.5"/> <text x="84" y="36" fontSize="16" textAnchor="middle">用户选择整部剧集投屏</text> </svg> </card>';
    const html = htmlFile(out(raw));
    const doc = new JSDOM(html).window.document;
    const card = doc.querySelector("article .genui-card")!;
    const svg = card.querySelector("svg")!;
    expect(svg).not.toBeNull();
    expect(svg.getAttribute("viewBox")).toBe("0 0 340 290");
    expect(svg.querySelector("rect")!.getAttribute("fill-opacity")).toBe(".12");
    expect(svg.querySelector("path")!.getAttribute("stroke-width")).toBe("1.5");
    expect(svg.querySelector("text")!.textContent).toContain(
      "用户选择整部剧集投屏",
    );
    expect(html).not.toContain("&lt;card");
    expect(html).not.toContain("&lt;svg");
    expect(html).not.toContain("genui-component-");
    expect(card.textContent).not.toContain("<rect");
    expect(card.textContent).not.toContain("<path");
  });
  it("sanitizes active content in genui SVG diagrams", () => {
    const html = htmlFile(
      out(
        '<card><svg onload="alert(1)"><script>alert(2)</script><text>安全图示</text><path d="M0 0" onclick="alert(3)"/></svg></card>',
      ),
    );
    expect(html).not.toContain("<script>alert(2)");
    expect(html).not.toContain("onload=");
    expect(html).not.toContain("onclick=");
    expect(html).toContain("安全图示");
  });
  it("does not render genui diagrams inside code fences", () => {
    const html = htmlFile(
      out("```html\n<card><svg><text>keep</text></svg></card>\n```"),
    );
    const doc = new JSDOM(html).window.document;
    expect(doc.querySelector(".genui-card")).toBeNull();
    expect(doc.querySelector("pre code")!.textContent).toContain("<card>");
  });
  it("scopes diagram styles and keeps repeated SVG ids unique", () => {
    const diagram =
      '<card><style>.node rect { fill: url("#grad"); } @media print { .node { stroke: red; } }</style><svg viewBox="0 0 100 60"><defs><linearGradient id="grad"><stop offset="0" stopColor="#fff"/></linearGradient><marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6"><path d="M0 0 L10 5 L0 10z"/></marker></defs><rect class="node" x="0" y="0" width="20" height="20" fill="url(#grad)"/><use href="#arrow"/><text x="10" y="30">节点</text></svg></card>';
    const doc = new JSDOM(
      htmlFile({
        title: "t",
        meta: "m",
        ms: [msg(diagram), msg(diagram)],
      }),
    ).window.document;
    const components = [...doc.querySelectorAll(".genui-component")];
    expect(components).toHaveLength(2);
    const scopes = components.map(
      (c) => [...c.classList].find((x) => x !== "genui-component")!,
    );
    expect(scopes[0]).not.toBe(scopes[1]);
    components.forEach((component, i) => {
      const scope = scopes[i];
      const style = component.querySelector("style")!.textContent!;
      expect(style).toContain("." + scope + " .node rect");
      expect(style).toContain("." + scope + " .node");
      expect(style).not.toContain("body");
      expect(component.querySelector("linearGradient")!.id).toBe(
        scope + "-id-0",
      );
      expect(component.querySelector("marker")!.id).toBe(scope + "-id-1");
      expect(component.querySelector("rect")!.getAttribute("fill")).toBe(
        "url(#" + scope + "-id-0)",
      );
      expect(component.querySelector("use")!.getAttribute("href")).toBe(
        "#" + scope + "-id-1",
      );
      expect(style).toContain('url("#' + scope + '-id-0")');
    });
    expect(doc.querySelectorAll(".genui-component svg").length).toBe(2);
  });
  it("normalizes JSX style expressions and preserves foreignObject labels", () => {
    const raw =
      '<svg viewBox="0 0 200 100"><rect x="0" y="0" width="20" height="20" style={{ fill: "red", strokeWidth: 2, opacity: 0.5 }}/><foreignObject x="0" y="0" width="200" height="100"><div xmlns="http://www.w3.org/1999/xhtml" style="color:red">说明文字</div></foreignObject></svg>';
    const doc = new JSDOM(htmlFile(out(raw))).window.document;
    const svg = doc.querySelector("article .genui-component svg")!;
    expect(svg).not.toBeNull();
    const rect = svg.querySelector("rect")!;
    expect(rect.getAttribute("style")).toContain("fill:red");
    expect(rect.getAttribute("style")).toContain("stroke-width:2px");
    expect(rect.getAttribute("style")).toContain("opacity:0.5");
    expect(svg.querySelector("foreignObject")!.textContent).toContain(
      "说明文字",
    );
  });
  it("keeps large DOM SVG diagrams and ignores small UI icons", () => {
    document.body.innerHTML =
      '<main><div data-message-author-role="assistant" data-message-id="a"><div class="markdown"><p>流程</p><svg viewBox="0 0 340 290" width="340" height="290"><rect x="0" y="0" width="100" height="40" rx="8" fill="#64748b"/><path d="M50 40 V80" stroke="#64748b"/><text x="10" y="20">选择影片</text></svg><svg viewBox="0 0 20 20"><path d="M0 0h10v10H0z"/></svg></div></div></main>';
    const ms = collect();
    const doc = new JSDOM(htmlFile({ title: "t", meta: "m", ms })).window
      .document;
    expect(doc.querySelectorAll("article .genui-component svg").length).toBe(1);
    expect(
      doc.querySelector("article .genui-component svg text")!.textContent,
    ).toBe("选择影片");
    expect(doc.querySelector("article .genui-component")).not.toBeNull();
    expect(doc.querySelector("article")!.textContent).not.toContain("<svg");
  });
  it("cleans genui markup in Markdown export too", () => {
    const md = markdown(
      out(
        '<card gap={2}><svg><text>架构标签</text><path d="M0 0"/></svg></card>',
      ),
    );
    expect(md).toContain("架构标签");
    expect(md).not.toContain("<card");
    expect(md).not.toContain("<path");
  });
  it("does not alter component tags inside code fences or inline code", () => {
    const fenced = "```html\n<card><svg><text>keep</text></svg></card>\n```";
    expect(cleanComponents(fenced)).toBe(fenced);
    const inline = "Use `<card>` and `<svg>` literally.";
    expect(cleanComponents(inline)).toBe(inline);
    const indented = "    <card><svg><text>keep</text></svg></card>";
    expect(cleanComponents(indented)).toBe(indented);
    const indentedDoc = new JSDOM(htmlFile(out(indented))).window.document;
    expect(indentedDoc.querySelector(".genui-card")).toBeNull();
    expect(indentedDoc.querySelector("pre code")!.textContent).toContain(
      "<card>",
    );
  });
  it("drops SVG style blocks and supports quoted > in attributes", () => {
    const cleaned = cleanComponents(
      '<svg><style>.a{fill:red}</style><text>Hi</text></svg><card title="a > b">Ok</card>',
    );
    expect(cleaned).not.toContain(".a");
    expect(cleaned).not.toContain("<style");
    expect(cleaned).toContain("Hi");
    expect(cleaned).toContain("Ok");
  });
  it("keeps genui markup when decoding API messages for rendering", () => {
    const page = decodePage({
      title: "投屏功能只读分析",
      messages: [
        {
          id: "m1",
          author: { role: "assistant" },
          channel: "final",
          recipient: "all",
          content: {
            parts: [
              '<card gap={2}><svg><text>架构标签</text><path d="M0 0"/></svg></card>',
            ],
          },
        },
      ],
      page_info: { start_cursor: null, has_previous_page: false },
    });
    const content = page.records[0].content;
    expect("text" in content ? content.text : "").toContain("架构标签");
    expect("text" in content ? content.text : "").toContain("<card");
    expect("text" in content ? content.text : "").toContain("<svg");
    expect(page.title).toBe("投屏功能只读分析");
    const doc = new JSDOM(
      htmlFile({
        title: page.title!,
        meta: "部分记录",
        ms: page.records,
      }),
    ).window.document;
    expect(doc.querySelector("article .genui-component svg")).not.toBeNull();
    expect(
      doc.querySelector("article .genui-component svg text")!.textContent,
    ).toBe("架构标签");
  });
  it("reads the conversation title from the page title and ignores generic ChatGPT", () => {
    const previous = document.title;
    document.title = "投屏功能只读分析 - ChatGPT";
    expect(conversationTitle()).toBe("投屏功能只读分析");
    document.title = "ChatGPT";
    expect(conversationTitle()).toBe("");
    document.title = previous;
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
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    expect(code).toContain(`@version      ${version}`);
    expect(code).toContain("Copyright (c) 2023 Phosphor Icons");
    expect(code).toContain("Permission is hereby granted");
    expect(code).toContain("另存为 PDF");
    expect(code).toContain("html2canvas");
  });
});

it("renders DOM KaTeX annotation to MathML in HTML", () => {
  document.body.innerHTML =
    '<main><div data-message-author-role="assistant" data-message-id="a"><span class="katex"><annotation encoding="application/x-tex">x^2</annotation></span></div></main>';
  expect(htmlFile({ title: "t", meta: "m", ms: collect() })).toContain("<math");
});
describe("exported static page", () => {
  it("renders a distinct role avatar for every message", () => {
    const ms: Message[] = [
      { ...msg("Question"), id: "u", role: "user" },
      { ...msg("Answer"), id: "a", role: "assistant" },
    ];
    const doc = new JSDOM(htmlFile({ title: "t", meta: "m", ms })).window
      .document;
    const articles = [...doc.querySelectorAll("article")];
    expect(articles).toHaveLength(2);
    articles.forEach((article, i) => {
      const role = i === 0 ? "user" : "assistant";
      expect(article.getAttribute("class")).toBe(role);
      expect(article.getAttribute("data-role")).toBe(role);
      const avatar = article.querySelector(".avatar");
      expect(avatar).not.toBeNull();
      expect(avatar!.getAttribute("data-role")).toBe(role);
      expect(avatar!.classList.contains("avatar-" + role)).toBe(true);
      expect(avatar!.querySelector("svg")).not.toBeNull();
    });
    expect(articles[0].querySelector(".avatar svg")!.innerHTML).not.toBe(
      articles[1].querySelector(".avatar svg")!.innerHTML,
    );
    expect(doc.querySelectorAll("img")).toHaveLength(0);
  });
  it("adds a copy button to fenced, indented, and DOM code blocks", () => {
    const raw = "before\n\n```js\nconst x = '<tag>';\n```\n\n    indented()\n";
    const doc = new JSDOM(htmlFile(out(raw))).window.document;
    const blocks = [...doc.querySelectorAll(".code-block")];
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      const button = block.querySelector("button.copy-code");
      expect(button).not.toBeNull();
      expect(button!.textContent).toBe("复制代码");
      const code = block.querySelector("pre code");
      expect(code).not.toBeNull();
      expect(code!.textContent).not.toContain("复制代码");
    }
    expect(blocks[0].querySelector("pre code")!.textContent).toBe(
      "const x = '<tag>';\n",
    );
    expect(blocks[0].querySelector("pre code")!.className).toBe("language-js");
    expect(blocks[1].querySelector("pre code")!.textContent).toBe(
      "indented()\n",
    );

    document.body.innerHTML =
      '<main><div data-message-author-role="assistant" data-message-id="a"><pre><code class="language-py">print("hi")\n</code></pre></div></main>';
    const domDoc = new JSDOM(htmlFile({ title: "t", meta: "m", ms: collect() }))
      .window.document;
    const domBlock = domDoc.querySelector(".code-block");
    expect(domBlock).not.toBeNull();
    expect(domBlock!.querySelector("button.copy-code")).not.toBeNull();
    expect(domBlock!.querySelector("pre code")!.textContent).toBe(
      'print("hi")\n',
    );
    expect(domBlock!.querySelector("pre code")!.className).toBe("language-py");
  });
  it("copies only the original code from the standalone page", async () => {
    const source = "const a = '<tag>';\nline2();\n";
    const dom = new JSDOM(htmlFile(out("```js\n" + source + "```")), {
      runScripts: "dangerously",
      url: "https://example.test/",
    });
    const w = dom.window as unknown as Window & {
      document: Document;
    };
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(w.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const button = w.document.querySelector<HTMLButtonElement>(".copy-code")!;
    expect(w.document.documentElement.classList.contains("js")).toBe(true);
    button.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(source);
    expect(button.textContent).toBe("已复制");
    w.close();
  });
  it("falls back to a local copy command without the Clipboard API", async () => {
    const source = "fallback();\n";
    const dom = new JSDOM(htmlFile(out("```\n" + source + "```")), {
      runScripts: "dangerously",
      url: "https://example.test/",
    });
    const w = dom.window as unknown as Window & {
      document: Document;
    };
    Object.defineProperty(w.navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    let copied = "";
    w.document.execCommand = vi.fn(() => true);
    Object.defineProperty(
      Object.getPrototypeOf(w.document.createElement("textarea")),
      "select",
      {
        value: function (this: HTMLTextAreaElement) {
          copied = this.value;
        },
        configurable: true,
      },
    );
    const button = w.document.querySelector<HTMLButtonElement>(".copy-code")!;
    button.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(w.document.execCommand).toHaveBeenCalledWith("copy");
    expect(copied).toBe(source);
    expect(button.textContent).toBe("已复制");
    w.close();
  });
});
