import { rawFor, cleanBoxes, cleanBadges } from "../parser/components";
import { type Message, type Page, mergePages } from "../domain/model";
import { withTimeout, throwIfAborted } from "../domain/operations";
export type Captured = {
  id: string;
  root: Page;
  headers: Headers;
  credentials: RequestCredentials;
  epoch: number;
};
type Endpoint = { id: string; root: boolean };
function endpoint(input: string, origin: string): Endpoint | null {
  const u = new URL(input, origin);
  const m = u.pathname.match(
    /^\/backend-api\/conversations\/([a-z0-9-]+)(\/messages)?$/i,
  );
  return u.origin === origin && m ? { id: m[1], root: !m[2] } : null;
}
export function decodePage(value: unknown): Page {
  const j = value as {
    messages?: any[];
    page_info?: { start_cursor?: unknown; has_previous_page?: unknown };
    title?: unknown;
  };
  if (
    !j ||
    !Array.isArray(j.messages) ||
    !j.page_info ||
    typeof j.page_info.has_previous_page !== "boolean"
  )
    throw new Error("接口响应格式异常。");
  const records: Message[] = j.messages
    .filter(
      (m) =>
        m &&
        !m.metadata?.is_visually_hidden_from_conversation &&
        (m.author?.role === "user" ||
          (m.author?.role === "assistant" &&
            m.channel === "final" &&
            m.recipient === "all")),
    )
    .map((m) => {
      if (typeof m.id !== "string" || !m.id)
        throw new Error("接口消息 ID 异常。");
      return {
        id: m.id,
        role: m.author.role,
        source: "api",
        stableId: true,
        seq: null,
        content: { text: cleanBadges(cleanBoxes(rawFor(m))), raw: true },
        labels: [],
      };
    });
  const cursor = j.page_info.start_cursor;
  const title =
    typeof j.title === "string" ? j.title.replace(/\s+/g, " ").trim() : "";
  return {
    records,
    info: {
      start_cursor: typeof cursor === "string" ? cursor : null,
      has_previous_page: j.page_info.has_previous_page,
    },
    ...(title ? { title } : {}),
  };
}
export class FetchCapture {
  private latest: Captured | null = null;
  private epoch = 0;
  private pending = new Map<string, number>();
  private original: typeof fetch;
  private wrapper: typeof fetch | null = null;
  constructor(private win: Window) {
    this.original = win.fetch;
  }
  install(): void {
    if (this.wrapper) return;
    const self = this;
    this.wrapper = function (this: Window, ...args: Parameters<typeof fetch>) {
      let ep: Endpoint | null = null,
        request: Request | undefined,
        epoch = 0;
      try {
        const input = args[0],
          raw =
            typeof input === "string"
              ? new URL(input, self.win.location.href).href
              : input instanceof URL
                ? input.href
                : input.url;
        ep = endpoint(raw, self.win.location.origin);
        const method = (
          args[1]?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase();
        if (!ep?.root || method !== "GET") ep = null;
        if (ep) {
          request = new Request(raw, {
            method: "GET",
            headers:
              args[1]?.headers ??
              (input instanceof Request ? input.headers : undefined),
            credentials:
              args[1]?.credentials ??
              (input instanceof Request ? input.credentials : undefined),
          });
          epoch = ++self.epoch;
          // Navigation may start fetching before the browser updates the route.
          self.pending.set(ep.id, epoch);
          if (ep.id === self.routeId()) self.latest = null;
        }
      } catch {
        ep = null;
      }
      const p = self.original.apply(this, args);
      if (ep && request) {
        const id = ep.id,
          headers = new Headers(request.headers),
          credentials = request.credentials;
        void p
          .then(async (r) => {
            if (
              !r.ok ||
              !r.url ||
              id !== self.routeId() ||
              self.pending.get(id) !== epoch
            )
              return;
            const returned = endpoint(r.url, self.win.location.origin);
            if (!returned?.root || returned.id !== id) return;
            const root = decodePage(await r.clone().json());
            if (self.pending.get(id) === epoch && id === self.routeId())
              self.latest = { id, root, headers, credentials, epoch };
          })
          .catch(() => {
            /* Host requests must remain unaffected by changed API schemas. */
          })
          .finally(() => {
            if (self.pending.get(id) === epoch) self.pending.delete(id);
          });
      }
      return p;
    };
    this.win.fetch = this.wrapper;
    this.win.addEventListener("pagehide", () => {
      this.latest = null;
      this.pending.clear();
      this.epoch++;
    });
  }
  private routeId(): string | undefined {
    return this.win.location.pathname.match(/\/c\/([a-z0-9-]+)/i)?.[1];
  }
  current(): Captured | null {
    return this.latest?.id === this.routeId() ? this.latest : null;
  }
  request(url: string, init?: RequestInit): Promise<Response> {
    return this.original.call(this.win, url, init);
  }
}
export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    throwIfAborted(signal);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function retryAfter(response: Response): number {
  const value = response.headers.get("Retry-After")?.trim();
  if (!value) return response.status === 429 ? Infinity : 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) && /GMT$/i.test(value)
    ? Math.max(0, date - Date.now())
    : Infinity;
}

async function requestPage(
  fetchPage: (signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal,
  check: () => void,
): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    const result = await withTimeout(async (s) => {
      let r: Response;
      try {
        r = await fetchPage(s);
      } catch (error) {
        throwIfAborted(s);
        if (!(error instanceof TypeError)) throw error;
        return { error: new Error("网络请求失败，请稍后重试。"), wait: 0 };
      }
      // Keep parsing outside the fetch catch: invalid pages are not transient.
      if (r.ok) return decodePage(await r.json());
      const error = new Error(`直接分页失败（HTTP ${r.status}）。`);
      if (![429, 500, 502, 503, 504].includes(r.status)) throw error;
      const wait = retryAfter(r);
      if (wait > 20000) throw new Error(error.message + "请稍后手动重试。");
      return { error, wait };
    }, signal);
    if (!("error" in result)) return result;
    if (attempt >= 2) throw result.error;
    await delay(Math.max(result.wait, 500 * 2 ** attempt), signal);
    throwIfAborted(signal);
    check();
  }
}

export async function loadHistory(
  root: Captured,
  request: (url: string, init?: RequestInit) => Promise<Response>,
  origin: string,
  signal: AbortSignal,
  check: () => void,
  progress: (pages: number) => void,
): Promise<Message[]> {
  const chain = [root.root],
    cursors = new Set<string>();
  let page = root.root;
  while (page.info.has_previous_page) {
    throwIfAborted(signal);
    check();
    const cursor = page.info.start_cursor;
    if (!cursor || cursors.has(cursor) || cursors.size >= 1000)
      throw new Error("分页游标异常，无法核实完整性。");
    cursors.add(cursor);
    progress(chain.length + 1);
    const u = new URL(
      "/backend-api/conversations/" + encodeURIComponent(root.id) + "/messages",
      origin,
    );
    u.searchParams.set("before", cursor);
    u.searchParams.set("num_turns", "50");
    page = await requestPage(
      (s) =>
        request(u.href, {
          method: "GET",
          headers: root.headers,
          credentials: root.credentials,
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: s,
        }),
      signal,
      check,
    );
    chain.push(page);
  }
  throwIfAborted(signal);
  check();
  return mergePages(chain);
}
export const capture =
  typeof window !== "undefined" ? new FetchCapture(window) : null;
