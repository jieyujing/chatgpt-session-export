import type { Message, ContentNode, Role } from "../domain/model";
const doc = document,
  scope = "[data-message-author-role]",
  route = () => /^\/(?:g\/[^/]+\/)?c\/[a-z0-9-]+\/?$/i.test(location.pathname);
const state = () => location.origin + location.pathname;
const keep = new Set(
  "p div span h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li table thead tbody tfoot tr th td strong em del s kbd sub sup br hr a".split(
    " ",
  ),
);
const avoid =
  'script,style,noscript,svg,iframe,canvas,button,input,textarea,select,form,[role="button"],[aria-hidden="true"],[hidden],.sr-only,.visually-hidden';
function extract(n: Node): ContentNode | null {
  if (n.nodeType === 3) return { text: n.nodeValue ?? "" };
  if (!(n instanceof HTMLElement) || n.matches(avoid)) return null;
  if (n.matches(".katex")) {
    const tex = n.querySelector(
      'annotation[encoding="application/x-tex"]',
    )?.textContent;
    if (tex)
      return {
        math: true,
        text: n.closest(".katex-display")
          ? "\n$$\n" + tex + "\n$$\n"
          : "$" + tex + "$",
      };
  }
  if (n.matches("img,picture,video,audio,object,embed"))
    return { text: "[媒体未导出]" };
  const t =
      ({ B: "strong", I: "em", STRIKE: "del" } as Record<string, string>)[
        n.tagName
      ] || n.tagName.toLowerCase(),
    k = keep.has(t) ? t : "span";
  const kids = () =>
    [...n.childNodes].map(extract).filter((x): x is ContentNode => x !== null);
  if (k === "pre") {
    const code = n.querySelector("code");
    const lang =
      [...(code?.classList || [])]
        .find((i) => /^language-[a-z0-9_+#.-]+$/i.test(i))
        ?.slice(9) || "";
    return {
      k,
      lang,
      c: [
        {
          text: (code ? code.textContent : n.innerText || n.textContent) ?? "",
        },
      ],
    };
  }
  let href = "";
  if (k === "a") {
    const raw = n.getAttribute("href") || "",
      label = n.getAttribute("download") || n.textContent?.trim() || "附件";
    if (/^sandbox:|^blob:/i.test(raw) || n.hasAttribute("download"))
      return { text: "[附件：" + label + "，未导出]" };
    try {
      const u = new URL(raw, location.href);
      if (
        u.origin === location.origin &&
        /\/(?:backend-api|api)\/(?:files|assets)\b|\/sandbox\//i.test(
          u.pathname,
        )
      )
        return { text: "[附件：" + label + "，未导出]" };
      if (/^https?:$/.test(u.protocol) && !u.username && !u.password && raw)
        href = u.href;
    } catch {}
  }
  return { k, c: kids(), ...(href ? { href } : {}) };
}
function collect(): Message[] {
  const m = doc.querySelector("main");
  if (!m) return [];
  const old = [...m.querySelectorAll(scope)].filter(
    (n) =>
      ["assistant", "user"].includes(
        n.getAttribute("data-message-author-role") ?? "",
      ) && !n.parentElement?.closest(scope),
  );
  const nodes = old.length
    ? old
    : [
        ...m.querySelectorAll(
          '[data-user-message-bubble="true"],[data-response-body]',
        ),
      ];
  return nodes.map((n, index) => {
    const role: Role =
        n.getAttribute("data-message-author-role") === "assistant" ||
        n.hasAttribute("data-response-body")
          ? "assistant"
          : "user",
      el =
        n.closest(
          '[data-turn-id],[data-testid^="conversation-turn-"],[data-turn-key]',
        ) || n;
    const id =
        n.getAttribute("data-message-id") ||
        (n.getAttribute("data-response-body") &&
        !/^(true|false)$/i.test(n.getAttribute("data-response-body") ?? "")
          ? n.getAttribute("data-response-body")
          : "") ||
        el.getAttribute("data-turn-id") ||
        (el.getAttribute("data-turn-key") || "snapshot-" + index) + ":" + role,
      tid = el.getAttribute("data-testid") || "";
    const seq = /conversation-turn-(\d+)/.exec(tid)?.[1];
    let body =
      n.querySelector(
        role === "assistant"
          ? '.markdown,.prose,[data-markdown-text-style="assistant-message"]'
          : ".whitespace-pre-wrap",
      ) || n;
    if (role === "assistant" && n.querySelectorAll(".markdown").length > 1)
      body = n;
    const content = extract(body),
      labels = [...n.querySelectorAll<HTMLImageElement>("img[alt]")]
        .map((i) => i.alt.trim())
        .filter(Boolean);
    return {
      id,
      source: "dom",
      stableId: !!(
        n.getAttribute("data-message-id") ||
        (/^[a-z0-9-]{16,}$/i.test(n.getAttribute("data-response-body") || "") &&
          n.getAttribute("data-response-body"))
      ),
      seq: seq == null ? null : Number(seq),
      role,
      content: content || { k: "div", c: [] },
      labels,
      body,
    };
  });
}
function streaming() {
  return !!doc.querySelector(
    '[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="停止生成"]',
  );
}
function pagemeta(ms: Message[]) {
  const seq = ms.map((m) => m.seq),
    numbered = seq.length > 0 && seq.every((v) => Number.isSafeInteger(v));
  return {
    gap: numbered && seq.some((v, i) => i > 0 && v !== (seq[i - 1] ?? -1) + 1),
  };
}

export { collect, streaming, pagemeta, route, state };
