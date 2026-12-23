// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  longImageLayout,
  pngFile,
  planLongSlices,
  pngFiles,
} from "../src/exporters/files";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("long PNG layout", () => {
  it("keeps full width and covers the whole document in order", () => {
    const layout = longImageLayout(3000, []);
    expect(layout.scale).toBe(2);
    expect(layout.width).toBe(1800);
    expect(layout.parts[0][0]).toBe(0);
    expect(layout.parts[layout.parts.length - 1][1]).toBe(3000);
    for (let i = 1; i < layout.parts.length; i++)
      expect(layout.parts[i][0]).toBe(layout.parts[i - 1][1]);
    expect(layout.height).toBe(96 + layout.heights.reduce((a, b) => a + b, 0));
    expect(layout.height).toBeLessThanOrEqual(30000);
  });

  it("caps the single image height and scales uniformly", () => {
    const layout = longImageLayout(100000, []);
    expect(layout.scale).toBeLessThan(2);
    expect(layout.height).toBeLessThanOrEqual(30000);
    expect(layout.width).toBe(Math.floor(900 * layout.scale));
    expect(layout.parts[0][0]).toBe(0);
    expect(layout.parts[layout.parts.length - 1][1]).toBe(100000);
    for (let i = 1; i < layout.parts.length; i++)
      expect(layout.parts[i][0]).toBe(layout.parts[i - 1][1]);
  });

  it("never cuts through a protected text or logo interval", () => {
    const layout = longImageLayout(3000, [[1990, 2030]]);
    const cuts = layout.parts.slice(0, -1).map(([, b]) => b);
    expect(cuts.length).toBeGreaterThan(0);
    for (const cut of cuts) expect(cut <= 1990 || cut >= 2030).toBe(true);
  });

  it("rejects content too long for one readable image", () => {
    expect(() => longImageLayout(400000, [])).toThrow("过长");
  });
  it("keeps a large diagram whole instead of failing or cutting it", () => {
    const parts = planLongSlices(3000, [[1900, 2600]]);
    expect(parts).toEqual([
      [0, 1900],
      [1900, 3000],
    ]);
    for (const [a, b] of parts.slice(0, -1)) expect(b).not.toBe(2000);
  });
  it("merges overlapping protected intervals and allows cutting only huge ones", () => {
    const parts = planLongSlices(9000, [
      [100, 300],
      [200, 500],
      [0, 7000],
    ]);
    expect(parts[0]).toEqual([0, 2000]);
    expect(parts[parts.length - 1][1]).toBe(9000);
    for (let i = 1; i < parts.length; i++)
      expect(parts[i][0]).toBe(parts[i - 1][1]);
  });
});

describe("single long PNG rendering", () => {
  it("cancels a pending renderer immediately, removes the iframe and frees a late canvas", async () => {
    const fakeDoc = {
      body: {
        style: {},
        scrollHeight: 100,
        getBoundingClientRect: () => ({ bottom: 64 }),
      },
      documentElement: { style: {} },
      createTreeWalker: () => ({ nextNode: () => null }),
      querySelectorAll: () => [],
    };
    const append = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const result = append(node);
      if (node instanceof HTMLIFrameElement) {
        Object.defineProperty(node, "contentDocument", {
          value: fakeDoc,
          configurable: true,
        });
        node.onload?.(new Event("load"));
      }
      return result;
    });
    const target = document.createElement("canvas");
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      // Only intercept canvas creation; iframe is still a real DOM element.
      return tag === "canvas" ? target : create(tag);
    }) as typeof document.createElement);
    function create(tag: string) {
      return document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    }
    vi.spyOn(target, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    let finish!: (page: HTMLCanvasElement) => void;
    const render = vi.fn(
      () =>
        new Promise<HTMLCanvasElement>((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal("html2canvas", render);
    const controller = new AbortController();
    const rendering = pngFile(
      { title: "t", meta: "m", ms: [] },
      () => {},
      controller.signal,
    );
    const rejected = expect(rendering).rejects.toThrow("cancelled");
    await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
    expect(document.querySelector("iframe")).not.toBeNull();
    controller.abort(new Error("cancelled"));
    await rejected;
    expect(document.querySelector("iframe")).toBeNull();
    expect(target.width).toBe(0);
    expect(target.height).toBe(0);
    const late = create("canvas") as HTMLCanvasElement;
    late.width = 1800;
    late.height = 200;
    finish(late);
    await Promise.resolve();
    expect(late.width).toBe(0);
    expect(late.height).toBe(0);
  });
  it("draws every slice into one canvas and returns one PNG", async () => {
    const total = 3000;
    const contexts: Array<{
      width: number;
      height: number;
      fillRect: ReturnType<typeof vi.fn>;
      drawImage: ReturnType<typeof vi.fn>;
    }> = [];
    const fakeDoc = {
      body: {
        style: {} as CSSStyleDeclaration,
        scrollHeight: total,
        getBoundingClientRect: () => ({ bottom: total - 36 }),
      },
      documentElement: { style: {} as CSSStyleDeclaration },
      createTreeWalker: () => ({ nextNode: () => null }),
      createRange: () => ({
        selectNodeContents: () => {},
        getClientRects: () => [],
      }),
      querySelectorAll: () => [],
    };
    const append = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const result = append(node);
      if (node instanceof HTMLIFrameElement) {
        Object.defineProperty(node, "contentDocument", {
          value: fakeDoc,
          configurable: true,
        });
        node.onload?.(new Event("load"));
      }
      return result;
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function (this: HTMLCanvasElement) {
        const ctx = {
          width: this.width,
          height: this.height,
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        };
        contexts.push(ctx);
        return ctx as unknown as CanvasRenderingContext2D;
      },
    );
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation(function (callback) {
        callback(new Blob(["png"], { type: "image/png" }));
      });
    const render = vi.fn(
      async (
        _node: HTMLElement,
        options: { width: number; height: number; scale: number },
      ) => ({
        width: Math.floor(options.width * options.scale),
        height: Math.floor(options.height * options.scale),
        getContext: () => ({
          getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
        }),
      }),
    );
    vi.stubGlobal("html2canvas", render);
    const progress = vi.fn();
    const blobs = await pngFiles(
      { title: "t", meta: "m", ms: [] },
      () => {},
      new AbortController().signal,
      progress,
    );
    expect(blobs).toHaveLength(1);
    expect(blobs[0]).toBeInstanceOf(Blob);
    expect(render).toHaveBeenCalledTimes(2);
    expect(render.mock.calls.map((call) => call[1].height)).toEqual([
      2000, 1000,
    ]);
    expect(
      render.mock.calls.every(
        (call) => call[1].scale === 2 && call[1].width === 900,
      ),
    ).toBe(true);
    expect(progress.mock.calls).toEqual([
      [1, 2],
      [2, 2],
    ]);
    const finalCtx = contexts[0];
    expect(finalCtx.width).toBe(1800);
    expect(finalCtx.height).toBe(6096);
    expect(finalCtx.fillRect).toHaveBeenCalledWith(0, 0, 1800, 6096);
    expect(finalCtx.drawImage).toHaveBeenCalledTimes(2);
    expect(finalCtx.drawImage.mock.calls.map((call) => call[2])).toEqual([
      48, 4048,
    ]);
    expect(toBlob).toHaveBeenCalledTimes(1);
  });
});
