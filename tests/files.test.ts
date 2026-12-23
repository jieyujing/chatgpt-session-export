// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { zipFiles, print } from "../src/exporters/files";
it("writes PNG ZIP local and central directory with valid CRC32", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  try {
    const zip = await zipFiles(
      [new Blob(["123456789"]), new Blob(["second"])],
      () => {},
    );
    const bytes = await zip.arrayBuffer(),
      view = new DataView(bytes);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(14, true)).toBe(0xcbf43926);
    expect(view.getUint32(bytes.byteLength - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(bytes.byteLength - 12, true)).toBe(2);
    expect(
      view.getUint32(view.getUint32(bytes.byteLength - 6, true), true),
    ).toBe(0x02014b50);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("opens an isolated print document, writes HTML, invokes print", () => {
  const fake = {
    opener: {},
    document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
    focus: vi.fn(),
    print: vi.fn(),
    close: vi.fn(),
  };
  const spy = vi
    .spyOn(window, "open")
    .mockReturnValue(fake as unknown as Window);
  try {
    print({ title: "PDF", meta: "partial", ms: [] }, "PDF-部分");
    expect(fake.document).toHaveProperty("title", "PDF-部分");
    expect(fake.opener).toBeNull();
    expect(fake.document.write).toHaveBeenCalledWith(
      expect.stringContaining("<title>PDF</title>"),
    );
    expect(fake.print).toHaveBeenCalledOnce();
  } finally {
    spy.mockRestore();
  }
});
