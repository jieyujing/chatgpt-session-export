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
function isDiagramSvg(el: Element): boolean {
  if (el.closest('button,[role="button"],a[download]')) return false;
  const labels = [
    ...el.querySelectorAll("text, tspan, foreignObject, foreignobject"),
  ]
    .map((n) => n.textContent || "")
    .join("")
    .trim();
  if (labels) return true;
  const shapes = el.querySelectorAll(
    "rect, circle, ellipse, line, polyline, polygon, path, use",
  ).length;
  const viewBox = (el.getAttribute("viewBox") || "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const w = parseFloat(el.getAttribute("width") || "0");
  const h = parseFloat(el.getAttribute("height") || "0");
  const wide =
    (viewBox.length === 4 && (viewBox[2] >= 64 || viewBox[3] >= 64)) ||
    w >= 64 ||
    h >= 64;
  if (!wide) return false;
  return (
    shapes >= 2 ||
    (viewBox.length === 4 && (viewBox[2] >= 200 || viewBox[3] >= 150))
  );
}
function extract(n: Node): ContentNode | null {
  if (n.nodeType === 3) return { text: n.nodeValue ?? "" };
  if (n.nodeType === 1 && (n as Element).tagName.toLowerCase() === "svg") {
    const svg = n as Element;
    return isDiagramSvg(svg) ? { text: svg.outerHTML, raw: true } : null;
  }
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
  const modern = collectNewUiMessages();
  if (modern.length) return modern;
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
export interface TimelineTurn {
  id: string;
  stableId: boolean;
  text: string;
  element: Element;
  messageId?: string;
  turnKey?: string;
}
function normalizeTimelineText(node: Element): string {
  let text = (node.textContent || "").replace(/\s+/g, " ").trim();
  text = text.replace(/^(?:you\s+said|said|您说|你说)\s*[:：]?\s*/i, "");
  return text;
}
function firstSearchMessageId(unit: Element | null, fallback: Element): string {
  if (unit) {
    const holder = unit.hasAttribute("data-chatgpt-search-message-ids")
      ? unit
      : unit.querySelector("[data-chatgpt-search-message-ids]");
    const raw = holder?.getAttribute("data-chatgpt-search-message-ids") || "";
    const id = raw.trim().split(/\s+/)[0];
    if (id) return id;
  }
  const holder =
    fallback.closest("[data-chatgpt-search-message-ids]") ||
    fallback.querySelector("[data-chatgpt-search-message-ids]");
  const raw = holder?.getAttribute("data-chatgpt-search-message-ids") || "";
  const id = raw.trim().split(/\s+/)[0];
  if (id) return id;
  return (
    fallback.getAttribute("data-message-id") ||
    fallback.getAttribute("data-chatgpt-selection-message-id") ||
    fallback
      .closest("[data-chatgpt-selection-message-id]")
      ?.getAttribute("data-chatgpt-selection-message-id") ||
    ""
  );
}
function activeThreadContainer(): Element | null {
  if (typeof document.querySelectorAll !== "function") return null;
  const containers = [...document.querySelectorAll(".thread-scroll-container")];
  if (!containers.length) return null;
  if (containers.length === 1) return containers[0];
  const cid = /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(location.pathname)?.[1];
  if (cid) {
    const matching = containers.find((container) =>
      [
        ...container.querySelectorAll(
          "[data-chatgpt-selection-conversation-id]",
        ),
      ].some(
        (el) =>
          el.getAttribute("data-chatgpt-selection-conversation-id") === cid,
      ),
    );
    if (matching) return matching;
  }
  const visible = containers.filter((container) => {
    const el = container as HTMLElement;
    return (
      el.clientHeight > 0 ||
      el.offsetParent !== null ||
      el.getBoundingClientRect().height > 0
    );
  });
  return visible.at(-1) || containers.at(-1) || null;
}
function newUiMessageIdentity(
  role: Role,
  unit: Element | null,
  fallback: Element,
  turnKey: string,
  index: number,
): { id: string; stableId: boolean } {
  const searchId = firstSearchMessageId(unit, fallback);
  const directId =
    fallback.getAttribute("data-message-id") ||
    fallback.closest("[data-message-id]")?.getAttribute("data-message-id") ||
    "";
  if (searchId || directId) return { id: searchId || directId, stableId: true };
  // In the 2026 virtualized UI, data-turn-key is the turn-anchor (user)
  // message UUID. Assistant search IDs are normally present in the per-unit
  // registry; when absent, do not mistake data-response-body for an API ID.
  if (role === "user" && turnKey) return { id: turnKey, stableId: true };
  return {
    id: `${turnKey || `snapshot-${index}`}:${role}`,
    stableId: false,
  };
}
/**
 * New (2026) ChatGPT app-shell turns have no data-message-author-role or
 * data-message-id. Collect the mounted window with the same IDs the API uses,
 * otherwise export's branch verification cannot match the captured history.
 */
function collectNewUiMessages(): Message[] {
  const thread = activeThreadContainer();
  const root =
    thread ||
    doc.querySelector("[data-rail-chat-transcript]") ||
    doc.querySelector("main");
  if (!root) return [];
  const turns = [...root.querySelectorAll("[data-turn-key]")];
  if (!turns.length) return [];
  const cid = /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(location.pathname)?.[1];
  const out: Message[] = [];
  turns.forEach((turn) => {
    const owner = turn.querySelector(
      "[data-chatgpt-selection-conversation-id]",
    );
    if (
      cid &&
      owner &&
      owner.getAttribute("data-chatgpt-selection-conversation-id") !== cid
    )
      return;
    const turnKey = turn.getAttribute("data-turn-key") || "";
    const userBubble = turn.querySelector("[data-user-message-bubble]");
    if (userBubble) {
      const userUnit =
        (userBubble.closest(
          '[data-chatgpt-search-unit-key$=":user"]',
        ) as Element | null) ||
        ([
          ...turn.querySelectorAll('[data-chatgpt-search-unit-key$=":user"]'),
        ].find((unit) => unit.contains(userBubble)) as Element | undefined) ||
        null;
      const identity = newUiMessageIdentity(
        "user",
        userUnit,
        userBubble,
        turnKey,
        out.length,
      );
      const body =
        userBubble.querySelector(".whitespace-pre-wrap,[data-message-text]") ||
        userBubble;
      out.push({
        ...identity,
        role: "user",
        source: "dom",
        seq: null,
        content: extract(body) || { k: "div", c: [] },
        labels: [...body.querySelectorAll<HTMLImageElement>("img[alt]")]
          .map((image) => image.alt.trim())
          .filter(Boolean),
        body,
      });
    }
    const assistantUnit = turn.querySelector(
      '[data-chatgpt-search-unit-key$=":assistant"]',
    );
    const assistantBody =
      assistantUnit?.querySelector(
        '[data-markdown-copy="contents"],[data-dil-response],[data-markdown-text-style="assistant-message"],.markdown',
      ) ||
      turn.querySelector(
        '[data-markdown-text-style="assistant-message"],[data-markdown-copy="contents"],[data-dil-response],.markdown',
      ) ||
      assistantUnit ||
      turn.querySelector("[data-response-body]");
    if (!assistantBody) return;
    const identity = newUiMessageIdentity(
      "assistant",
      assistantUnit as Element | null,
      assistantBody,
      turnKey,
      out.length,
    );
    out.push({
      ...identity,
      role: "assistant",
      source: "dom",
      seq: null,
      content: extract(assistantBody) || { k: "div", c: [] },
      labels: [...assistantBody.querySelectorAll<HTMLImageElement>("img[alt]")]
        .map((image) => image.alt.trim())
        .filter(Boolean),
      body: assistantBody,
    });
  });
  return out;
}
/**
 * ChatGPT's redesigned UI (2026) renders only a small virtualized window of
 * turns. Selector support lives here so the timeline can still bind to the
 * freshly mounted subset while API history supplies the full list.
 */
function newUiTimelineTurns(): TimelineTurn[] {
  const thread = activeThreadContainer();
  const root: ParentNode = thread || doc.querySelector("main") || doc;
  const turns = [...root.querySelectorAll("[data-turn-key]")];
  if (!turns.length) return [];
  const cid = /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(location.pathname)?.[1];
  const out: TimelineTurn[] = [];
  turns.forEach((turn, index) => {
    const bubble = turn.querySelector("[data-user-message-bubble]");
    if (!bubble) return;
    const owner = turn.querySelector(
      "[data-chatgpt-selection-conversation-id]",
    );
    if (
      cid &&
      owner &&
      owner.getAttribute("data-chatgpt-selection-conversation-id") !== cid
    )
      return;
    const turnKey = turn.getAttribute("data-turn-key") || "";
    const userUnit =
      (bubble.closest(
        '[data-chatgpt-search-unit-key$=":user"]',
      ) as Element | null) ||
      ([
        ...turn.querySelectorAll('[data-chatgpt-search-unit-key$=":user"]'),
      ].find((unit) => unit.contains(bubble)) as Element | undefined) ||
      null;
    const messageId = firstSearchMessageId(userUnit, bubble);
    const stable = Boolean(messageId || turnKey);
    const id =
      messageId ||
      turnKey ||
      (turn.getAttribute("data-turn-key") || "snapshot-" + index) + ":user";
    out.push({
      id,
      stableId: stable,
      text: normalizeTimelineText(bubble),
      element: bubble,
      ...(messageId ? { messageId } : {}),
      ...(turnKey ? { turnKey } : {}),
    });
  });
  return out;
}
/**
 * Lightweight scan for the conversation timeline: only user prompts are read,
 * and the full message/component parser is intentionally avoided. The timeline
 * mirrors what the page currently has loaded, just like the visible export.
 */
function timelineTurns(): TimelineTurn[] {
  const modern = newUiTimelineTurns();
  if (modern.length) return modern;
  const m = doc.querySelector("main") || activeThreadContainer();
  if (!m) return [];
  let nodes = [...m.querySelectorAll(scope)].filter(
    (n) =>
      n.getAttribute("data-message-author-role") === "user" &&
      !n.parentElement?.closest(scope),
  );
  if (!nodes.length)
    nodes = [...m.querySelectorAll("[data-user-message-bubble]")].filter(
      (n) => !n.parentElement?.closest(scope),
    );
  return nodes.map((n, index) => {
    const idContainer =
      n.closest(
        '[data-turn-id],[data-testid^="conversation-turn-"],[data-turn-key]',
      ) || n;
    const directId = n.getAttribute("data-message-id") || "";
    const containerId = idContainer.getAttribute("data-message-id") || "";
    const id =
      directId ||
      containerId ||
      idContainer.getAttribute("data-turn-id") ||
      (idContainer.getAttribute("data-turn-key") || "snapshot-" + index) +
        ":user";
    const body =
      n.querySelector(".whitespace-pre-wrap,[data-message-text]") || n;
    return {
      id,
      stableId: Boolean(directId || containerId),
      text: normalizeTimelineText(body),
      element: n,
      ...(directId || containerId
        ? { messageId: directId || containerId }
        : {}),
    };
  });
}
function streaming() {
  return !!doc.querySelector(
    '[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="停止生成"]',
  );
}
function conversationTitle(): string {
  const raw = doc.title.replace(/\s+/g, " ").trim();
  if (raw) {
    const cleaned = raw
      .replace(/\s*[-–—|]\s*(?:ChatGPT|OpenAI)\s*$/i, "")
      .replace(/^(?:ChatGPT|OpenAI)\s*[-–—|]\s*/i, "")
      .trim();
    if (cleaned && !/^(?:ChatGPT|OpenAI)$/i.test(cleaned)) return cleaned;
  }
  const el = doc.querySelector(
    '[data-testid="conversation-title"], [data-testid*="conversation-title"]',
  );
  const text = el?.textContent?.replace(/\s+/g, " ").trim() || "";
  return text && !/^(?:ChatGPT|OpenAI)$/i.test(text) ? text : "";
}
function pagemeta(ms: Message[]) {
  const seq = ms.map((m) => m.seq),
    numbered = seq.length > 0 && seq.every((v) => Number.isSafeInteger(v));
  return {
    gap: numbered && seq.some((v, i) => i > 0 && v !== (seq[i - 1] ?? -1) + 1),
  };
}

export {
  collect,
  streaming,
  conversationTitle,
  pagemeta,
  route,
  state,
  timelineTurns,
};
