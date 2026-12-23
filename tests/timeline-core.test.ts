import { expect, it } from "vitest";
import {
  activeTimelineMarker,
  conversationIdFromPath,
  fitTimelinePositions,
  hashTimelineText,
  markerKeys,
  parseStarIds,
  starStorageKey,
  summarizeTimelineText,
  timelineLayout,
} from "../src/domain/timeline";

it("builds stable marker keys and separates duplicate fallback prompts", () => {
  const repeated = hashTimelineText("重复提问");
  expect(
    markerKeys([
      { id: "u1", stableId: true, text: "同一个问题" },
      { id: "snapshot-1:user", stableId: false, text: "重复提问" },
      { id: "snapshot-2:user", stableId: false, text: "重复提问" },
      { id: "snapshot-3:user", stableId: false, text: "" },
    ]),
  ).toEqual([
    "id:u1",
    `fp:${repeated}`,
    `fp:${repeated}:1`,
    `fp:${hashTimelineText("")}`,
  ]);
  // The exact hash is not part of the contract; uniqueness and stability are.
  const keys = markerKeys([
    { id: "snapshot-1:user", stableId: false, text: "重复提问" },
    { id: "snapshot-2:user", stableId: false, text: "重复提问" },
  ]);
  expect(keys[0]).not.toBe(keys[1]);
  expect(
    markerKeys([{ id: "snapshot-9:user", stableId: false, text: "重复提问" }]),
  ).toEqual([keys[0]]);
});

it("normalizes summaries, truncates long prompts and handles empty prompts", () => {
  expect(summarizeTimelineText("  第一行 \n\n 第二行  ")).toBe("第一行 第二行");
  expect(summarizeTimelineText("")).toBe("（无文字提问）");
  const long = summarizeTimelineText("长".repeat(200), 20);
  expect(long).toBe("长".repeat(20) + "…");
});

it("parses persisted stars defensively", () => {
  expect([...parseStarIds('["id:u1","id:u2"]')]).toEqual(["id:u1", "id:u2"]);
  expect([...parseStarIds('["id:u1",3,null,""]')]).toEqual(["id:u1", ""]);
  expect(parseStarIds("not-json").size).toBe(0);
  expect(parseStarIds(null).size).toBe(0);
  expect(parseStarIds('{"x":1}').size).toBe(0);
});

it("extracts conversation ids from normal and nested ChatGPT routes", () => {
  expect(conversationIdFromPath("/c/abc-123")).toBe("abc-123");
  expect(conversationIdFromPath("/g/g-p-xyz/c/conv_42/")).toBe("conv_42");
  expect(conversationIdFromPath("/")).toBe("path:/");
  expect(starStorageKey("abc")).toBe(
    "local.chat-session-export.timeline-stars:abc",
  );
});

it("enforces a minimum gap while keeping positions inside the track", () => {
  const positions = fitTimelinePositions([10, 10.2, 10.4, 200], 10, 200, 26);
  expect(positions[0]).toBe(10);
  for (let i = 1; i < positions.length; i++) {
    expect(positions[i] - positions[i - 1]).toBeGreaterThanOrEqual(25.999);
  }
  expect(positions.at(-1)).toBe(200);

  // If there is not enough room for the requested gap, the gap shrinks rather
  // than pushing markers outside the track.
  const squeezed = fitTimelinePositions([0, 0, 0], 0, 100, 80);
  expect(squeezed).toEqual([0, 50, 100]);
});

it("grows a scrollable track for long conversations without dropping markers", () => {
  const count = 120;
  const bases = Array.from({ length: count }, (_, i) => i / (count - 1));
  const layout = timelineLayout(bases, 400, 18, 26);
  expect(layout.positions).toHaveLength(count);
  expect(layout.contentHeight).toBe(2 * 18 + (count - 1) * 26);
  expect(layout.positions[0]).toBe(18);
  expect(layout.positions.at(-1)).toBe(layout.contentHeight - 18);
  for (let i = 1; i < count; i++)
    expect(
      layout.positions[i] - layout.positions[i - 1],
    ).toBeGreaterThanOrEqual(25.999);
  for (const position of layout.positions) {
    expect(position).toBeGreaterThanOrEqual(18);
    expect(position).toBeLessThanOrEqual(layout.contentHeight - 18);
  }

  const short = timelineLayout([0, 0.5, 1], 400, 18, 26);
  expect(short.contentHeight).toBe(400);
  expect(short.positions).toEqual([18, 200, 382]);

  const single = timelineLayout([0.5], 400, 18, 26);
  expect(single.positions).toEqual([200]);
});

it("selects the last marker at or above the reading reference", () => {
  expect(activeTimelineMarker([], 100)).toBe(-1);
  expect(activeTimelineMarker([120, 400, 700], 345)).toBe(0);
  expect(activeTimelineMarker([100, 300, 700], 345)).toBe(1);
  expect(activeTimelineMarker([-200, 100, 300], 345)).toBe(2);
  expect(activeTimelineMarker([100, 300, 500], 999)).toBe(2);
});
