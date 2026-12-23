// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { collect } from "../src/adapters/dom";

beforeEach(() => {
  window.history.replaceState(null, "", "/c/demo");
  document.body.innerHTML = `<main><div class="thread-scroll-container">
    <section data-turn-key="u-1" data-chatgpt-selection-conversation-id="demo">
      <div data-chatgpt-search-unit-key="fallback-turn-1:0:user" data-chatgpt-search-message-ids="u-1 extra">
        <div data-user-message-bubble="true" data-user-message-has-prompt="true">
          <div class="whitespace-pre-wrap">问题一<button>复制</button></div>
        </div>
      </div>
      <div data-chatgpt-search-unit-key="fallback-turn-1:1:assistant" data-chatgpt-search-message-ids="a-1">
        <div data-response-body="resp-1"><div data-markdown-text-style="assistant-message">
          <div data-markdown-copy="contents"><div data-dil-response=""><p>回答一</p></div></div>
        </div></div>
      </div>
    </section>
    <section data-turn-key="turn-two" data-chatgpt-selection-conversation-id="demo">
      <div data-user-message-bubble="true"><div class="whitespace-pre-wrap">问题二</div></div>
      <div data-response-body="resp-2"><div data-markdown-text-style="assistant-message">回答二</div></div>
    </section>
  </div></main>`;
});

it("collects new virtualized ChatGPT turns with API-compatible IDs and roles", () => {
  const messages = collect();
  expect(
    messages.map((message) => [message.id, message.role, message.stableId]),
  ).toEqual([
    ["u-1", "user", true],
    ["a-1", "assistant", true],
    ["turn-two", "user", true],
    ["turn-two:assistant", "assistant", false],
  ]);
  expect(JSON.stringify(messages[0].content)).toContain("问题一");
  expect(JSON.stringify(messages[0].content)).not.toContain("复制");
  expect(JSON.stringify(messages[1].content)).toContain("回答一");
  expect(JSON.stringify(messages[3].content)).toContain("回答二");
});

it("uses the active conversation thread when an outgoing container is still mounted", () => {
  const outgoing = document.createElement("div");
  outgoing.className = "thread-scroll-container";
  outgoing.innerHTML = `<section data-turn-key="old-turn" data-chatgpt-selection-conversation-id="old">
    <div data-user-message-bubble="true"><div class="whitespace-pre-wrap">旧问题</div></div>
  </section>`;
  document.querySelector("main")!.prepend(outgoing);
  const messages = collect();
  expect(messages.some((message) => message.id === "old-turn")).toBe(false);
  expect(messages.some((message) => message.id === "u-1")).toBe(true);
});
