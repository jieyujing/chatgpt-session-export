interface InlineState {
  src: string;
  pos: number;
  push(type: string, tag: string, nesting: number): { content: string };
}
interface MarkdownRenderer {
  use(plugin: unknown, options: unknown): MarkdownRenderer;
  inline: {
    ruler: {
      before(
        anchor: string,
        name: string,
        rule: (state: InlineState, silent: boolean) => boolean,
      ): void;
    };
  };
  renderer: {
    rules: { image?: (tokens: { content?: string }[], i: number) => string };
  };
  render(text: string): string;
}
declare const markdownit: (options: {
  html: boolean;
  linkify: boolean;
}) => MarkdownRenderer;
declare const texmath: (...args: never[]) => unknown;
declare const katex: {
  renderToString(tex: string, options: Record<string, unknown>): string;
};
import { cleanBoxes, cleanBadges } from "../parser/components";
import type { ContentNode, ExportDocument, Message } from "../domain/model";
const tick = String.fromCharCode(96);
const esc = (s: unknown) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      (
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }) as Record<string, string>
      )[c],
  );
let renderer: MarkdownRenderer | undefined;
function renderRaw(s: string) {
  s = cleanBadges(cleanBoxes(s));
  if (!renderer) {
    if (
      typeof markdownit !== "function" ||
      typeof texmath !== "function" ||
      typeof katex === "undefined"
    )
      throw Error("渲染依赖不可用");
    renderer = markdownit({ html: false, linkify: false }).use(texmath, {
      engine: katex,
      delimiters: ["dollars", "brackets"],
      katexOptions: { output: "mathml", throwOnError: false, trust: false },
    });
    renderer.inline.ruler.before(
      "html_inline",
      "chatgpt_component",
      (state, silent) => {
        const src = state.src.slice(state.pos);
        const m = src.match(/^<(Chart|AsyncImageGroup)\b[\s\S]*?\/>/i);
        if (m) {
          if (!silent)
            state.push("text", "", 0).content =
              m[1].toLowerCase() === "chart" ? "[图表未导出]" : "[图片未导出]";
          state.pos += m[0].length;
          return true;
        }
        const t = src.match(/^<\/?(?:text|caption|box|row|icon)\b[^<>]*>/i);
        if (!t) return false;
        state.pos += t[0].length;
        return true;
      },
    );
    renderer.renderer.rules.image = (tokens, i) =>
      "[图片未导出：" + esc(tokens[i].content || "图片") + "]";
  }
  return renderer.render(s);
}
function html(n: ContentNode): string {
  if ("text" in n && n.raw) return renderRaw(n.text);
  if ("text" in n && n.math && typeof katex !== "undefined") {
    const display = n.text.startsWith("\n$$");
    const tex = display
      ? n.text.trim().slice(2, -2).trim()
      : n.text.slice(1, -1);
    return katex.renderToString(tex, {
      displayMode: display,
      output: "mathml",
      throwOnError: false,
      trust: false,
    });
  }
  if ("text" in n) return esc(n.text);
  if (n.k === "br" || n.k === "hr") return "<" + n.k + ">";
  return (
    "<" +
    n.k +
    (n.href ? ' href="' + esc(n.href) + '" rel="noreferrer noopener"' : "") +
    ">" +
    n.c.map(html).join("") +
    "</" +
    n.k +
    ">"
  );
}
function plain(n: ContentNode): string {
  return "text" in n ? n.text : n.k === "br" ? "\n" : n.c.map(plain).join("");
}
const block = new Set(
  "div p pre blockquote ul ol li table h1 h2 h3 h4 h5 h6 hr".split(" "),
);
const longTick = (s: string) =>
  Math.max(0, ...(s.match(/[\u0060]+/g) || []).map((t) => t.length));
function md(n: ContentNode): string {
  if ("text" in n && (n.math || n.raw)) return n.text;
  if ("text" in n) return n.text.replace(/[\\*_~<>\u0060\[\]]/g, "\\$&");
  const v = () => n.c.map(md).join("");
  switch (n.k) {
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return (
        "\n\n" +
        "#".repeat(Math.min(6, Number(n.k[1]) + 1)) +
        " " +
        v().trim() +
        "\n\n"
      );
    case "pre": {
      const s = plain(n),
        f = tick.repeat(Math.max(3, 1 + longTick(s)));
      return (
        "\n\n" +
        f +
        (n.lang || "") +
        "\n" +
        s.replace(/\n$/, "") +
        "\n" +
        f +
        "\n\n"
      );
    }
    case "code": {
      const s = plain(n),
        f = tick.repeat(1 + longTick(s));
      return f + (/^[\u0060 ]|[\u0060 ]$/.test(s) ? " " + s + " " : s) + f;
    }
    case "strong":
      return "**" + v() + "**";
    case "em":
      return "_" + v() + "_";
    case "del":
    case "s":
      return "~~" + v() + "~~";
    case "a":
      return n.href
        ? "[" + (v() || n.href) + "](<" + n.href.replace(/>/g, "%3E") + ">)"
        : v();
    case "br":
      return "  \n";
    case "hr":
      return "\n\n---\n\n";
    case "ul":
    case "ol":
      return (
        "\n\n" +
        n.c
          .filter((a) => "k" in a && a.k === "li")
          .map((x, i) => {
            const p = n.k === "ol" ? i + 1 + ". " : "- ";
            return (
              p +
              md(x)
                .trim()
                .replace(/\n/g, "\n" + " ".repeat(p.length))
            );
          })
          .join("\n") +
        "\n\n"
      );
    case "blockquote":
      return (
        "\n\n" +
        v()
          .trim()
          .split("\n")
          .map((l) => "> " + l)
          .join("\n") +
        "\n\n"
      );
    case "table": {
      const rows: string[][] = [];
      const visit = (x: ContentNode) => {
        if (!("k" in x)) return;
        if (x.k === "tr")
          rows.push(
            x.c
              .filter((y) => "k" in y && (y.k === "td" || y.k === "th"))
              .map((c) =>
                md(c).trim().replace(/\|/g, "\\|").replace(/\n+/g, " "),
              ),
          );
        else if (x.c) x.c.forEach(visit);
      };
      visit(n);
      if (!rows.length) return "";
      const w = Math.max(...rows.map((r) => r.length)),
        line = (r: string[]) =>
          "| " +
          Array.from({ length: w }, (_, i) => r[i] || "").join(" | ") +
          " |";
      return (
        "\n\n" +
        [
          line(rows[0]),
          line(Array(w).fill("---")),
          ...rows.slice(1).map(line),
        ].join("\n") +
        "\n\n"
      );
    }
    default: {
      const s = v();
      return block.has(n.k) ? "\n\n" + s.trim() + "\n\n" : s;
    }
  }
}
const labels = { user: "问题", assistant: "回答" };
const style =
  ":root{color-scheme:light}*{box-sizing:border-box}body{max-width:900px;margin:36px auto;padding:0 24px;font:16px/1.65 system-ui,-apple-system,sans-serif;color:#142231;background:#fff;overflow-wrap:anywhere}h1{font-size:27px}small{color:#486076}article{margin:20px 0;padding:16px;border:1px solid #d6e0e9;border-radius:10px}article h1{font-size:26px}article h2{font-size:23px}article h3{font-size:21px}article h4{font-size:19px}article h5{font-size:18px}article h6{font-size:17px}pre{background:#f1f5f8;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere}code{font-family:ui-monospace,monospace}table{border-collapse:collapse;max-width:100%;width:100%;table-layout:fixed}td,th{border:1px solid #d6e0e9;padding:5px;text-align:left}blockquote{margin:8px 0;padding:0 12px;border-left:3px solid #a8bbce}a{color:#1b58a2}@page{size:A4;margin:16mm 13mm}@media print{body{margin:0;padding:0;max-width:none;font-size:10.5pt}article{border:none;margin:0 0 14pt;padding:0}h1,h2,h3{break-after:avoid-page}tr{break-inside:avoid-page}thead{display:table-header-group}}" +
  "body{max-width:800px;color:#212121;background:#fff}article.user{border:0;background:#f4f4f4;border-radius:24px;max-width:80%;margin:24px 0 24px auto;padding:12px 20px}article.assistant{border:0;margin:24px 0;padding:0}article>h2:first-child{font-size:13px;line-height:1.4;color:#676767;margin:0 0 8px}article.assistant p:not(:is(li,blockquote,table,pre) p):not(:has(math[display=block],.katex-display,section,eqn)){text-indent:2em;line-height:1.75;margin:.8em 0}article :is(h1,h2,h3,h4,h5,h6):not(article>h2:first-child){line-height:1.4;margin:1.2em 0 .5em}thead th{background:#f5f6f7;font-weight:600}@media print{article.user{max-width:80%;margin:12pt 0 12pt auto;padding:8pt 12pt}article.assistant{margin:12pt 0;padding:0}}";
function footer(m: Message) {
  return m.labels.length ? "[图片未导出：" + m.labels.join("、") + "]" : "";
}
function htmlFile(out: ExportDocument) {
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;"><title>' +
    esc(out.title) +
    "</title><style>" +
    style +
    "</style><body><h1>" +
    esc(out.title) +
    "</h1><p><small>" +
    esc(out.meta) +
    "</small></p>" +
    out.ms
      .map(
        (m) =>
          '<article class="' +
          m.role +
          '"><h2>' +
          labels[m.role] +
          "</h2>" +
          html(m.content) +
          (footer(m) ? "<p>" + esc(footer(m)) + "</p>" : "") +
          "</article>",
      )
      .join("") +
    "</body></html>"
  );
}
function markdown(out: ExportDocument) {
  return (
    "# " +
    md({ text: out.title }) +
    "\n\n" +
    out.meta +
    "\n\n" +
    out.ms
      .map(
        (m) =>
          "## " +
          labels[m.role] +
          "\n\n" +
          md(m.content).trim() +
          (footer(m) ? "\n\n" + md({ text: footer(m) }) : ""),
      )
      .join("\n\n") +
    "\n"
  );
}

export { htmlFile, markdown, plain, md, labels, esc };
