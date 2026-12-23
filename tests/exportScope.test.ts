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
  busy: false,
  printPreview: false,
};
const date = new Date(2026, 0, 2, 0, 1);
it.each([
  ["whole", false, false, [0, 1, 2, 3], true],
  ["select", false, false, [0, 3], false],
  ["select", true, false, [0, 3], true],
  ["answers", false, false, [3], false],
  ["answers", false, true, [3], true],
  ["answers", true, true, [3], true],
] as const)(
  "keeps content and labels aligned for %s history=%s bulk=%s",
  (mode, historyApplied, bulkAnswers, indices, partial) => {
    const state = { ...base, mode, historyApplied, bulkAnswers };
    const preview = exportScope(state);
    expect(preview.partial).toBe(partial);
    expect(preview.action).toBe(partial ? "导出部分记录" : "导出选段");
    expect(preview.prepare).not.toBeNull();
    const plan = preview;
    const { out, name } = plan.prepare!(date);
    expect(out.ms).toEqual(indices.map((i) => messages[i]));
    expect(plan.questions).toBe(out.ms.filter((m) => m.role === "user").length);
    expect(plan.answers + plan.questions).toBe(indices.length);
    expect(name).toBe(`0-2026-01-02${partial ? "-部分" : ""}`);
    expect(preview.filename(date)).toBe(name);
    expect(out.title).toBe("0");
    expect(out.meta.includes("部分记录")).toBe(partial);
    expect(out.meta).toContain(`${indices.length} 条`);
  },
);
it("uses the conversation title for the document title and file name", () => {
  const p = exportScope({
    ...base,
    mode: "whole",
    conversationTitle: "投屏功能只读分析 / 第2版",
  });
  const { out, name } = p.prepare!(date);
  expect(out.title).toBe("投屏功能只读分析 / 第2版");
  expect(name).toBe("投屏功能只读分析-第2版-2026-01-02-部分");
});
it("falls back to the first user message when the conversation title is empty", () => {
  const p = exportScope({
    ...base,
    mode: "whole",
    conversationTitle: "   ",
  });
  expect(p.prepare!(date).out.title).toBe("0");
});
it("blocks empty, stale, filtered and busy selections", () => {
  for (const state of [
    { selected: new Set<number>() },
    { selected: new Set([99]) },
    { mode: "answers" as const, selected: new Set([0]) },
    { busy: true },
    { mode: "whole" as const, messages: [] },
  ])
    expect(exportScope({ ...base, ...state }).prepare).toBeNull();
});
it("previews the sanitized name while busy without granting an export document", () => {
  const ready = exportScope({
    ...base,
    conversationTitle: "标题 / 第2版",
    historyApplied: true,
  });
  const blocked = exportScope({
    ...base,
    conversationTitle: "标题 / 第2版",
    historyApplied: true,
    busy: true,
  });
  expect(blocked.prepare).toBeNull();
  expect(blocked.filename(date)).toBe(ready.prepare!(date).name);
  expect(blocked.title).toBe(ready.prepare!(date).out.title);
});
it("keeps the PDF print action label separate from the partial export label", () => {
  const p = exportScope({ ...base, printPreview: true, historyApplied: true });
  expect(p.action).toContain("PDF");
  expect(p.prepare).not.toBeNull();
});
it("does not reselect newly loaded answers or follow later selection mutations", () => {
  const selected = new Set([1]);
  const p = exportScope({
    ...base,
    selected,
    mode: "answers",
    historyApplied: true,
  });
  selected.add(3);
  expect(p.prepare!(date).out.ms).toEqual([messages[1]]);
});
