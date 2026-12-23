import { describe, it, expect, vi } from "vitest";
import {
  type Message,
  type Page,
  assertApiBranch,
  assertVisibleSubset,
  mergePages,
  preserveSelection,
} from "../src/domain/model";
import { planPages, withTimeout } from "../src/domain/operations";
import { decodePage, loadHistory } from "../src/adapters/api";
const message = (
  id: string,
  role: "user" | "assistant" = "user",
  text = id,
): Message => ({
  id,
  role,
  source: "api",
  stableId: true,
  seq: null,
  content: { text, raw: true },
  labels: [],
});
const page = (records: Message[], cursor: string | null = null): Page => ({
  records,
  info: { start_cursor: cursor, has_previous_page: !!cursor },
});
const wire = (ids: string[], cursor: string | null = null) => ({
  messages: ids.map((id) => ({
    id,
    author: { role: "user" },
    content: { parts: [id] },
  })),
  page_info: { start_cursor: cursor, has_previous_page: !!cursor },
});
const root = (p: Page) => ({
  id: "c-1",
  root: p,
  headers: new Headers(),
  credentials: "same-origin" as const,
  epoch: 1,
});
describe("branch and selection", () => {
  it("accepts a visible ordered subset", () => {
    expect(() =>
      assertApiBranch([message("a"), message("b")], [message("b")]),
    ).not.toThrow();
  });
  it("rejects stale alternate answer, even with same URL", () => {
    expect(() =>
      assertApiBranch(
        [message("a"), message("b")],
        [message("a"), message("c")],
      ),
    ).toThrow();
  });
  it("rejects reversed order and duplicate IDs", () => {
    expect(() =>
      assertApiBranch(
        [message("a"), message("b")],
        [message("b"), message("a")],
      ),
    ).toThrow();
    expect(() =>
      assertApiBranch([message("a"), message("a")], [message("a")]),
    ).toThrow();
  });
  it("rejects synthetic IDs", () => {
    expect(() =>
      assertApiBranch([message("a")], [{ ...message("a"), stableId: false }]),
    ).toThrow();
  });
  it("rejects same IDs with a changed DOM snapshot", () => {
    expect(() =>
      assertVisibleSubset([message("a")], [message("a", "user", "edited")]),
    ).toThrow();
  });
  it("supports viewport virtualization without silently accepting different messages", () => {
    expect(() =>
      assertVisibleSubset([message("a"), message("b")], [message("b")]),
    ).not.toThrow();
    expect(() => assertVisibleSubset([message("a")], [])).toThrow();
  });
  it("preserves selected stable IDs after prepend", () => {
    expect([
      ...preserveSelection(
        [message("b")],
        [message("a"), message("b")],
        new Set([0]),
      ),
    ]).toEqual([1]);
  });
  it("drops synthetic IDs rather than guessing", () => {
    expect([
      ...preserveSelection(
        [{ ...message("a"), stableId: false }],
        [message("a")],
        new Set([0]),
      ),
    ]).toEqual([]);
  });
});
describe("pagination", () => {
  it("merges chronological pages and overlap", () => {
    expect(
      mergePages([
        page([message("b"), message("c")]),
        page([message("a"), message("b")]),
      ]).map((m) => m.id),
    ).toEqual(["a", "b", "c"]);
  });
  it("rejects conflicting duplicate", () => {
    expect(() =>
      mergePages([
        page([message("a")]),
        page([message("a", "user", "changed")]),
      ]),
    ).toThrow();
  });
  it("rejects invalid page contract", () => {
    expect(() => decodePage({ messages: [], page_info: {} })).toThrow();
  });
  it("excludes hidden and non-final messages", () => {
    const j = wire(["a"]);
    j.messages.push({
      id: "hidden",
      author: { role: "assistant" },
      content: { parts: ["hidden"] },
    });
    expect(decodePage(j).records.map((m) => m.id)).toEqual(["a"]);
  });
  it("requests prior page with same-origin/no redirects and abort signal", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json(wire(["a"])),
    );
    const ms = await loadHistory(
      root(page([message("b")], "cursor")),
      f,
      "https://chatgpt.com",
      new AbortController().signal,
      () => {},
      () => {},
    );
    expect(ms.map((m) => m.id)).toEqual(["a", "b"]);
    expect(f.mock.calls[0][0]).toContain("before=cursor");
    expect(f.mock.calls[0][1]).toMatchObject({
      mode: "same-origin",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
  });
  it("rejects repeated cursor", async () => {
    const f = vi.fn(async () => Response.json(wire(["a"], "cursor")));
    await expect(
      loadHistory(
        root(page([message("b")], "cursor")),
        f,
        "https://chatgpt.com",
        new AbortController().signal,
        () => {},
        () => {},
      ),
    ).rejects.toThrow("游标");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("cancels a pending request and forwards signal", async () => {
    const c = new AbortController();
    let s: AbortSignal | undefined;
    const f = vi.fn((_url: string, init?: RequestInit) => {
      s = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const p = loadHistory(
      root(page([message("b")], "cursor")),
      f,
      "https://chatgpt.com",
      c.signal,
      () => {},
      () => {},
    );
    c.abort(new Error("cancel"));
    await expect(p).rejects.toThrow("cancel");
    expect(s?.aborted).toBe(true);
  });
  it("rejects timed out requests", async () => {
    await expect(
      withTimeout(() => new Promise(() => {}), new AbortController().signal, 5),
    ).rejects.toThrow("超时");
  });
  it("rechecks after response before committing", async () => {
    let calls = 0;
    await expect(
      loadHistory(
        root(page([message("b")], "cursor")),
        async () => Response.json(wire(["a"])),
        "https://chatgpt.com",
        new AbortController().signal,
        () => {
          if (++calls === 2) throw Error("changed");
        },
        () => {},
      ),
    ).rejects.toThrow("changed");
  });
});
describe("PNG pagination", () => {
  it("does not split text/math interval", () => {
    expect(planPages(2300, [[1180, 1240]])).toEqual([
      [0, 1180],
      [1180, 2300],
    ]);
  });
  it("rejects oversized indivisible content", () => {
    expect(() => planPages(2400, [[0, 1500]])).toThrow();
  });
  it("caps page count", () => {
    expect(() => planPages(121000, [])).toThrow("100");
  });
});
