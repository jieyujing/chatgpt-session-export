// @vitest-environment jsdom
import { beforeAll, expect, it } from "vitest";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { htmlFile, markdown } from "../src/exporters/document";
import { cleanComponents, rawFor } from "../src/parser/components";
import {
  expandStaticTemplates,
  TemplateSyntaxError,
} from "../src/parser/staticTemplates";

const require = createRequire(import.meta.url);
beforeAll(() =>
  Object.assign(globalThis, {
    markdownit: require("markdown-it"),
    katex: require("katex"),
    texmath: require("markdown-it-texmath"),
  }),
);
const diagram =
  '<svg viewBox="0 0 340 120">\n' +
  '{#each [{x:7,t:"Inbox 文件"},{x:120,t:"对话文本"},{x:233,t:"网页 URL"}] as n}\n' +
  '<rect x={n.x} y="10" width="100" height="37"/>\n' +
  '<text x={n.x+50} y="33" text-anchor="middle">{n.t}</text>\n' +
  "<path d={`M ${n.x+50} 47 V 69`}/>\n" +
  '{/each}\n<text x="170" y="100">LLM 语义消化</text></svg>';
const out = (text: string) => ({
  title: "模板回归",
  meta: "选段",
  ms: [
    {
      id: "a",
      role: "assistant" as const,
      source: "api" as const,
      stableId: true,
      seq: 1,
      labels: [],
      content: { text, raw: true },
    },
  ],
});

it("expands static each-loop SVG into three correctly positioned labeled nodes", () => {
  const doc = new JSDOM(htmlFile(out(diagram))).window.document;
  const svg = doc.querySelector("article .genui-component svg")!;
  expect(
    [...svg.querySelectorAll("rect")].map((node) => node.getAttribute("x")),
  ).toEqual(["7", "120", "233"]);
  expect(
    [...svg.querySelectorAll("text")].map((node) => node.textContent),
  ).toEqual(["Inbox 文件", "对话文本", "网页 URL", "LLM 语义消化"]);
  expect(
    [...svg.querySelectorAll("text")]
      .slice(0, 3)
      .map((node) => node.getAttribute("x")),
  ).toEqual(["57", "170", "283"]);
  expect(
    [...svg.querySelectorAll("path")].map((node) => node.getAttribute("d")),
  ).toEqual(["M 57 47 V 69", "M 170 47 V 69", "M 283 47 V 69"]);
  expect(svg.textContent).not.toMatch(/\{#|\{\/|\{n\.|\$\{/);
});

it("can also recover the serialized loop shape emitted by older exports", () => {
  const legacy = diagram
    .replaceAll("x={n.x}", 'x="n.x"')
    .replaceAll("x={n.x+50}", 'x="n.x+50"')
    .replace("d={`M ${n.x+50} 47 V 69`}", 'd="M ${n.x+50} 47 V 69"');
  const doc = new JSDOM(htmlFile(out(legacy))).window.document;
  expect(
    [...doc.querySelectorAll(".genui-component rect")].map((node) =>
      node.getAttribute("x"),
    ),
  ).toEqual(["7", "120", "233"]);
  expect(doc.querySelector(".genui-component text")!.textContent).toBe(
    "Inbox 文件",
  );
  expect(doc.querySelector(".genui-component path")!.getAttribute("d")).toBe(
    "M 57 47 V 69",
  );
});

it("uses the same expanded labels for Markdown and plain previews", () => {
  for (const text of [markdown(out(diagram)), cleanComponents(diagram)]) {
    expect(text).toContain("Inbox 文件");
    expect(text).toContain("网页 URL");
    expect(text).not.toMatch(/\{#each|\{\/each\}|\{n.t\}/);
  }
});

it("preserves literal template syntax inside fenced, indented and inline code", () => {
  const fenced = "```svelte\n" + diagram + "\n```";
  const doc = new JSDOM(htmlFile(out(fenced))).window.document;
  expect(doc.querySelector("article .genui-component")).toBeNull();
  expect(doc.querySelector("pre code")!.textContent).toContain("{#each");
  const inline = "`<svg>{#each [1] as n}<text>{n}</text>{/each}</svg>`";
  expect(
    new JSDOM(htmlFile(out(inline))).window.document.querySelector("p code")!
      .textContent,
  ).toContain("{#each");
  const indented = diagram
    .split("\n")
    .map((line) => "    " + line)
    .join("\n");
  expect(
    new JSDOM(htmlFile(out(indented))).window.document.querySelector(
      "pre code",
    )!.textContent,
  ).toContain("{#each");
});

it("renders declarative grid/title components without leaking their tag syntax", () => {
  const raw =
    '<grid columns={2} gap={2}><grid-item><title size="xl">8/10</title><caption>架构设计</caption></grid-item><grid-item><title size="xl">4/10</title><caption>工程成熟度</caption></grid-item></grid>';
  const doc = new JSDOM(htmlFile(out(raw))).window.document;
  expect(doc.querySelectorAll(".genui-grid-item")).toHaveLength(2);
  expect(doc.querySelector("article")!.textContent).not.toMatch(
    /<\/?(?:grid|title|caption)/,
  );
  expect(doc.querySelectorAll(".genui-title")).toHaveLength(2);
  const text = markdown(out(raw));
  expect(text).toContain("8/10");
  expect(text).not.toContain("<grid");
});

it("renders static titles, inline card text, and non-interactive buttons without handlers", () => {
  const raw =
    '<card><title size="lg" color="success">LLM Wiki v1.0</title><button variant="outline" pill onClick={() => globalThis.__run = true}>开发并打包</button> [skill.zip](sandbox:/workspace/private/skill.zip) **[模型定义](https://example.com/wiki)**</card>';
  const html = htmlFile(out(raw));
  const doc = new JSDOM(html).window.document;
  expect(doc.querySelector(".genui-title")!.textContent).toBe("LLM Wiki v1.0");
  expect(
    doc
      .querySelector(".genui-title")!
      .classList.contains("genui-title--success"),
  ).toBe(true);
  const button = doc.querySelector(".genui-button")!;
  expect(button.textContent).toBe("开发并打包");
  expect(
    doc.querySelector(
      "button.genui-button,button[onclick],.genui-component [onClick]",
    ),
  ).toBeNull();
  expect(doc.querySelector(".genui-component strong")!.textContent).toBe(
    "模型定义",
  );
  expect(doc.querySelector(".genui-component a")!.getAttribute("href")).toBe(
    "https://example.com/wiki",
  );
  expect(doc.querySelector(".genui-attachment")!.textContent).toBe(
    "skill.zip（附件未导出）",
  );
  expect(doc.body.textContent).not.toMatch(/\*\*|\[\S+\]\(sandbox:|globalThis/);
});

it("supports nested loops and index variables with explicit arithmetic", () => {
  const raw =
    '<svg viewBox="0 0 100 100">{#each [{x:0,items:["a","b"]},{x:10,items:["c"]}] as row, i}{#each row.items as label, j}<text x={row.x + j} y={10 + i * 20}>{i}:{label}</text>{/each}{/each}</svg>';
  const doc = new JSDOM(htmlFile(out(raw))).window.document;
  expect(
    [...doc.querySelectorAll(".genui-component text")].map((node) => [
      node.getAttribute("x"),
      node.textContent,
    ]),
  ).toEqual([
    ["0", "0:a"],
    ["1", "0:b"],
    ["10", "1:c"],
  ]);
});

it("escapes interpolated text and attributes without injecting markup or attributes", () => {
  const raw =
    '<svg viewBox="0 0 100 100">{#each [{x:10,label:"<img src=x onerror=globalThis.__run=1>",v:\'123" onload="globalThis.__run=2\'}] as n}<rect x="10" width={n.v} height="20"/><text x={n.x} y="35">{n.label}</text>{/each}</svg>';
  const html = htmlFile(out(raw));
  const doc = new JSDOM(html).window.document;
  expect(doc.querySelector(".genui-component img")).toBeNull();
  expect(doc.querySelector(".genui-component [onload]")).toBeNull();
  expect(doc.querySelector(".genui-component text")!.textContent).toBe(
    "<img src=x onerror=globalThis.__run=1>",
  );
  expect(
    doc.querySelector(".genui-component rect")!.getAttribute("width"),
  ).toContain("onload=");
  expect(html).not.toContain('<img src="x"');
});

it("rejects executable expressions, prototype access and quote injection", () => {
  for (const bad of [
    "{#each [1] as n}{(() => { globalThis.__run = true })()}{/each}",
    "{#each [{x:1}] as n}{n.constructor.constructor('return globalThis')()}{/each}",
    "{#each [{x:1}] as n}{n.__proto__.x}{/each}",
    "{#each [{__proto__:{x:1}}] as n}{n.x}{/each}",
    '{#each [{v:"a\\"b\'c"}] as n}<rect x="10" width={n.v} height="20">{/each}',
  ]) {
    expect(() => expandStaticTemplates(bad)).toThrow(TemplateSyntaxError);
  }
  expect((globalThis as { __run?: boolean }).__run).toBeUndefined();
});

it("uses a readable safe fallback for unsupported template syntax and preserves code fences", () => {
  const bad =
    '<svg viewBox="0 0 100 100">{#each [1] as n}{run(n)}{/each}</svg>';
  const html = htmlFile(out(bad));
  expect(html).toContain("图示包含无法静态展开的模板，未导出");
  expect(html).not.toContain("{#each");
  expect(html).not.toContain("run(n)");
  const fenced = "```svelte\n" + bad + "\n```";
  expect(
    new JSDOM(htmlFile(out(fenced))).window.document.querySelector("pre code")!
      .textContent,
  ).toContain("{run(n)}");
});

it("bounds nested iteration counts", () => {
  const cells = Array.from({ length: 33 }, () => "1").join(",");
  const bad = `{#each [${cells}] as a}{#each [${cells}] as b}<text> </text>{/each}{/each}`;
  expect(() => expandStaticTemplates(bad)).toThrow(/循环次数过多/);
});

const fromApi = (parts: string[]) => {
  const raw = rawFor({ content: { parts } });
  return htmlFile(out(raw));
};

it("restores a title-and-link header and adjacent badge from an unlabelled layout CodeBlock", () => {
  const raw = [
    "<CodeBlock>",
    '<title size="lg"><Link url="https://github.com/ishicm/llm-wiki-skills" title="ishicm/llm-wiki-skills"/></title>',
    "AI 原生知识库管理 Skill，使用 Markdown 文件和分层索引，让 AI 负责知识的摄入、整理、关联及维护。",
    "</CodeBlock>",
    '<badge color="success">设计值得借鉴</badge>',
  ].join("\n");
  const doc = new JSDOM(fromApi([raw])).window.document;
  expect(doc.querySelector(".code-block")).toBeNull();
  const showcase = doc.querySelector(".genui-showcase")!;
  expect(showcase.querySelector(".genui-title")!.textContent).toBe(
    "ishicm/llm-wiki-skills",
  );
  expect(showcase.querySelector("a")!.getAttribute("href")).toBe(
    "https://github.com/ishicm/llm-wiki-skills",
  );
  expect(showcase.querySelector(".genui-text")!.textContent).toContain(
    "AI 原生知识库管理 Skill",
  );
  expect(showcase.querySelector(".genui-badge--success")!.textContent).toBe(
    "设计值得借鉴",
  );
  expect(doc.body.textContent).not.toMatch(
    /<CodeBlock>|<title\s|<Link\s|<badge\s/,
  );
});

it("turns labelled diagram declarations into rich layout but preserves actual code and fenced examples", () => {
  const layout = [
    "<CodeBlock>",
    "<caption>Python 单元测试</caption>",
    '<title size="2xl" color="success" tabularNums={true}>10/10</title>',
    "<caption>示例知识库结构错误</caption>",
    '<title size="2xl" color="success" tabularNums={true}>0</title>',
    "</CodeBlock>",
  ].join("\n");
  const doc = new JSDOM(fromApi([layout])).window.document;
  expect(doc.querySelector(".code-block")).toBeNull();
  expect(doc.querySelectorAll(".genui-caption").length).toBe(2);
  expect(doc.querySelector(".genui-card")).not.toBeNull();
  expect(doc.querySelector(".genui-title--success")!.textContent).toBe("10/10");

  const code =
    "<CodeBlock>\nquant-research-wiki/\n├── _surface.md\n└── log.md\n</CodeBlock>";
  const real = new JSDOM(fromApi([code])).window.document;
  expect(real.querySelector(".genui-card")).toBeNull();
  expect(real.querySelector("pre code")!.textContent).toContain(
    "├── _surface.md",
  );

  const markupInFence =
    '<CodeBlock language="xml">\n<caption>literal example</caption>\n</CodeBlock>';
  const labelled = new JSDOM(fromApi([markupInFence])).window.document;
  expect(labelled.querySelector(".genui-card")).toBeNull();
  expect(labelled.querySelector("pre code")!.textContent).toContain(
    "<caption>literal example</caption>",
  );
});

it("does not rewrite native fenced declarations and converts pure emphasised layout paragraphs", () => {
  const fenced = "```html\n" + diagram + "\n```";
  expect(
    new JSDOM(fromApi([fenced])).window.document.querySelector("pre code")!
      .textContent,
  ).toContain("{#each");
  const layered =
    "<CodeBlock>\n**原始资料层**：文章、论文、研报、代码文档\n\n**知识整理层**：LLM Wiki 提炼、交叉关联、版本管理\n</CodeBlock>";
  const doc = new JSDOM(fromApi([layered])).window.document;
  expect(doc.querySelector(".code-block")).toBeNull();
  expect(doc.querySelector(".genui-card")!.textContent).toContain("原始资料层");
  expect(doc.querySelector(".genui-card")!.textContent).toContain("知识整理层");
});
