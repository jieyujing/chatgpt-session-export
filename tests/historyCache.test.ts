import { expect, it, vi } from "vitest";
import type { Captured } from "../src/adapters/api";
import type { Message, Page } from "../src/domain/model";
import {
  loadHistoryShared,
  peekHistory,
  prepareHistory,
} from "../src/domain/history";

const origin = "https://chatgpt.com";
function message(id: string, source: Message["source"] = "api"): Message {
  return {
    id,
    role: "user",
    source,
    stableId: true,
    seq: null,
    content: { text: id, raw: true },
    labels: [],
  };
}
function response(ids: string[]): Response {
  return new Response(
    JSON.stringify({
      messages: ids.map((id) => ({
        id,
        author: { role: "user" },
        content: { parts: [id] },
      })),
      page_info: { has_previous_page: false, start_cursor: null },
    }),
  );
}
function captured(): Captured {
  const root: Page = {
    records: [message("a"), message("b")],
    info: { has_previous_page: true, start_cursor: "next" },
  };
  return {
    id: "demo",
    root,
    headers: new Headers(),
    credentials: "include",
    epoch: 1,
  };
}
function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("shares one pagination request across concurrent consumers and caches the result", async () => {
  const cap = captured();
  const pending = deferredResponse();
  const request = vi.fn(() => pending.promise);
  const p1 = loadHistoryShared(
    cap,
    request,
    origin,
    new AbortController().signal,
    () => {},
    vi.fn(),
  );
  const progress2 = vi.fn();
  const p2 = loadHistoryShared(
    cap,
    request,
    origin,
    new AbortController().signal,
    () => {},
    progress2,
  );
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(progress2).toHaveBeenCalledWith(2);
  pending.resolve(response(["older", "a"]));
  const [first, second] = await Promise.all([p1, p2]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(first).toBe(second);
  expect(first.map((entry) => entry.id)).toEqual(["older", "a", "b"]);
  expect(peekHistory(cap)).toBe(first);

  const third = await loadHistoryShared(
    cap,
    request,
    origin,
    new AbortController().signal,
    () => {},
    vi.fn(),
  );
  expect(third).toBe(first);
  expect(request).toHaveBeenCalledTimes(1);
});

it("cancels only the caller that aborts while another consumer still needs the data", async () => {
  const cap = captured();
  const pending = deferredResponse();
  const request = vi.fn(() => pending.promise);
  const a = new AbortController();
  const p1 = loadHistoryShared(
    cap,
    request,
    origin,
    a.signal,
    () => {},
    vi.fn(),
  );
  const p2 = loadHistoryShared(
    cap,
    request,
    origin,
    new AbortController().signal,
    () => {},
    vi.fn(),
  );
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  a.abort();
  await expect(p1).rejects.toBeDefined();

  pending.resolve(response(["older", "a"]));
  const records = await p2;
  expect(records.map((entry) => entry.id)).toEqual(["older", "a", "b"]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("lets the export history preparation reuse records loaded by the timeline background job", async () => {
  const cap = captured();
  const request = vi.fn(() => Promise.resolve(response(["older", "a"])));
  const records = await loadHistoryShared(
    cap,
    request,
    origin,
    new AbortController().signal,
    () => {},
    vi.fn(),
  );
  expect(request).toHaveBeenCalledTimes(1);

  const snapshot = [message("a", "dom"), message("b", "dom")];
  const candidate = await prepareHistory(
    { current: () => cap, request },
    origin,
    snapshot,
    new AbortController().signal,
    () => snapshot,
    vi.fn(),
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(candidate.status).toBe("matched");

  const applied = candidate.apply(new Set([1]), false);
  expect(applied.records).toBe(records);
  expect(applied.selected.has(2)).toBe(true);
});

it("does not cache a failed pagination job and allows a later retry", async () => {
  const cap = captured();
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response("forbidden", { status: 403 }))
    .mockResolvedValueOnce(response(["older", "a"]));
  await expect(
    loadHistoryShared(
      cap,
      request,
      origin,
      new AbortController().signal,
      () => {},
      vi.fn(),
    ),
  ).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);

  const records = await loadHistoryShared(
    cap,
    request,
    origin,
    new AbortController().signal,
    () => {},
    vi.fn(),
  );
  expect(request).toHaveBeenCalledTimes(2);
  expect(records.map((entry) => entry.id)).toEqual(["older", "a", "b"]);
});
