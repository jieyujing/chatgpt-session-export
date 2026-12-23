// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { starStorageKey } from "../src/domain/timeline";
import {
  mountTimeline,
  setTimelineSuppressed,
  syncTimeline,
} from "../src/ui/timeline";

let root: ShadowRoot;
let host: HTMLDivElement;
let turns: HTMLElement[];
let scrollMock: ReturnType<typeof vi.fn>;
const prompts = [
  "问题一：雨水花园是什么？",
  "问题二：第一步做什么？",
  "问题三：预算有限怎么办？",
];

function rect(top: number): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    left: 0,
    right: 100,
    bottom: top + 20,
    width: 100,
    height: 20,
    toJSON: () => ({}),
  } as DOMRect;
}
function setTop(element: Element, top: number) {
  (element as HTMLElement).getBoundingClientRect = () => rect(top);
}
function fixture(texts = prompts) {
  document.body.innerHTML = `<main>${texts
    .map(
      (text, index) =>
        `<div data-testid="conversation-turn-${index * 2 + 1}"><div data-message-author-role="user" data-message-id="u${index + 1}"><div class="whitespace-pre-wrap">${text}</div></div><div data-message-author-role="assistant" data-message-id="a${index + 1}"><div class="markdown">回答 ${index + 1}</div></div></div>`,
    )
    .join("")}</main>`;
  turns = [
    ...document.querySelectorAll<HTMLElement>(
      '[data-message-author-role="user"]',
    ),
  ];
}
function setup(texts = prompts) {
  fixture(texts);
  turns.forEach((turn, index) =>
    setTop(turn, [100, 300, 620][index] ?? 620 + index * 160),
  );
  host = document.createElement("div");
  host.attachShadow({ mode: "open" });
  root = host.shadowRoot!;
  document.body.append(host);
  mountTimeline(root);
}
const timeline = () => root.querySelector<HTMLDivElement>(".timeline-bar")!;
const dots = () => [
  ...root.querySelectorAll<HTMLButtonElement>(".timeline-dot"),
];
const tooltip = () => root.querySelector<HTMLDivElement>(".timeline-tooltip")!;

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
  window.localStorage.clear();
  window.history.replaceState(null, "", "/c/demo");
  document.documentElement.className = "";
  scrollMock = vi.fn();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: scrollMock,
    configurable: true,
    writable: true,
  });
  setup();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.documentElement.className = "";
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("renders one accessible marker per user prompt and tracks the reading position", async () => {
  const markers = dots();
  expect(timeline().hidden).toBe(false);
  expect(markers).toHaveLength(3);
  expect(markers[0].getAttribute("aria-label")).toBe(
    "第 1 条提问：问题一：雨水花园是什么？",
  );
  expect(markers[0].getAttribute("aria-pressed")).toBe("false");
  expect(markers[0].getAttribute("aria-describedby")).toContain(
    "local-chat-export-timeline-tip",
  );
  expect(markers[1].classList.contains("active")).toBe(true);
  expect(markers[1].getAttribute("aria-current")).toBe("true");

  const tops = markers.map((marker) => parseFloat(marker.style.top));
  expect(tops[0]).toBeLessThan(tops[1]);
  expect(tops[1]).toBeLessThan(tops[2]);
  const contentHeight = parseFloat(
    root.querySelector<HTMLElement>(".timeline-track-content")!.style.height,
  );
  expect(tops[0]).toBeGreaterThanOrEqual(17.5);
  expect(tops[2]).toBeLessThanOrEqual(contentHeight - 17.5);

  setTop(turns[0], -140);
  setTop(turns[1], 20);
  setTop(turns[2], 300);
  window.dispatchEvent(new Event("scroll"));
  await vi.waitFor(() =>
    expect(markers[2].classList.contains("active")).toBe(true),
  );
  expect(markers[2].getAttribute("aria-current")).toBe("true");
  expect(markers[1].hasAttribute("aria-current")).toBe(false);
});

it("shows prompt excerpts on hover/focus and jumps on click or arrow keys", () => {
  const markers = dots();
  expect(tooltip().getAttribute("aria-hidden")).toBe("true");

  markers[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  expect(tooltip().classList.contains("visible")).toBe(true);
  expect(tooltip().getAttribute("aria-hidden")).toBe("false");
  expect(tooltip().textContent).toContain("问题一：雨水花园是什么？");
  markers[0].dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
  expect(tooltip().classList.contains("visible")).toBe(false);

  markers[2].focus();
  expect(root.activeElement).toBe(markers[2]);
  expect(tooltip().classList.contains("visible")).toBe(true);
  expect(tooltip().textContent).toContain("问题三");
  markers[2].blur();
  expect(tooltip().classList.contains("visible")).toBe(false);

  markers[0].click();
  expect(scrollMock).toHaveBeenCalledTimes(1);
  expect(scrollMock.mock.contexts[0]).toBe(turns[0]);
  expect(scrollMock.mock.calls[0][0]).toEqual({
    behavior: "smooth",
    block: "center",
    inline: "nearest",
  });

  scrollMock.mockClear();
  markers[0].dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
  expect(root.activeElement).toBe(markers[1]);
  expect(scrollMock).toHaveBeenCalledTimes(1);
  expect(scrollMock.mock.contexts[0]).toBe(turns[1]);
  markers[1].dispatchEvent(
    new KeyboardEvent("keydown", { key: "End", bubbles: true }),
  );
  expect(root.activeElement).toBe(markers[2]);
  expect(scrollMock.mock.contexts.at(-1)).toBe(turns[2]);
});

it("stars on long press, suppresses the release click, persists and syncs across tabs", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  let markers = dots();
  markers[0].dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(markers[0].classList.contains("holding")).toBe(true);
  vi.advanceTimersByTime(549);
  expect(markers[0].classList.contains("starred")).toBe(false);
  vi.advanceTimersByTime(1);
  expect(markers[0].classList.contains("starred")).toBe(true);
  expect(markers[0].getAttribute("aria-pressed")).toBe("true");
  expect(markers[0].getAttribute("aria-label")).toContain("已收藏");
  expect(
    JSON.parse(window.localStorage.getItem(starStorageKey("demo")) || "[]"),
  ).toEqual(["id:u1"]);

  markers[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(scrollMock).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  markers[0].click();
  expect(scrollMock).toHaveBeenCalledTimes(1);

  markers[1].dispatchEvent(
    new KeyboardEvent("keydown", { key: "s", bubbles: true }),
  );
  expect(markers[1].classList.contains("starred")).toBe(true);
  expect(
    JSON.parse(
      window.localStorage.getItem(starStorageKey("demo")) || "[]",
    ).sort(),
  ).toEqual(["id:u1", "id:u2"]);

  window.history.replaceState(null, "", "/c/other");
  syncTimeline();
  expect(dots()).toHaveLength(3);
  expect(dots().map((marker) => marker.classList.contains("starred"))).toEqual([
    false,
    false,
    false,
  ]);
  window.history.replaceState(null, "", "/c/demo");
  syncTimeline();
  markers = dots();
  expect(markers.map((marker) => marker.classList.contains("starred"))).toEqual(
    [true, true, false],
  );

  window.dispatchEvent(
    new StorageEvent("storage", {
      key: starStorageKey("demo"),
      newValue: JSON.stringify(["id:u2"]),
    }),
  );
  expect(markers.map((marker) => marker.classList.contains("starred"))).toEqual(
    [false, true, false],
  );
  expect(markers[0].getAttribute("aria-pressed")).toBe("false");
  expect(markers[1].getAttribute("aria-label")).toContain("已收藏");

  markers[1].dispatchEvent(new Event("pointerdown", { bubbles: true }));
  vi.advanceTimersByTime(550);
  expect(markers[1].classList.contains("starred")).toBe(false);
  expect(
    JSON.parse(window.localStorage.getItem(starStorageKey("demo")) || "[]"),
  ).toEqual([]);
});

it("hides for non-conversation routes and the export dialog, and follows host theme", async () => {
  expect(timeline().hidden).toBe(false);
  setTimelineSuppressed(true);
  expect(timeline().hidden).toBe(true);
  setTimelineSuppressed(false);
  expect(timeline().hidden).toBe(false);
  expect(dots()).toHaveLength(3);

  window.history.replaceState(null, "", "/");
  syncTimeline();
  expect(timeline().hidden).toBe(true);
  expect(dots()).toHaveLength(0);
  window.history.replaceState(null, "", "/c/demo");
  syncTimeline();
  expect(timeline().hidden).toBe(false);
  expect(dots()).toHaveLength(3);

  document.documentElement.classList.add("dark");
  await vi.waitFor(() =>
    expect(timeline().classList.contains("dark")).toBe(true),
  );
  document.documentElement.classList.remove("dark");
  await vi.waitFor(() =>
    expect(timeline().classList.contains("dark")).toBe(false),
  );

  document.querySelector("main")!.innerHTML = "";
  syncTimeline();
  expect(timeline().hidden).toBe(true);
  expect(dots()).toHaveLength(0);
});

it("keeps duplicate prompts distinct and ignores nested role nodes", () => {
  document.body.innerHTML = "";
  setup(["重复提问", "重复提问", "第三个问题"]);
  const markers = dots();
  expect(markers).toHaveLength(3);
  expect(markers[0].getAttribute("aria-label")).toContain("重复提问");
  expect(markers[1].getAttribute("aria-label")).toContain("重复提问");
  expect(markers[0].getAttribute("aria-label")).not.toBe(
    markers[1].getAttribute("aria-label"),
  );

  // A nested role node in the same turn must not create a second marker.
  const nested = document.createElement("div");
  nested.setAttribute("data-message-author-role", "user");
  nested.textContent = "嵌套";
  document.querySelector('[data-message-author-role="user"]')!.append(nested);
  syncTimeline();
  expect(dots()).toHaveLength(3);
});
