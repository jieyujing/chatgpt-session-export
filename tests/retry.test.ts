import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decodePage, FetchCapture, loadHistory } from "../src/adapters/api";

const origin = "https://chatgpt.com";
const wire = (id: string, previous = false) => ({
  messages: [{ id, author: { role: "user" }, content: { parts: [id] } }],
  page_info: { has_previous_page: previous, start_cursor: "older" },
});
function setup() {
  const request =
    vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const controller = new AbortController();
  const check = vi.fn();
  const progress = vi.fn();
  const run = () =>
    loadHistory(
      {
        id: "a",
        root: decodePage(wire("new", true)),
        headers: new Headers(),
        credentials: "include",
        epoch: 1,
      },
      request,
      origin,
      controller.signal,
      check,
      progress,
    );
  return { request, controller, check, progress, run };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("retries a network failure and 503 without duplicating page progress", async () => {
  const { request, progress, run } = setup();
  request
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(wire("old")));
  const result = run();
  await vi.advanceTimersByTimeAsync(1499);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect((await result).map((m) => m.id)).toEqual(["old", "new"]);
  expect(progress).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[2][0]).toBe(request.mock.calls[0][0]);
});

it("stops after two retries", async () => {
  const { request, run } = setup();
  request.mockResolvedValue(new Response(null, { status: 502 }));
  const done = expect(run()).rejects.toThrow("502");
  await vi.runAllTimersAsync();
  await done;
  expect(request).toHaveBeenCalledTimes(3);
});

it.each(["3", "Wed, 23 Dec 2026 00:00:03 GMT"])(
  "honours Retry-After: %s",
  async (value) => {
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    const { request, run } = setup();
    request
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": value } }),
      )
      .mockResolvedValueOnce(Response.json(wire("old")));
    const done = run();
    await vi.advanceTimersByTimeAsync(2999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(request).toHaveBeenCalledTimes(2);
  },
);

it.each([401, 403, 429, 501, 503, 200])(
  "does not retry forbidden, malformed or long-wait responses: %i",
  async (status) => {
    const { request, run } = setup();
    request.mockResolvedValue(
      Response.json({}, { status, headers: { "Retry-After": "120" } }),
    );
    const done = expect(run()).rejects.toThrow();
    await vi.runAllTimersAsync();
    await done;
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it("does not retry timeouts", async () => {
  const { request, run } = setup();
  request.mockImplementation(() => new Promise<Response>(() => {}));
  const done = expect(run()).rejects.toThrow("超时");
  await vi.advanceTimersByTimeAsync(20000);
  await done;
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  "stops during backoff on abort or stale route: abort=%s",
  async (abort) => {
    const { request, run, controller, check } = setup();
    request.mockResolvedValue(new Response(null, { status: 500 }));
    const done = expect(run()).rejects.toThrow("changed");
    await vi.advanceTimersByTimeAsync(100);
    if (abort) controller.abort(new Error("changed"));
    else
      check.mockImplementation(() => {
        throw new TypeError("changed");
      });
    await vi.advanceTimersByTimeAsync(400);
    await done;
    expect(request).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("captures early navigation without clearing the current root or accepting stale responses", async () => {
  vi.useRealTimers();
  const replies: (() => void)[] = [];
  const win = {
    location: { origin, href: origin + "/c/a", pathname: "/c/a" },
    addEventListener: vi.fn(),
    fetch: (url: string) =>
      new Promise<Response>((resolve) => {
        const response = Response.json(wire(String(replies.length)));
        Object.defineProperty(response, "url", { value: url });
        replies.push(() => resolve(response));
      }),
  } as unknown as Window;
  const capture = new FetchCapture(win);
  capture.install();
  const endpoint = origin + "/backend-api/conversations/";
  void win.fetch(endpoint + "a");
  replies[0]();
  await vi.waitFor(() => expect(capture.current()?.id).toBe("a"));
  void win.fetch(endpoint + "b");
  void win.fetch(endpoint + "b");
  expect(capture.current()?.id).toBe("a");
  win.location.pathname = "/c/b";
  replies[2]();
  const id = () => capture.current()?.root.records[0].id;
  await vi.waitFor(() => expect(id()).toBe("2"));
  replies[1]();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(id()).toBe("2");
});
