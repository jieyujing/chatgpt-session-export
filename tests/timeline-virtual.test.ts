// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Message, Page } from "../src/domain/model";

const api = vi.hoisted(() => ({
  capture: { current: vi.fn(), request: vi.fn() },
  loadHistory: vi.fn(),
}));
vi.mock("../src/adapters/api", () => ({
  capture: api.capture,
  loadHistory: api.loadHistory,
}));
import { mountTimeline, syncTimeline } from "../src/ui/timeline";
import { prepareHistory } from "../src/domain/history";

const uid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const prompts = ["问题一", "问题二", "问题三", "问题四", "问题五"];
let root: ShadowRoot;
let container: HTMLElement;
let scrollMock: ReturnType<typeof vi.fn>;

function apiMessage(n: number): Message {
  return {
    id: uid(n),
    role: "user",
    source: "api",
    stableId: true,
    seq: null,
    content: { text: prompts[n - 1], raw: true },
    labels: [],
  };
}
function apiRecords(numbers: number[]): Message[] {
  return numbers.flatMap((n) => [
    apiMessage(n),
    { ...apiMessage(n), id: `assistant-${n}`, role: "assistant" as const },
  ]);
}
function captured(
  records: Message[],
  hasPrevious = false,
): {
  id: string;
  root: Page;
  headers: Headers;
  credentials: RequestCredentials;
  epoch: number;
} {
  return {
    id: "demo",
    root: {
      records,
      info: {
        start_cursor: hasPrevious ? "older-cursor" : null,
        has_previous_page: hasPrevious,
      },
    },
    headers: new Headers(),
    credentials: "include",
    epoch: 1,
  };
}
function turnHtml(n: number, bubbleId = ""): string {
  return `<div data-turn-key="${uid(n)}"><div data-chatgpt-search-unit-key="fallback-turn-${n}:0:user" data-chatgpt-search-message-ids="${uid(n)}"><div class="whitespace-pre-wrap" data-user-message-bubble${bubbleId ? ` id="${bubbleId}"` : ""}>${prompts[n - 1]}</div></div><div data-markdown-text-style="assistant-message" data-chatgpt-search-unit-key="fallback-turn-${n}:1:assistant">回答 ${n}</div></div>`;
}
function newUiFixture(numbers: number[]) {
  document.body.innerHTML = `<main><div class="thread-scroll-container">${numbers
    .map((n) => turnHtml(n))
    .join("")}</div></main>`;
  container = document.querySelector<HTMLElement>(".thread-scroll-container")!;
}
function rect(top: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 400,
    bottom: top + 60,
    width: 400,
    height: 60,
    toJSON: () => ({}),
  } as DOMRect;
}
function mount() {
  const host = document.createElement("div");
  host.attachShadow({ mode: "open" });
  root = host.shadowRoot!;
  document.body.append(host);
  mountTimeline(root);
}
const dots = () => [
  ...root.querySelectorAll<HTMLButtonElement>(".timeline-dot"),
];
const bubble = (n: number) =>
  document.querySelector<HTMLElement>(
    `[data-chatgpt-search-message-ids="${uid(n)}"] [data-user-message-bubble]`,
  )!;
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  window.history.replaceState(null, "", "/c/demo");
  document.documentElement.className = "";
  scrollMock = vi.fn();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: scrollMock,
    configurable: true,
    writable: true,
  });
  api.capture.current.mockReset();
  api.capture.request.mockReset();
  api.loadHistory.mockReset();
  api.loadHistory.mockResolvedValue([]);
});
afterEach(() => {
  vi.clearAllTimers();
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("scans the redesigned virtualized DOM and fills missing prompts from captured API history", () => {
  api.capture.current.mockReturnValue(captured(apiRecords([1, 2, 3, 4, 5])));
  newUiFixture([1, 2, 3]);
  mount();

  const markers = dots();
  expect(markers).toHaveLength(5);
  expect(markers[0].getAttribute("aria-label")).toContain(
    "第 1 条提问：问题一",
  );
  expect(markers[4].getAttribute("aria-label")).toContain(
    "第 5 条提问：问题五",
  );
  expect(markers[4].dataset.timelineKey).toBe(`id:${uid(5)}`);

  markers[1].click();
  expect(scrollMock).toHaveBeenCalledTimes(1);
  expect(scrollMock.mock.contexts[0]).toBe(bubble(2));
});

it("jumps to an API-only prompt through ChatGPT's message permalink and cleans the query", async () => {
  api.capture.current.mockReturnValue(captured(apiRecords([1, 2, 3, 4, 5])));
  newUiFixture([1, 2, 3]);
  mount();
  let popped = 0;
  const onPop = () => {
    popped++;
    if (!container.querySelector('[data-message-id-test="5"]')) {
      container.insertAdjacentHTML(
        "beforeend",
        turnHtml(5, "added-bubble").replace(
          'data-turn-key="',
          'data-message-id-test="5" data-turn-key="',
        ),
      );
    }
  };
  window.addEventListener("popstate", onPop);
  try {
    dots()[4].click();
    expect(popped).toBe(1);
    expect(window.location.search).toBe(`?message=${uid(5)}`);

    await vi.waitFor(() => {
      expect(scrollMock).toHaveBeenCalled();
      expect(scrollMock.mock.contexts.at(-1)).toBe(
        document.querySelector("#added-bubble"),
      );
    });
    await vi.waitFor(() => expect(window.location.search).toBe(""));
    expect(document.querySelector("#added-bubble")?.textContent).toBe("问题五");
  } finally {
    window.removeEventListener("popstate", onPop);
  }
});

it("keeps all markers when ChatGPT unmounts old turns and mounts a new window", () => {
  api.capture.current.mockReturnValue(captured(apiRecords([1, 2, 3, 4, 5])));
  newUiFixture([2, 3, 4]);
  bubble(2).getBoundingClientRect = () => rect(100);
  bubble(3).getBoundingClientRect = () => rect(400);
  bubble(4).getBoundingClientRect = () => rect(800);
  mount();
  expect(dots()).toHaveLength(5);
  expect(dots()[2].classList.contains("active")).toBe(true);

  // Simulate the virtualizer replacing the mounted window.
  container.innerHTML = turnHtml(4) + turnHtml(5);
  bubble(4).getBoundingClientRect = () => rect(100);
  bubble(5).getBoundingClientRect = () => rect(500);
  syncTimeline();

  expect(dots()).toHaveLength(5);
  expect(dots()[3].classList.contains("active")).toBe(true);
  expect(dots()[4].classList.contains("active")).toBe(false);
  scrollMock.mockClear();
  dots()[4].click();
  expect(scrollMock).toHaveBeenCalledTimes(1);
  expect(scrollMock.mock.contexts[0]).toBe(bubble(5));
});

it("hydrates older paginated history in the background", async () => {
  api.capture.current.mockReturnValue(captured(apiRecords([4, 5]), true));
  newUiFixture([4, 5]);
  api.loadHistory.mockResolvedValue(apiRecords([1, 2, 3, 4, 5]));
  mount();
  expect(dots()).toHaveLength(2);
  await vi.waitFor(() => expect(dots()).toHaveLength(5));
  expect(api.loadHistory).toHaveBeenCalledTimes(1);
  expect(api.loadHistory.mock.calls[0][0].root.info.has_previous_page).toBe(
    true,
  );
  expect(dots()[0].getAttribute("aria-label")).toContain("第 1 条提问：问题一");
  expect(dots()[4].getAttribute("aria-label")).toContain("第 5 条提问：问题五");
});

it("reuses the timeline's background history load when the export dialog prepares history", async () => {
  const cap = captured(apiRecords([4, 5]), true);
  api.capture.current.mockReturnValue(cap);
  newUiFixture([4, 5]);
  api.loadHistory.mockResolvedValue(apiRecords([1, 2, 3, 4, 5]));
  mount();
  await vi.waitFor(() => expect(dots()).toHaveLength(5));
  expect(api.loadHistory).toHaveBeenCalledTimes(1);

  const snapshot = [apiMessage(4), apiMessage(5)];
  const candidate = await prepareHistory(
    { current: () => cap, request: api.capture.request },
    location.origin,
    snapshot,
    new AbortController().signal,
    () => snapshot,
    vi.fn(),
  );
  expect(api.loadHistory).toHaveBeenCalledTimes(1);
  expect(candidate.status).toBe("matched");
  const applied = candidate.apply(new Set([0, 1]), false);
  expect(applied.records.map((entry) => entry.id)).toEqual([
    uid(1),
    `assistant-1`,
    uid(2),
    `assistant-2`,
    uid(3),
    `assistant-3`,
    uid(4),
    `assistant-4`,
    uid(5),
    `assistant-5`,
  ]);
  expect(applied.records).toHaveLength(10);
});
