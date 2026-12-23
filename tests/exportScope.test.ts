import { it, expect } from "vitest";
import { exportScope } from "../src/domain/exportScope";
import type { Message, Role } from "../src/domain/model";
const messages: Message[] = (
  ["user", "assistant", "user", "assistant"] as Role[]
).map((role, i) => ({
  role,
  id: String(i),
  stableId: true,
  source: "dom",
  seq: i,
  labels: [],
  content: { text: String(i) },
}));
const base = {
  messages,
  mode: "select" as const,
  selected: new Set([3, 0]),
  bulkAnswers: false,
  historyApplied: false,
  accepted: false,
  busy: false,
  printPreview: false,
};
const date = new Date(2026, 0, 2, 0, 1);
it.each([
  ["whole", false, false, [0, 1, 2, 3], true, "会话记录"],
  ["select", false, false, [0, 3], false, "问答选段"],
  ["select", true, false, [0, 3], true, "问答选段"],
  ["answers", false, false, [3], false, "回答选段"],
  ["answers", false, true, [3], true, "回答选段"],
  ["answers", true, true, [3], true, "回答选段"],
] as const)(
  "keeps content and labels aligned for %s history=%s bulk=%s",
  (mode, historyApplied, bulkAnswers, indices, partial, title) => {
    const state = { ...base, mode, historyApplied, bulkAnswers };
    const preview = exportScope(state);
    expect(preview.partial).toBe(partial);
    expect(preview.action).toBe(partial ? "导出部分记录" : "导出选段");
    expect(!!preview.prepare).toBe(!partial);
    const plan = exportScope({ ...state, accepted: true });
    const { out, name } = plan.prepare!(date);
    expect(out.ms).toEqual(indices.map((i) => messages[i]));
    expect(plan.questions).toBe(out.ms.filter((m) => m.role === "user").length);
    expect(plan.answers + plan.questions).toBe(indices.length);
    expect(name).toBe(`ChatGPT-${title}-2026-01-02${partial ? "-部分" : ""}`);
    expect(out.title).toBe(`ChatGPT ${title}`);
    expect(out.meta.includes("部分记录")).toBe(partial);
    expect(out.meta).toContain(`${indices.length} 条`);
  },
);
it("blocks empty, stale, filtered and busy selections even with consent", () => {
  for (const state of [
    { selected: new Set<number>() },
    { selected: new Set([99]) },
    { mode: "answers" as const, selected: new Set([0]) },
    { busy: true },
    { mode: "whole" as const, messages: [] },
  ])
    expect(
      exportScope({ ...base, ...state, accepted: true }).prepare,
    ).toBeNull();
});
it("keeps print confirmation separate from the action label", () => {
  const p = exportScope({ ...base, printPreview: true, historyApplied: true });
  expect(p.action).toContain("PDF");
  expect(p.prepare).toBeNull();
});
it("does not reselect newly loaded answers or follow later selection mutations", () => {
  const selected = new Set([1]);
  const p = exportScope({
    ...base,
    selected,
    mode: "answers",
    historyApplied: true,
    accepted: true,
  });
  selected.add(3);
  expect(p.prepare!(date).out.ms).toEqual([messages[1]]);
});
