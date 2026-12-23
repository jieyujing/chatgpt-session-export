declare const html2canvas: (
  node: HTMLElement,
  options: Record<string, unknown>,
) => Promise<HTMLCanvasElement>;
import { htmlFile } from "./document";
import type { ExportDocument } from "../domain/model";
import { throwIfAborted, withTimeout, abortable } from "../domain/operations";
const enc = new TextEncoder(),
  doc = document;
const pngWidth = 900,
  pngScale = 2,
  pngMaxHeight = 30000,
  pngPadding = 48,
  pngMinScale = 0.1,
  pngSliceHeight = 2000,
  pngMaxSliceHeight = 6000;
function planLongSlices(
  total: number,
  intervals: [number, number][],
): [number, number][] {
  if (!Number.isFinite(total) || total <= 0) throw Error("无效图片尺寸。");
  const merged: [number, number][] = [];
  for (const [a0, b0] of [...intervals]
    .map(
      ([a, b]) =>
        [Math.max(0, Math.min(total, a)), Math.max(0, Math.min(total, b))] as [
          number,
          number,
        ],
    )
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && a0 <= last[1]) last[1] = Math.max(last[1], b0);
    else merged.push([a0, b0]);
  }
  const parts: [number, number][] = [];
  let start = 0;
  while (start < total) {
    let end = Math.min(total, start + pngSliceHeight);
    if (end < total) {
      for (const [a, b] of merged) {
        if (a < end && b > end) {
          if (b - a <= pngMaxSliceHeight) {
            end = a > start + 10 ? a : Math.min(total, b);
          }
          break;
        }
      }
    }
    if (end <= start) end = Math.min(total, start + pngSliceHeight);
    parts.push([start, end]);
    start = end;
  }
  return parts;
}
function longImageLayout(total: number, intervals: [number, number][]) {
  if (!Number.isFinite(total) || total <= 0) throw Error("无法计算图片高度。");
  const parts = planLongSlices(total, intervals);
  const scale = Math.min(pngScale, (pngMaxHeight - pngPadding * 2) / total);
  if (scale < pngMinScale)
    throw Error("会话内容过长，无法生成单张 PNG 长图，请改用 HTML 或 PDF。");
  const heights = parts.map(([a, b]) => Math.floor((b - a) * scale));
  const width = Math.floor(pngWidth * scale);
  const height = pngPadding * 2 + heights.reduce((a, b) => a + b, 0);
  if (width < 1 || heights.some((h) => h < 1) || height > pngMaxHeight)
    throw Error("图片尺寸异常。");
  return { parts, heights, scale, width, height };
}
async function pngFile(
  out: ExportDocument,
  check: () => void,
  signal: AbortSignal,
  progress: (slice: number, total: number) => void = () => {},
): Promise<Blob> {
  if (typeof html2canvas !== "function") throw Error("图片渲染依赖不可用");
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", "allow-same-origin");
  f.style.cssText =
    "position:fixed;left:-10000px;top:0;width:900px;height:1400px;border:0;pointer-events:none";
  const ready = new Promise((ok, fail) => {
    f.onload = ok;
    f.onerror = fail;
  });
  f.srcdoc = htmlFile(out);
  document.body.appendChild(f);
  let target: HTMLCanvasElement | undefined;
  try {
    await withTimeout((s) => abortable(ready, s), signal);
    const d = f.contentDocument;
    if (!d || !d.body) throw Error("无法创建图片渲染页面");
    if (d.fonts) await withTimeout((s) => abortable(d.fonts.ready, s), signal);
    const intervals: [number, number][] = [],
      add = (r: DOMRect) => {
        if (r.width > 0 && r.height > 0) {
          if (r.left < 0 || r.right > 901)
            throw Error("内容超出图片宽度，请改用 HTML 或 PDF");
          intervals.push([Math.floor(r.top) - 2, Math.ceil(r.bottom) + 2]);
        }
      };
    const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue?.trim()) continue;
      const range = d.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) add(r);
    }
    for (const m of d.querySelectorAll("math, svg, hr"))
      add(m.getBoundingClientRect());
    const total = Math.ceil(
      Math.max(d.body.getBoundingClientRect().bottom + 36, d.body.scrollHeight),
    );
    const { parts, heights, scale, width, height } = longImageLayout(
      total,
      intervals,
    );
    d.documentElement.style.overflow = "hidden";
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    target = c;
    const ctx = c.getContext("2d");
    if (!ctx) throw Error("无法创建图片画布");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    let y = pngPadding;
    for (let i = 0; i < parts.length; i++) {
      const [a, b] = parts[i];
      check();
      throwIfAborted(signal);
      progress(i + 1, parts.length);
      const h = b - a;
      f.style.height = h + "px";
      d.documentElement.style.height = h + "px";
      d.body.style.transform = "translateY(-" + a + "px)";
      const rendering = html2canvas(d.documentElement, {
        foreignObjectRendering: true,
        backgroundColor: "#fff",
        x: 0,
        y: 0,
        width: pngWidth,
        height: h,
        windowWidth: pngWidth,
        windowHeight: h,
        scrollX: 0,
        scrollY: 0,
        scale,
        logging: false,
      });
      // html2canvas itself is not cancellable. Stop waiting immediately and free a
      // late canvas when it arrives, so cancelled work cannot leak or be downloaded.
      void rendering.then(
        (page) => {
          if (signal.aborted) page.width = page.height = 0;
        },
        () => {},
      );
      const page = await abortable(rendering, signal);
      throwIfAborted(signal);
      if (page.width !== width || page.height !== heights[i])
        throw Error("图片画布尺寸异常。");
      if (intervals.some(([t, z]) => t < b && z > a)) {
        const pctx = page.getContext("2d");
        if (!pctx) throw Error("无法读取图片画布");
        const p = pctx.getImageData(0, 0, page.width, page.height).data;
        let ink = false;
        for (let i = 0; i < p.length; i += 4)
          if (p[i] < 245 || p[i + 1] < 245 || p[i + 2] < 245) {
            ink = true;
            break;
          }
        if (!ink) throw Error("图片内容为空，已取消导出；请改用 HTML 或 PDF。");
      }
      ctx.drawImage(page, 0, y);
      y += page.height;
      page.width = page.height = 0;
    }
    if (y + pngPadding !== height) throw Error("图片拼接高度异常。");
    check();
    throwIfAborted(signal);
    const blob = await abortable(
      new Promise<Blob>((ok, no) =>
        c.toBlob((x) => (x ? ok(x) : no(Error("生成 PNG 失败"))), "image/png"),
      ),
      signal,
    );
    throwIfAborted(signal);
    if (blob.size > 256 * 1024 * 1024)
      throw Error("PNG 输出超过 256 MiB，请改用 HTML 或 PDF。");
    return blob;
  } finally {
    if (target) target.width = target.height = 0;
    f.remove();
  }
}
async function pngFiles(
  out: ExportDocument,
  check: () => void,
  signal: AbortSignal,
  progress: (slice: number, total: number) => void = () => {},
): Promise<Blob[]> {
  return [await pngFile(out, check, signal, progress)];
}
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
  return i;
});
function crc(a: Uint8Array) {
  let c = 0xffffffff;
  for (const b of a) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
async function zipFiles(files: Blob[], check: () => void): Promise<Blob> {
  if (files.length > 65535) throw Error("页数超出 ZIP 格式范围，请缩小选择。");
  let offset = 0;
  const data: BlobPart[] = [],
    dir: Uint8Array<ArrayBuffer>[] = [];
  const bytes = (
    n: number,
  ): [Uint8Array<ArrayBuffer>, DataView<ArrayBuffer>] => {
    const a = new Uint8Array(n);
    return [a, new DataView(a.buffer)];
  };
  for (let i = 0; i < files.length; i++) {
    check();
    const name = enc.encode(
        "page-" +
          String(i + 1).padStart(
            Math.max(3, String(files.length).length),
            "0",
          ) +
          ".png",
      ),
      blob = files[i],
      s = blob.size,
      sum = crc(new Uint8Array(await blob.arrayBuffer()));
    if (offset + s + 30 + name.length >= 0xffffffff)
      throw Error("ZIP 超过 4 GB，请缩小选择。");
    const [l, h] = bytes(30);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint32(14, sum, true);
    h.setUint32(18, s, true);
    h.setUint32(22, s, true);
    h.setUint16(26, name.length, true);
    const [c, d] = bytes(46);
    d.setUint32(0, 0x02014b50, true);
    d.setUint16(4, 20, true);
    d.setUint16(6, 20, true);
    d.setUint32(16, sum, true);
    d.setUint32(20, s, true);
    d.setUint32(24, s, true);
    d.setUint16(28, name.length, true);
    d.setUint32(42, offset, true);
    data.push(l, name, blob);
    dir.push(c, name);
    offset += 30 + name.length + s;
  }
  const [last, e] = bytes(22);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(
    12,
    dir.reduce((a, b) => a + b.length, 0),
    true,
  );
  e.setUint32(16, offset, true);
  check();
  return new Blob([...data, ...dir, last], { type: "application/zip" });
}
function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob),
    a = doc.createElement("a");
  a.href = url;
  a.download = name;
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
function print(out: ExportDocument, name = out.title): void {
  // Separate document; no DOM cloning or page chrome, and no script/content network.
  const w = window.open("about:blank", "_blank");
  if (!w) throw Error("浏览器阻止了打印页，请允许弹窗后重试。");
  try {
    w.opener = null;
    w.document.open();
    w.document.write(htmlFile(out));
    w.document.close();
    w.document.title = name;
    w.focus();
    w.print();
  } catch (e) {
    w.close();
    throw e;
  }
}

export {
  pngFile,
  pngFiles,
  zipFiles,
  download,
  print,
  longImageLayout,
  planLongSlices,
};
