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
    rules: {
      image?: (tokens: { content?: string }[], i: number) => string;
      fence?: (
        tokens: { content?: string; info?: string }[],
        i: number,
      ) => string;
      code_block?: (tokens: { content?: string }[], i: number) => string;
    };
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
import {
  cleanBoxes,
  cleanComponents,
  cleanBadges,
  protectComponents,
} from "../parser/components";
import type {
  ContentNode,
  ExportDocument,
  Message,
  Role,
} from "../domain/model";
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
function codeBlockHtml(lang: string, codeHtml: string): string {
  const language = (lang || "").trim().split(/\s+/)[0] || "";
  return (
    '<div class="code-block"><div class="code-toolbar"><span class="code-language">' +
    esc(language || "代码") +
    '</span><button type="button" class="copy-code" aria-label="复制代码">复制代码</button></div><pre><code' +
    (language ? ' class="language-' + esc(language) + '"' : "") +
    ">" +
    codeHtml +
    "</code></pre></div>"
  );
}
let renderer: MarkdownRenderer | undefined;
let componentHtml: Map<string, string> | undefined;
function renderRaw(s: string) {
  const protectedComponents = protectComponents(s);
  s = cleanBadges(cleanComponents(cleanBoxes(protectedComponents.text)));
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
        const component = src.match(/^<genui-component-(\d+)>/);
        if (component) {
          if (!silent)
            state.push("html_inline", "", 0).content =
              componentHtml?.get(component[0]) || "";
          state.pos += component[0].length;
          return true;
        }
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
    renderer.renderer.rules.fence = (tokens, i) =>
      codeBlockHtml(tokens[i].info || "", esc(tokens[i].content || "")) + "\n";
    renderer.renderer.rules.code_block = (tokens, i) =>
      codeBlockHtml("", esc(tokens[i].content || "")) + "\n";
  }
  componentHtml = protectedComponents.html;
  try {
    return renderer.render(s);
  } finally {
    componentHtml = undefined;
  }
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
  if (n.k === "pre") return codeBlockHtml(n.lang || "", esc(plain(n)));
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
  return "text" in n
    ? n.raw
      ? cleanBadges(cleanComponents(cleanBoxes(n.text)))
      : n.text
    : n.k === "br"
      ? "\n"
      : n.c.map(plain).join("");
}
const block = new Set(
  "div p pre blockquote ul ol li table h1 h2 h3 h4 h5 h6 hr".split(" "),
);
const longTick = (s: string) =>
  Math.max(0, ...(s.match(/[\u0060]+/g) || []).map((t) => t.length));
function md(n: ContentNode): string {
  if ("text" in n && n.math) return n.text;
  if ("text" in n && n.raw)
    return cleanBadges(cleanComponents(cleanBoxes(n.text)));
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
const avatarMarks: Record<Role, string> = {
  user: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="3.5" fill="currentColor"/><path fill="currentColor" d="M4.5 20.5c0-3.7 3.4-6.2 7.5-6.2s7.5 2.5 7.5 6.2v.5h-15z"/></svg>',
  assistant:
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2.2l2.3 6.1 6.3 1.7-6.3 1.8L12 18l-2.3-6.2L3.4 10l6.3-1.7L12 2.2z"/><circle cx="18.2" cy="18" r="1.8" fill="currentColor"/></svg>',
};
const avatarNames: Record<Role, string> = {
  user: "用户头像",
  assistant: "助手头像",
};
function avatar(role: Role): string {
  const key: Role = role === "user" ? "user" : "assistant";
  return (
    '<span class="avatar avatar-' +
    key +
    '" data-role="' +
    key +
    '" role="img" aria-label="' +
    avatarNames[key] +
    '">' +
    avatarMarks[key] +
    "</span>"
  );
}
const style =
  ":root{color-scheme:light}*{box-sizing:border-box}body{max-width:900px;margin:36px auto;padding:0 24px;font:16px/1.65 system-ui,-apple-system,sans-serif;color:#142231;background:#fff;overflow-wrap:anywhere}h1{font-size:27px}small{color:#486076}article{margin:20px 0;padding:16px;border:1px solid #d6e0e9;border-radius:10px}article h1{font-size:26px}article h2{font-size:23px}article h3{font-size:21px}article h4{font-size:19px}article h5{font-size:18px}article h6{font-size:17px}pre{background:#f1f5f8;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere}code{font-family:ui-monospace,monospace}table{border-collapse:collapse;max-width:100%;width:100%;table-layout:fixed}td,th{border:1px solid #d6e0e9;padding:5px;text-align:left}blockquote{margin:8px 0;padding:0 12px;border-left:3px solid #a8bbce}a{color:#1b58a2}@page{size:A4;margin:16mm 13mm}@media print{body{margin:0;padding:0;max-width:none;font-size:10.5pt}article{border:none;margin:0 0 14pt;padding:0}h1,h2,h3{break-after:avoid-page}tr{break-inside:avoid-page}thead{display:table-header-group}}" +
  'body{max-width:800px;color:#212121;background:#fff}article.user{border:0;background:#f4f4f4;border-radius:24px;max-width:80%;margin:24px 0 24px auto;padding:12px 20px}article.assistant{border:0;margin:24px 0;padding:0}article>h2:first-child{display:flex;align-items:center;gap:6px;font-size:13px;line-height:1.4;color:#676767;margin:0 0 8px}.avatar{display:inline-flex;align-items:center;justify-content:center;flex:0 0 20px;width:20px;height:20px;border-radius:50%;color:#fff;overflow:hidden}.avatar svg{display:block;width:20px;height:20px}.avatar-user{background:#1b58a2}.avatar-assistant{background:#142231}.genui-component{display:block;max-width:100%}.genui-card{display:block;margin:14px 0;padding:16px;border:1px solid #e5e7eb;border-radius:16px;background:#fff;box-shadow:0 1px 2px #0000000a}.genui-card>svg,.genui-component>svg{display:block;max-width:100%;height:auto}.genui-card>svg{width:100%}.genui-component>svg[width="100%"]{width:100%}.genui-row,.genui-box{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.genui-col,.genui-column,.genui-stack,.genui-list{display:flex;flex-direction:column;gap:8px}.genui-list-item{display:block}.genui-badge{display:inline-block;padding:1px 7px;border-radius:999px;background:#eef4fa;color:#385269;font-size:12px;line-height:1.5}.genui-spacer{display:inline-block;width:.75em}.genui-card .genui-spacer{width:1em}.genui-icon{display:inline-block;line-height:1;color:#486076}.code-block{margin:12px 0;border:1px solid #d6e0e9;border-radius:8px;background:#f1f5f8;overflow:hidden}.code-toolbar{display:none}.js .code-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid #d6e0e9;background:#e7eef4;color:#486076;font-size:12px;line-height:1.4}.code-language{font-family:ui-monospace,monospace}.copy-code{appearance:none;border:1px solid #b9c9d6;border-radius:6px;background:#fff;color:#1b58a2;font:inherit;line-height:1.4;padding:2px 10px;cursor:pointer}.copy-code:hover{background:#eef4fa}.copy-code:focus-visible{outline:2px solid #1b58a2;outline-offset:1px}.copy-code.copied{color:#17604d;border-color:#8bb9a7}.code-block pre{margin:0;padding:12px;border-radius:0;background:transparent}article.assistant p:not(:is(li,blockquote,table,pre) p):not(:has(math[display=block],.katex-display,section,eqn)){text-indent:2em;line-height:1.75;margin:.8em 0}article :is(h1,h2,h3,h4,h5,h6):not(article>h2:first-child){line-height:1.4;margin:1.2em 0 .5em}thead th{background:#f5f6f7;font-weight:600}@media print{.code-toolbar{display:none!important}.code-block{break-inside:avoid-page}.genui-card,.genui-component{break-inside:avoid-page}article.user{max-width:80%;margin:12pt 0 12pt auto;padding:8pt 12pt}article.assistant{margin:12pt 0;padding:0}}';
const componentStyles =
  ".genui-title{display:block;font-weight:650;line-height:1.45;margin:2px 0 4px;color:#142231;overflow-wrap:anywhere}" +
  ".genui-title--sm{font-size:13px}.genui-title--md{font-size:15px}.genui-title--lg{font-size:18px}.genui-title--xl{font-size:22px}.genui-title--2xl{font-size:26px}" +
  ".genui-title--success{color:#17604d}.genui-title--warning{color:#8a4b08}.genui-title--danger{color:#9b2c22}.genui-title--info{color:#1e4e79}" +
  ".genui-tabular{font-variant-numeric:tabular-nums}" +
  ".genui-grid{display:grid;grid-template-columns:repeat(var(--genui-columns,2),minmax(0,1fr));gap:calc(var(--genui-gap,2) * 8px);margin:12px 0;align-items:stretch}" +
  ".genui-grid-item{display:block;min-width:0;padding:10px 12px;border:1px solid #d6e0e9;border-radius:10px;background:#f8fafb;overflow-wrap:anywhere}" +
  ".genui-grid-item>.genui-text,.genui-grid-item>.genui-caption{display:block}.genui-caption{display:block;color:#486076;font-size:13px;margin-top:2px}" +
  ".genui-button{display:inline-flex;align-items:center;padding:7px 14px;border:1px solid #a9c8e4;border-radius:999px;color:#1b58a2;font-size:14px;font-weight:600}" +
  ".genui-attachment{color:#486076}.genui-placeholder{color:#486076}.genui-component .genui-spacer{display:inline-block;width:.5em}" +
  // Layout refinements matching the conversation's rendered cards: a title-link
  // header with a right-side badge, and vertical caption-over-value score cards.
  ".genui-showcase{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:16px;align-items:start;margin:8px 0 22px;color:#212121}" +
  ".genui-component{text-indent:0}" +
  ".genui-showcase>.genui-title{grid-column:1 / -1;font-size:20px;line-height:1.45;font-weight:700;margin:0 0 10px;color:#202123}" +
  ".genui-showcase a{color:inherit;text-decoration:underline;text-underline-offset:4px;font-weight:650}" +
  ".genui-showcase>.genui-text{grid-column:1;grid-row:2;display:block;margin:0;color:#212121;font-size:16px;line-height:1.75;text-indent:0}" +
  ".genui-showcase>.genui-badge{grid-column:2;grid-row:2;align-self:start;margin-top:4px;white-space:nowrap}" +
  ".genui-badge{vertical-align:middle}.genui-badge--success{background:#dcfce7;color:#166534}.genui-badge--warning{background:#fef3c7;color:#92400e}.genui-badge--danger{background:#fee2e2;color:#991b1b}.genui-badge--info{background:#e0f2fe;color:#075985}" +
  ".genui-grid-item{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:16px 18px;box-shadow:0 1px 2px rgba(16,24,40,.03)}" +
  ".genui-grid-item>.genui-box{display:flex;flex-direction:column;align-items:flex-start;gap:4px}" +
  ".genui-grid-item .genui-text{color:#6b7280;font-size:13px;line-height:1.5}" +
  ".genui-title--xl{font-size:24px;line-height:1.3;letter-spacing:-.015em}.genui-grid-item .genui-title--success{color:#047857}" +
  "@media (max-width:520px){.genui-grid{grid-template-columns:1fr}.genui-showcase{grid-template-columns:1fr}.genui-showcase>.genui-text,.genui-showcase>.genui-badge{grid-column:1;grid-row:auto}.genui-showcase>.genui-badge{justify-self:start;margin-top:8px}}@media print{.genui-grid,.genui-grid-item,tr{break-inside:avoid-page}.genui-grid-item{border-color:#c9d5df}}";
const script = [
  "(function(){",
  "  document.documentElement.classList.add('js');",
  "  function fallbackCopy(text){",
  "    var area=document.createElement('textarea');",
  "    area.value=text;",
  "    area.setAttribute('readonly','');",
  "    area.style.cssText='position:fixed;top:0;left:-9999px;opacity:0';",
  "    document.body.appendChild(area);",
  "    var ok=false;",
  "    try{area.focus();area.select();area.setSelectionRange(0,area.value.length);ok=document.execCommand('copy');}catch(e){ok=false;}",
  "    area.remove();",
  "    return ok;",
  "  }",
  "  function copyText(text){",
  "    if(navigator.clipboard&&typeof navigator.clipboard.writeText==='function'){",
  "      var pending;",
  "      try{pending=navigator.clipboard.writeText(text);}catch(e){return Promise.resolve(fallbackCopy(text));}",
  "      if(pending&&typeof pending.then==='function')return pending.then(function(){return true;},function(){return fallbackCopy(text);});",
  "      return Promise.resolve(true);",
  "    }",
  "    return Promise.resolve(fallbackCopy(text));",
  "  }",
  "  document.addEventListener('click',function(event){",
  "    var target=event.target;",
  "    var button=target&&target.closest?target.closest('.copy-code'):null;",
  "    if(!button)return;",
  "    var block=button.closest('.code-block');",
  "    var code=block?block.querySelector('pre code'):null;",
  "    if(!code)return;",
  "    copyText(code.textContent||'').then(function(ok){",
  "      button.textContent=ok?'已复制':'复制失败';",
  "      button.classList.toggle('copied',ok);",
  "      if(button._copyTimer)clearTimeout(button._copyTimer);",
  "      button._copyTimer=setTimeout(function(){button.textContent='复制代码';button.classList.remove('copied');},1600);",
  "    });",
  "  });",
  "})();",
].join("\n");
function footer(m: Message) {
  return m.labels.length ? "[图片未导出：" + m.labels.join("、") + "]" : "";
}
function htmlFile(out: ExportDocument) {
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; script-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;"><title>' +
    esc(out.title) +
    "</title><style>" +
    style +
    componentStyles +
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
          '" data-role="' +
          m.role +
          '"><h2>' +
          avatar(m.role) +
          "<span>" +
          labels[m.role] +
          "</span></h2>" +
          html(m.content) +
          (footer(m) ? "<p>" + esc(footer(m)) + "</p>" : "") +
          "</article>",
      )
      .join("") +
    '<script type="text/javascript">' +
    script +
    "</script></body></html>"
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

export { htmlFile, markdown, plain, md, labels, esc, componentStyles };
