import { it, expect, vi } from "vitest";
import { FetchCapture } from "../src/adapters/api";
const endpoint = "https://chatgpt.com/backend-api/conversations/a";
function setup() {
  const resolves: ((r: Response) => void)[] = [];
  const fetch = vi.fn(
    () => new Promise<Response>((resolve) => resolves.push(resolve)),
  );
  const win = {
    fetch,
    location: {
      origin: "https://chatgpt.com",
      pathname: "/c/a",
      href: "https://chatgpt.com/c/a",
    },
    addEventListener: vi.fn(),
  } as unknown as Window;
  const c = new FetchCapture(win);
  c.install();
  return { win, c, resolves, fetch };
}
const response = (id: string) => {
  const r = Response.json({
    messages: [{ id, author: { role: "user" }, content: { parts: [id] } }],
    page_info: { has_previous_page: false },
  });
  Object.defineProperty(r, "url", { value: endpoint });
  return r;
};
it("installs only once and ignores old asynchronous responses", async () => {
  const { win, c, resolves, fetch } = setup();
  const wrapper = win.fetch;
  c.install();
  expect(win.fetch).toBe(wrapper);
  const p1 = win.fetch(endpoint),
    p2 = win.fetch(endpoint);
  resolves[1](response("new"));
  await p2;
  await vi.waitFor(() => expect(c.current()?.root.records[0].id).toBe("new"));
  resolves[0](response("old"));
  await p1;
  await new Promise((r) => setTimeout(r, 20));
  expect(c.current()?.root.records[0].id).toBe("new");
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("ignores a response after switching conversations", async () => {
  const { win, c, resolves } = setup();
  const p = win.fetch(endpoint);
  Object.assign(win.location, { pathname: "/c/b" });
  resolves[0](response("old"));
  await p;
  await new Promise((r) => setTimeout(r, 20));
  expect(c.current()).toBeNull();
});
it("does not alter unrelated POST fetch", async () => {
  const { win, c, resolves, fetch } = setup();
  const init = { method: "POST", body: "abc" };
  const p = win.fetch("https://chatgpt.com/other", init);
  resolves[0](response("ignored"));
  await p;
  expect(fetch).toHaveBeenCalledWith("https://chatgpt.com/other", init);
  expect(c.current()).toBeNull();
});
