import { expandStaticTemplates } from "./staticTemplates";

interface RawMessage {
  content?: { parts?: unknown };
  metadata?: { genui_components?: unknown };
}
interface Citation {
  type?: string;
  start_index: number;
  end_index: number;
  safe_urls?: { url: string }[];
}

function rawForOriginal(m: RawMessage) {
  const p = m.content?.parts;
  let s = Array.isArray(p)
    ? p
        .map((x) => (typeof x === "string" ? x : "[附件或非文本内容未导出]"))
        .join("\n\n")
    : "[非文本内容未导出]";
  if (!Array.isArray(p) || p.length !== 1 || typeof p[0] !== "string") return s;
  const cs = Array.isArray(m.metadata?.genui_components)
    ? (m.metadata.genui_components as Citation[])
    : [];
  let end = s.length;
  for (const c of cs
    .filter((x) => x?.type === "cite")
    .sort((a, b) => b.start_index - a.start_index)) {
    const a = c.start_index,
      b = c.end_index;
    if (
      !Number.isInteger(a) ||
      !Number.isInteger(b) ||
      a < 0 ||
      b > end ||
      b <= a
    )
      continue;
    const tag = s.slice(a, b);
    if (!/^<Cite\b[^>]*\/>$/.test(tag)) continue;
    const links = [];
    for (const v of Array.isArray(c.safe_urls) ? c.safe_urls : []) {
      try {
        const u = new URL(v.url);
        if (
          (u.protocol === "https:" || u.protocol === "http:") &&
          !u.username &&
          !u.password
        )
          links.push(
            "[来源" +
              (links.length + 1) +
              "](<" +
              u.href.replace(/</g, "%3C").replace(/>/g, "%3E") +
              ">)",
          );
      } catch {}
    }
    if (links.length) {
      s = s.slice(0, a) + links.join(" ") + s.slice(b);
      end = a;
    }
  }
  return s;
}
function convertCodeBlocks(s: string) {
  const lines = s.split("\n");
  let fence = null,
    out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      out.push(line);
      const close = line.match(/^ {0,3}(`+|~+)\s*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length)
        fence = null;
      continue;
    }
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) {
      fence = f[1];
      out.push(line);
      continue;
    }
    const start = line.match(/^<CodeBlock\b([^>]*)>\s*$/);
    if (!start) {
      out.push(line);
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !/^<\/CodeBlock>\s*$/.test(lines[j])) j++;
    if (j === lines.length) {
      out.push(line);
      continue;
    }
    const code = lines.slice(i + 1, j);
    const lang =
      (start[1].match(/\blanguage=["']([a-z0-9_+.-]+)["']/i) || [])[1] || "";
    // Some generated answers wrap rich layout declarations in CodeBlock. Only
    // unlabelled blocks with explicit declarative markup are layout, not code.
    const rich = !lang && looksLikeGeneratedLayout(code);
    if (rich) {
      const richText = code.join("\n").trim();
      const titleStart = richText.search(/^\s*<title\b/i);
      const closeTitle =
        titleStart >= 0 ? richText.indexOf("</title>", titleStart) : -1;
      let badgeAt = j + 1;
      while (badgeAt < lines.length && !lines[badgeAt].trim()) badgeAt++;
      const badgeLine =
        badgeAt < lines.length &&
        /^ {0,3}<badge\b[^>]*>[\s\S]*?<\/badge>\s*$/i.test(
          lines[badgeAt].trim(),
        )
          ? lines[badgeAt].trim()
          : "";
      if (closeTitle > titleStart && badgeLine) {
        const afterTitle = closeTitle + "</title>".length;
        const heading = richText.slice(0, afterTitle);
        const description = richText.slice(afterTitle).trim();
        out.push("", "<showcase>", heading);
        if (description) out.push(`<text>${description}</text>`);
        out.push(badgeLine, "</showcase>", "");
        i = badgeAt;
      } else if (/^\s*<card\b/i.test(richText)) {
        out.push("", ...code, "");
        i = j;
      } else if (isTextLayout(code)) {
        const rows = code
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => `<text>${line}</text>`);
        out.push("", "<card>", "<stack>", ...rows, "</stack>", "</card>", "");
        i = j;
      } else {
        out.push("", "<card>", ...code, "</card>", "");
        i = j;
      }
      continue;
    }
    const max = code.join("\n").match(/`+/g) || [];
    const ticks = "`".repeat(Math.max(3, ...max.map((x) => x.length + 1)));
    out.push(ticks + lang, ...code, ticks);
    i = j;
  }
  return out.join("\n");
}
function isTextLayout(lines: string[]): boolean {
  const meaningful = lines.map((line) => line.trim()).filter(Boolean);
  return (
    meaningful.length >= 2 &&
    meaningful.every((line) => /^\*\*[^*\n]+\*\*(?:[：:].*)?$/.test(line))
  );
}
function looksLikeGeneratedLayout(lines: string[]): boolean {
  const text = lines.join("\n").trim();
  if (!text) return false;
  // Markup declarations emitted for rich cards, not arbitrary HTML examples.
  if (
    /<\/?(?:caption|badge|icon|card|grid|grid-item|spacer|box|row|col|column|stack)\b[^>]*>/i.test(
      text,
    ) ||
    /<title\s+[^>]*(?:size|color|tabularNums)\s*=/i.test(text) ||
    /<Link\s+url=["'][^"']+["']\s+title=["'][^"']*["']\s*\/>/i.test(text)
  )
    return true;
  // A pair of purely emphasised label lines is rich text, not source code.
  return isTextLayout(lines);
}
function convertLists(s: string) {
  const lines = s.split("\n"),
    out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      out.push(line);
      const c = line.match(/^ {0,3}(`+|~+)\s*$/);
      if (c && c[1][0] === fence[0] && c[1].length >= fence.length)
        fence = null;
      continue;
    }
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (f) {
      fence = f[1];
      out.push(line);
      continue;
    }
    const start = line.match(/^ {0,3}<list\b([^>]*)>\s*$/i);
    if (!start) {
      out.push(line);
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !/^ {0,3}<\/list>\s*$/i.test(lines[j])) j++;
    if (j === lines.length) {
      out.push(line);
      continue;
    }
    let items: string[][] = [],
      curr: string[] | null = null,
      ok = true;
    for (let k = i + 1; k < j; k++) {
      const v = lines[k];
      if (/^\s*<list-item>\s*$/i.test(v)) {
        if (curr) {
          ok = false;
          break;
        }
        curr = [];
      } else if (/^\s*<\/list-item>\s*$/i.test(v)) {
        if (!curr) {
          ok = false;
          break;
        }
        items.push(curr);
        curr = null;
      } else if (curr) {
        if (/^\s*(?:<list\b|<\/?list-item\b|`{3,}|~{3,})/i.test(v)) {
          ok = false;
          break;
        }
        curr.push(v);
      } else if (v.trim()) {
        ok = false;
        break;
      }
    }
    if (curr || !items.length || items.some((x) => !x.some((y) => y.trim())))
      ok = false;
    if (!ok) {
      out.push(line);
      continue;
    }
    const numbered = /\bmarker\s*=\s*["']number["']/i.test(start[1]);
    out.push("");
    items.forEach((body, idx) => {
      while (body.length && !body[0].trim()) body.shift();
      while (body.length && !body[body.length - 1].trim()) body.pop();
      const indent = Math.min(
        ...body
          .filter((x) => x.trim())
          .map((x) => (x.match(/^[ \t]*/) || [""])[0].length),
      );
      const b = body.map((x) => (x.trim() ? x.slice(indent) : ""));
      const marker = numbered ? idx + 1 + ". " : "- ";
      out.push(
        marker + b[0],
        ...b.slice(1).map((x) => (x ? " ".repeat(marker.length) + x : "")),
        "",
      );
    });
    i = j;
  }
  return out.join("\n");
}
function convertLinks(s: string) {
  let fence = "";
  return s
    .split("\n")
    .map((line) => {
      const f = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fence) {
        if (
          f &&
          f[1][0] === fence[0] &&
          f[1].length >= fence.length &&
          /^\s*$/.test(f[2])
        )
          fence = "";
        return line;
      }
      if (f) {
        fence = f[1];
        return line;
      }
      if (
        /^(?: {4}|\t)/.test(line) ||
        line.includes("`") ||
        line.includes("\\<Link")
      )
        return line;
      return line.replace(
        /<Link\s+url="([^"\r\n]+)"\s+title="([^"\r\n]*)"\s*\/>/g,
        (full: string, href: string, title: string) => {
          try {
            const u = new URL(href);
            if (!/^https?:$/.test(u.protocol) || u.username || u.password)
              return full;
            const label = Array.from(title || href, (c) =>
              "\\[]*_".includes(c) ? "\\" + c : c,
            ).join("");
            return (
              "[" +
              label +
              "](<" +
              u.href.replace(/</g, "%3C").replace(/>/g, "%3E") +
              ">)"
            );
          } catch (_) {
            return full;
          }
        },
      );
    })
    .join("\n");
}
function rawFor(m: RawMessage) {
  return convertLinks(convertLists(convertCodeBlocks(rawForOriginal(m))));
}
function cleanBoxes(s: string) {
  const a = s.split("\n"),
    out = [];
  let fence = null;
  for (let i = 0; i < a.length; i++) {
    const fm = a[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fm) {
      const c = fm[1];
      if (!fence) fence = c;
      else if (
        c[0] === fence[0] &&
        c.length >= fence.length &&
        /^\s*$/.test(fm[2])
      )
        fence = null;
      out.push(a[i]);
      continue;
    }
    if (fence || !/^ {0,3}<box\b[^>]*>\s*$/.test(a[i])) {
      out.push(a[i]);
      continue;
    }
    let stack = [],
      buf = [],
      ok = true,
      j = i;
    for (; j < a.length; j++) {
      const t = a[j].trim(),
        op = t.match(/^<(box|row)\b[^>]*>$/),
        cl = t.match(/^<\/(box|row)>$/),
        tx = t.match(/^<text\b[^>]*>([^<]*)<\/text>$/);
      if (op) {
        stack.push(op[1]);
        continue;
      }
      if (cl) {
        if (stack.pop() !== cl[1]) {
          ok = false;
          break;
        }
        if (!stack.length) break;
        continue;
      }
      if (tx) {
        buf.push(tx[1]);
        continue;
      }
      if (/^<icon\b[^>]*name=["']arrow-down["'][^>]*\/>$/.test(t)) {
        buf.push("↓");
        continue;
      }
      if (
        /^<icon\b[^>]*name=["'](?:chart-line|calendar-days|activity)["'][^>]*\/>$/.test(
          t,
        )
      )
        continue;
      if (/^<divider\s+color=["']subtle["']\s*\/>$/.test(t)) {
        buf.push("");
        continue;
      }
      if (!t || /^\*\*[^<]+\*\*$/.test(t)) {
        buf.push(t);
        continue;
      }
      ok = false;
      break;
    }
    if (ok && !stack.length && j < a.length) {
      out.push(buf.join("\n"));
      i = j;
    } else out.push(a[i]);
  }
  return out.join("\n");
}
const iconGlyphs: Record<string, string> = {
  "arrow-down": "↓",
  "arrow-up": "↑",
  "arrow-left": "←",
  "arrow-right": "→",
  "chevron-down": "⌄",
  "chevron-up": "⌃",
  "chevron-left": "‹",
  "chevron-right": "›",
};
interface TagInfo {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  end: number;
}
function readTag(s: string, i: number): TagInfo | null {
  if (s[i] !== "<") return null;
  let j = i + 1;
  if (s[j] === "/") j++;
  const start = j;
  while (j < s.length && /[A-Za-z0-9:-]/.test(s[j])) j++;
  if (j === start) return null;
  const name = s.slice(start, j).toLowerCase();
  let quote = "";
  let braces = 0;
  for (; j < s.length; j++) {
    const c = s[j];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") braces++;
    else if (c === "}" && braces > 0) braces--;
    else if (c === ">" && braces === 0) {
      const raw = s.slice(i, j + 1);
      return {
        name,
        closing: s[i + 1] === "/",
        selfClosing: /\/\s*>$/.test(raw),
        end: j + 1,
      };
    } else if (c === "<" && braces === 0) return null;
  }
  return null;
}
function cleanComponents(s: string) {
  let out = "",
    i = 0,
    fence: string | null = null,
    svgDepth = 0;
  while (i < s.length) {
    const lineStart = i === 0 || s[i - 1] === "\n";
    if (lineStart) {
      const nl = s.indexOf("\n", i);
      const line = s.slice(i, nl === -1 ? s.length : nl);
      if (fence) {
        out += line + (nl === -1 ? "" : "\n");
        const close = line.match(/^ {0,3}(`+|~+)\s*$/);
        if (
          close &&
          close[1][0] === fence[0] &&
          close[1].length >= fence.length
        )
          fence = null;
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
      const open = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (open) {
        fence = open[1];
        out += line + (nl === -1 ? "" : "\n");
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
      if (/^(?: {4}|\t)/.test(line)) {
        out += line + (nl === -1 ? "" : "\n");
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
    }
    if (s[i] === "`") {
      let ticks = 0;
      while (s[i + ticks] === "`") ticks++;
      let j = i + ticks;
      while (j < s.length) {
        if (s[j] !== "`") {
          j++;
          continue;
        }
        let close = 0;
        while (s[j + close] === "`") close++;
        if (close === ticks) break;
        j += close;
      }
      const end = j < s.length ? j + ticks : i + ticks;
      out += s.slice(i, end);
      i = end;
      continue;
    }
    if (s[i] === "<") {
      const tag = readTag(s, i);
      if (tag) {
        if (tag.name === "svg" && !tag.closing) {
          const block = readComponentBlock(s, i, tag);
          if (block) {
            let expanded: string | null = null;
            try {
              expanded = expandStaticTemplates(block.raw);
            } catch {
              out += "\n[图示包含无法静态展开的模板，未导出]\n";
              i = block.end;
              continue;
            }
            if (expanded !== block.raw) {
              out += "\n" + cleanComponents(expanded) + "\n";
              i = block.end;
              continue;
            }
          }
        }
        if (tag.name === "svg") {
          if (tag.closing) svgDepth = Math.max(0, svgDepth - 1);
          else if (!tag.selfClosing) svgDepth++;
          out += "\n";
          i = tag.end;
          continue;
        }
        if (svgDepth > 0) {
          if (tag.name === "style" && !tag.closing && !tag.selfClosing) {
            const rest = s.slice(tag.end);
            const close = /<\/style\s*>/i.exec(rest);
            i = close ? tag.end + close.index + close[0].length : s.length;
            continue;
          }
          if (
            tag.name === "text" ||
            tag.name === "title" ||
            tag.name === "desc"
          ) {
            if (tag.closing) out += "\n";
          } else if (tag.name === "tspan") {
            if (tag.closing) out += " ";
          }
          i = tag.end;
          continue;
        }
        if (
          [
            "card",
            "box",
            "row",
            "col",
            "column",
            "stack",
            "list",
            "list-item",
            "grid",
            "grid-item",
            "button",
            "showcase",
          ].includes(tag.name)
        ) {
          out += "\n";
          i = tag.end;
          continue;
        } else if (tag.name === "spacer") {
          out += " ";
          i = tag.end;
          continue;
        } else if (tag.name === "divider" || tag.name === "br") {
          out += "\n";
          i = tag.end;
          continue;
        } else if (
          ["badge", "icon", "text", "caption", "title"].includes(tag.name)
        ) {
          if (tag.closing && (tag.name === "text" || tag.name === "caption"))
            out += "\n";
          i = tag.end;
          continue;
        }
      }
    }
    out += s[i++];
  }
  return out;
}
const svgAttrMap: Record<string, string> = {
  fillOpacity: "fill-opacity",
  fillRule: "fill-rule",
  strokeWidth: "stroke-width",
  strokeLinecap: "stroke-linecap",
  strokeLinejoin: "stroke-linejoin",
  strokeMiterlimit: "stroke-miterlimit",
  strokeDasharray: "stroke-dasharray",
  strokeDashoffset: "stroke-dashoffset",
  strokeOpacity: "stroke-opacity",
  fontSize: "font-size",
  fontFamily: "font-family",
  fontWeight: "font-weight",
  fontStyle: "font-style",
  textAnchor: "text-anchor",
  dominantBaseline: "dominant-baseline",
  alignmentBaseline: "alignment-baseline",
  letterSpacing: "letter-spacing",
  wordSpacing: "word-spacing",
  baselineShift: "baseline-shift",
  stopColor: "stop-color",
  stopOpacity: "stop-opacity",
  clipPath: "clip-path",
  clipRule: "clip-rule",
  colorInterpolation: "color-interpolation",
  colorInterpolationFilters: "color-interpolation-filters",
  floodColor: "flood-color",
  floodOpacity: "flood-opacity",
  lightingColor: "lighting-color",
  markerStart: "marker-start",
  markerMid: "marker-mid",
  markerEnd: "marker-end",
  vectorEffect: "vector-effect",
  paintOrder: "paint-order",
  shapeRendering: "shape-rendering",
  textRendering: "text-rendering",
  imageRendering: "image-rendering",
  pointerEvents: "pointer-events",
  xlinkHref: "xlink:href",
  xmlSpace: "xml:space",
  className: "class",
  tabIndex: "tabindex",
  xChannelSelector: "x-channel-selector",
  yChannelSelector: "y-channel-selector",
  markerWidth: "markerWidth",
  markerHeight: "markerHeight",
  markerUnits: "markerUnits",
  refX: "refX",
  refY: "refY",
  gradientUnits: "gradientUnits",
  gradientTransform: "gradientTransform",
  patternUnits: "patternUnits",
  patternContentUnits: "patternContentUnits",
  patternTransform: "patternTransform",
  clipPathUnits: "clipPathUnits",
  maskUnits: "maskUnits",
  maskContentUnits: "maskContentUnits",
  filterUnits: "filterUnits",
  primitiveUnits: "primitiveUnits",
  spreadMethod: "spreadMethod",
  stdDeviation: "stdDeviation",
  baseFrequency: "baseFrequency",
  numOctaves: "numOctaves",
  stitchTiles: "stitchTiles",
  surfaceScale: "surfaceScale",
  specularConstant: "specularConstant",
  specularExponent: "specularExponent",
  limitingConeAngle: "limitingConeAngle",
  pointsAtX: "pointsAtX",
  pointsAtY: "pointsAtY",
  pointsAtZ: "pointsAtZ",
  kernelUnitLength: "kernelUnitLength",
  tableValues: "tableValues",
  startOffset: "startOffset",
  textLength: "textLength",
  lengthAdjust: "lengthAdjust",
  preserveAspectRatio: "preserveAspectRatio",
};
const escAttr = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c,
  );
interface AttrToken {
  name: string;
  value: string | null;
  expression: boolean;
}
function parseTagAttributes(body: string): AttrToken[] {
  const attrs: AttrToken[] = [];
  let i = 0;
  while (i < body.length) {
    while (i < body.length && /[\s/]/.test(body[i])) i++;
    if (i >= body.length) break;
    const start = i;
    while (i < body.length && !/[\s=/>]/.test(body[i])) i++;
    if (i === start) {
      i++;
      continue;
    }
    const name = body.slice(start, i);
    while (i < body.length && /\s/.test(body[i])) i++;
    if (body[i] !== "=") {
      attrs.push({ name, value: null, expression: false });
      continue;
    }
    i++;
    while (i < body.length && /\s/.test(body[i])) i++;
    if (i >= body.length) {
      attrs.push({ name, value: "", expression: false });
      break;
    }
    const c = body[i];
    if (c === '"' || c === "'") {
      i++;
      const valueStart = i;
      while (i < body.length && body[i] !== c) {
        if (body[i] === "\\" && i + 1 < body.length) i++;
        i++;
      }
      attrs.push({
        name,
        value: body.slice(valueStart, i),
        expression: false,
      });
      if (body[i] === c) i++;
    } else if (c === "{") {
      let depth = 0,
        quote = "";
      const valueStart = i + 1;
      for (; i < body.length; i++) {
        const ch = body[i];
        if (quote) {
          if (ch === quote) quote = "";
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
          quote = ch;
          continue;
        }
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
      }
      attrs.push({
        name,
        value: body.slice(valueStart, Math.max(valueStart, i - 1)),
        expression: true,
      });
    } else {
      const valueStart = i;
      while (i < body.length && !/\s/.test(body[i])) i++;
      attrs.push({
        name,
        value: body.slice(valueStart, i),
        expression: false,
      });
    }
  }
  return attrs;
}
function splitTopLevel(s: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0,
    quote = "",
    parens = 0,
    brackets = 0,
    braces = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "(") parens++;
    else if (c === ")") parens = Math.max(0, parens - 1);
    else if (c === "[") brackets++;
    else if (c === "]") brackets = Math.max(0, brackets - 1);
    else if (c === "{") braces++;
    else if (c === "}") braces = Math.max(0, braces - 1);
    else if (
      c === separator &&
      parens === 0 &&
      brackets === 0 &&
      braces === 0
    ) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}
function unquoteExpression(expr: string): string {
  const s = expr.trim();
  if (s.length >= 2) {
    const first = s[0],
      last = s[s.length - 1];
    if (
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === "`" && last === "`")
    )
      return s.slice(1, -1);
  }
  return s;
}
const cssLengthProperties = new Set(
  (
    "font-size stroke-width stroke-dashoffset stroke-miterlimit letter-spacing word-spacing width height min-width max-width min-height max-height " +
    "margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left gap row-gap column-gap " +
    "top right bottom left inset border-radius border-width outline-width border-top-width border-right-width border-bottom-width border-left-width " +
    "border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius"
  ).split(" "),
);
function styleExpressionToCss(expr: string): string {
  const s = expr.trim();
  if (!s) return "";
  if (s.startsWith('"') || s.startsWith("'") || s.startsWith("`"))
    return unquoteExpression(s);
  if (!s.startsWith("{") || !s.endsWith("}")) return unquoteExpression(s);
  const declarations: string[] = [];
  for (const part of splitTopLevel(s.slice(1, -1), ",")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const key = unquoteExpression(part.slice(0, colon)).trim();
    if (!key || /[{}\[\]]/.test(key)) continue;
    const prop = key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    let value = unquoteExpression(part.slice(colon + 1));
    if (!value || value === "undefined" || value === "null") continue;
    if (/^-?\d+(?:\.\d+)?$/.test(value) && cssLengthProperties.has(prop))
      value += "px";
    declarations.push(prop + ":" + value);
  }
  return declarations.join(";");
}
function normalizeSvgTag(raw: string, tag: TagInfo): string {
  if (tag.closing) return "</" + tag.name + ">";
  const body = raw.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, "");
  let out = "<" + tag.name;
  for (const attr of parseTagAttributes(body)) {
    const name = svgAttrMap[attr.name] || attr.name;
    if (attr.value === null) {
      out += " " + name;
      continue;
    }
    let value = attr.value;
    if (attr.expression) {
      if (name === "style") {
        value = styleExpressionToCss(value);
        if (!value) continue;
      } else {
        value = unquoteExpression(value);
        if (!value || value === "undefined" || value === "null") continue;
      }
    }
    out += " " + name + '="' + escAttr(value) + '"';
  }
  return out + (tag.selfClosing ? " />" : ">");
}
function componentMarkup(raw: string): string {
  let out = "",
    i = 0,
    svgDepth = 0;
  while (i < raw.length) {
    if (raw[i] !== "<") {
      out += raw[i++];
      continue;
    }
    // Autolink destinations from convertLinks (`](<https://…>)`) are text,
    // not component tags. Keep them as entity-encoded text until inline parsing.
    if (
      raw[i - 1] === "(" &&
      (raw.startsWith("<http://", i) || raw.startsWith("<https://", i))
    ) {
      const end = raw.indexOf(">", i);
      if (end > i) {
        out += "&lt;" + raw.slice(i + 1, end) + "&gt;";
        i = end + 1;
        continue;
      }
    }
    const tag = readTag(raw, i);
    if (!tag) {
      out += raw[i++];
      continue;
    }
    const rawTag = raw.slice(i, tag.end);
    const name = tag.name;
    if (name === "svg") {
      if (tag.closing) svgDepth = Math.max(0, svgDepth - 1);
      else if (!tag.selfClosing) svgDepth++;
      out += normalizeSvgTag(rawTag, tag);
      i = tag.end;
      continue;
    }
    if (name === "style" && !tag.closing && !tag.selfClosing) {
      const rest = raw.slice(tag.end);
      const close = /<\/style\s*>/i.exec(rest);
      const end = close ? tag.end + close.index + close[0].length : raw.length;
      out +=
        normalizeSvgTag(rawTag, tag) +
        raw.slice(tag.end, close ? tag.end + close.index : raw.length) +
        (close ? "</style>" : "");
      i = end;
      continue;
    }
    if (svgDepth > 0) {
      out += normalizeSvgTag(rawTag, tag);
      i = tag.end;
      continue;
    }
    if (name === "card") {
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? '<span class="genui-card"></span>'
          : '<span class="genui-card">';
      i = tag.end;
      continue;
    }
    if (name === "showcase") {
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? '<span class="genui-showcase"></span>'
          : '<span class="genui-showcase">';
      i = tag.end;
      continue;
    }
    if (name === "grid") {
      if (tag.closing) out += "</span>";
      else if (tag.selfClosing) out += '<span class="genui-grid"></span>';
      else {
        const attrs = parseTagAttributes(
          rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, ""),
        );
        const read = (key: string) => {
          const value = unquoteExpression(
            attrs.find((a) => a.name === key)?.value || "",
          );
          return value;
        };
        const columns = read("columns");
        const gap = read("gap");
        const vars = [
          /^[1-6]$/.test(columns) ? `--genui-columns:${columns}` : "",
          /^\d+(?:\.\d+)?$/.test(gap) && Number(gap) <= 8
            ? `--genui-gap:${gap}`
            : "",
        ].filter(Boolean);
        out +=
          '<span class="genui-grid"' +
          (vars.length ? ` style="${vars.join(";")}"` : "") +
          ">";
      }
      i = tag.end;
      continue;
    }
    if (name === "grid-item") {
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? '<span class="genui-grid-item"></span>'
          : '<span class="genui-grid-item">';
      i = tag.end;
      continue;
    }
    if (name === "title") {
      if (tag.closing) out += "</span>";
      else {
        const attrs = parseTagAttributes(
          rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, ""),
        );
        const read = (key: string) =>
          unquoteExpression(attrs.find((a) => a.name === key)?.value || "");
        const size = read("size");
        const color = read("color");
        const classes = ["genui-title"];
        if (/^(?:sm|md|lg|xl|2xl)$/.test(size))
          classes.push("genui-title--" + size);
        if (/^(?:success|warning|danger|info)$/.test(color))
          classes.push("genui-title--" + color);
        if (read("tabularNums") === "true") classes.push("genui-tabular");
        out +=
          '<span class="' +
          classes.join(" ") +
          '">' +
          (tag.selfClosing ? "</span>" : "");
      }
      i = tag.end;
      continue;
    }
    if (name === "button") {
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? '<span class="genui-button"></span>'
          : '<span class="genui-button">';
      i = tag.end;
      continue;
    }
    if (name === "spacer") {
      if (!tag.closing) out += '<span class="genui-spacer"></span>';
      i = tag.end;
      continue;
    }
    if (name === "br") {
      if (!tag.closing) out += "<br>";
      i = tag.end;
      continue;
    }
    if (
      ["box", "row", "col", "column", "stack", "list", "list-item"].includes(
        name,
      )
    ) {
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? '<span class="genui-' + name + '"></span>'
          : '<span class="genui-' + name + '">';
      i = tag.end;
      continue;
    }
    if (name === "text" || name === "caption") {
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? '<span class="genui-text"></span>'
          : '<span class="' +
            (name === "caption" ? "genui-caption" : "genui-text") +
            '">';
      i = tag.end;
      continue;
    }
    if (name === "badge") {
      const attrs = parseTagAttributes(
        rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, ""),
      );
      const color = unquoteExpression(
        attrs.find((a) => a.name === "color")?.value || "",
      );
      const tone = /^(?:success|warning|danger|info)$/.test(color)
        ? " genui-badge--" + color
        : "";
      out += tag.closing
        ? "</span>"
        : tag.selfClosing
          ? `<span class="genui-badge${tone}"></span>`
          : `<span class="genui-badge${tone}">`;
      i = tag.end;
      continue;
    }
    if (name === "icon") {
      if (!tag.closing && !tag.selfClosing) {
        const attrs = parseTagAttributes(
          rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, ""),
        );
        const iconName = unquoteExpression(
          attrs.find((a) => a.name === "name")?.value || "",
        );
        const glyph = iconGlyphs[iconName];
        if (glyph) out += '<span class="genui-icon">' + glyph + "</span>";
      }
      i = tag.end;
      continue;
    }
    if (name === "divider") {
      if (!tag.closing) out += "<br>";
      i = tag.end;
      continue;
    }
    if (name === "chart" || name === "asyncimagegroup") {
      if (!tag.closing)
        out +=
          '<span class="genui-placeholder">' +
          (name === "chart" ? "[图表未导出]" : "[图片未导出]") +
          "</span>";
      i = tag.end;
      continue;
    }
    out += rawTag;
    i = tag.end;
  }
  return out;
}
const droppedComponentTags = new Set(
  (
    "script iframe object embed link meta base form input button textarea select option video audio canvas img image " +
    "noscript template frame frameset applet animate set animatemotion animatetransform discard handler"
  ).split(" "),
);
const allowedComponentTags = new Set(
  (
    "span div p br strong em b i code pre ul ol li blockquote table thead tbody tfoot tr th td h1 h2 h3 h4 h5 h6 hr sub sup del s kbd a " +
    "svg g defs rect circle ellipse line polyline polygon path text tspan textpath title desc style lineargradient radialgradient stop " +
    "clippath mask pattern use symbol filter fedropshadow fegaussianblur feblend fecolormatrix fecomponenttransfer fecomposite " +
    "feconvolvematrix fediffuselighting fedisplacementmap fedistantlight feflood femerge femergenode femorphology feoffset " +
    "fepointlight fespecularlighting fespotlight fetile feturbulence marker foreignobject"
  ).split(" "),
);
function sanitizeCss(css: string): string {
  return css
    .replace(/@import[\s\S]*?(?:;|$)/gi, "")
    .replace(/expression\s*\(/gi, "(")
    .replace(/javascript\s*:/gi, "")
    .replace(/-moz-binding\s*:[^;]*;?/gi, "")
    .replace(/behavior\s*:[^;]*;?/gi, "")
    .replace(/url\s*\(\s*([^)]*)\)/gi, (full, inner: string) => {
      const value = inner.trim();
      return value.startsWith("#") ||
        value.startsWith('"#') ||
        value.startsWith("'#")
        ? full
        : "none";
    });
}
function sanitizeComponentTree(parent: Node): void {
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === 3) continue;
    if (node.nodeType !== 1) {
      node.remove();
      continue;
    }
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (droppedComponentTags.has(tag)) {
      el.remove();
      continue;
    }
    if (!allowedComponentTags.has(tag)) {
      sanitizeComponentTree(el);
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (
        name.startsWith("on") ||
        [
          "srcdoc",
          "formaction",
          "action",
          "src",
          "srcset",
          "poster",
          "data",
        ].includes(name)
      ) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "href" || name === "xlink:href") {
        const v = value.trim();
        if (!v.startsWith("#") && !(tag === "a" && /^https?:\/\//i.test(v)))
          el.removeAttribute(attr.name);
        continue;
      }
      if (name === "style") {
        const css = sanitizeCss(value);
        if (css.trim()) el.setAttribute(attr.name, css);
        else el.removeAttribute(attr.name);
        continue;
      }
      if (
        name === "class" ||
        name === "id" ||
        name === "role" ||
        name === "xmlns" ||
        name === "xmlns:xlink" ||
        name.startsWith("data-") ||
        name.startsWith("aria-")
      )
        continue;
      if (
        name.includes("{") ||
        name.includes("}") ||
        /javascript:/i.test(value) ||
        (/url\s*\(/i.test(value) && !/url\s*\(\s*['"]?#/i.test(value))
      ) {
        el.removeAttribute(attr.name);
        continue;
      }
    }
    if (tag === "a") {
      const href = el.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noreferrer noopener");
      }
    }
    if (tag === "style") el.textContent = sanitizeCss(el.textContent || "");
    sanitizeComponentTree(el);
  }
}
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function rewriteUrlRefs(value: string, ids: Map<string, string>): string {
  if (!ids.size || !value.includes("url(")) return value;
  return value.replace(
    /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
    (full, quote: string, id: string) =>
      ids.has(id) ? "url(" + quote + "#" + ids.get(id) + quote + ")" : full,
  );
}
function rewriteCssSelectorIds(
  selector: string,
  ids: Map<string, string>,
): string {
  let out = selector;
  for (const [oldId, newId] of ids)
    out = out.replace(
      new RegExp("#" + escapeRegExp(oldId) + "(?![\\w-])", "g"),
      "#" + newId,
    );
  return out;
}
function splitCssSelectorList(selectorList: string): string[] {
  return splitTopLevel(selectorList, ",");
}
function findCssBoundary(s: string, start: number, targets: string) {
  let quote = "";
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (targets.includes(c)) return i;
  }
  return -1;
}
function findCssBlockEnd(s: string, open: number): number {
  let depth = 0,
    quote = "";
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function prefixCssSelectors(selectorList: string, prefix: string): string {
  return splitCssSelectorList(selectorList)
    .map((raw) => {
      let selector = raw.trim();
      if (!selector) return "";
      if (selector.startsWith("@")) return selector;
      if (/^:root(?=$|[\s>+~.:#\[])/.test(selector))
        selector = selector.replace(/^:root/, prefix);
      else if (/^(?:html|body)(?=$|[\s>+~.:#\[])/.test(selector))
        selector = selector.replace(/^(?:html|body)/, prefix);
      else selector = prefix + " " + selector;
      return selector;
    })
    .filter(Boolean)
    .join(",");
}
function scopeCss(
  css: string,
  prefix: string,
  ids: Map<string, string>,
): string {
  function transform(input: string): string {
    let out = "",
      i = 0;
    while (i < input.length) {
      const c = input[i];
      if (/\s/.test(c)) {
        out += c;
        i++;
        continue;
      }
      if (c === "/" && input[i + 1] === "*") {
        const end = input.indexOf("*/", i + 2);
        if (end < 0) return out + input.slice(i);
        out += input.slice(i, end + 2);
        i = end + 2;
        continue;
      }
      if (c === "@") {
        const boundary = findCssBoundary(input, i, "{;");
        if (boundary < 0) {
          out += input.slice(i);
          break;
        }
        if (input[boundary] === ";") {
          out += input.slice(i, boundary + 1);
          i = boundary + 1;
          continue;
        }
        const end = findCssBlockEnd(input, boundary);
        if (end < 0) {
          out += input.slice(i);
          break;
        }
        const prelude = input.slice(i, boundary).trim();
        const inner = input.slice(boundary + 1, end);
        const name = prelude.match(/^@([\w-]+)/)?.[1]?.toLowerCase() || "";
        if (
          [
            "media",
            "supports",
            "layer",
            "container",
            "document",
            "scope",
          ].includes(name)
        )
          out += prelude + "{" + transform(inner) + "}";
        else out += prelude + "{" + rewriteUrlRefs(inner, ids) + "}";
        i = end + 1;
        continue;
      }
      const open = findCssBoundary(input, i, "{");
      if (open < 0) {
        out += input.slice(i);
        break;
      }
      const end = findCssBlockEnd(input, open);
      if (end < 0) {
        out += input.slice(i);
        break;
      }
      const selector = rewriteCssSelectorIds(input.slice(i, open), ids);
      const body = rewriteUrlRefs(input.slice(open + 1, end), ids);
      out += prefixCssSelectors(selector, prefix) + "{" + body + "}";
      i = end + 1;
    }
    return out;
  }
  return transform(css);
}
function namespaceIds(root: ParentNode, namespace: string) {
  const ids = new Map<string, string>();
  let counter = 0;
  for (const el of root.querySelectorAll("[id]")) {
    const oldId = el.getAttribute("id");
    if (!oldId) continue;
    let newId = ids.get(oldId);
    if (!newId) {
      newId = namespace + "-id-" + counter++;
      ids.set(oldId, newId);
      el.setAttribute("id", newId);
    } else {
      el.setAttribute("id", namespace + "-id-" + counter++);
    }
  }
  return ids;
}
function rewriteComponentRefs(root: ParentNode, ids: Map<string, string>) {
  if (!ids.size) return;
  for (const el of root.querySelectorAll("*")) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      let value = attr.value;
      if (name === "href" || name === "xlink:href") {
        const id = value.trim().replace(/^#/, "");
        if (value.trim().startsWith("#") && ids.has(id))
          value = "#" + ids.get(id);
      } else if (name === "aria-labelledby" || name === "aria-describedby") {
        value = value
          .split(/\s+/)
          .map((id) => ids.get(id) || id)
          .join(" ");
      } else if (name !== "id") {
        value = rewriteUrlRefs(value, ids);
      }
      if (value !== attr.value) el.setAttribute(attr.name, value);
    }
  }
}
let componentCounter = 0;
function componentToHtml(raw: string): string {
  let expanded: string;
  try {
    expanded = expandStaticTemplates(raw);
  } catch {
    return '<span class="genui-component"><span class="genui-placeholder">[图示包含无法静态展开的模板，未导出]</span></span>';
  }
  const markup = componentMarkup(expanded);
  if (typeof document === "undefined")
    return cleanComponents(expanded)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const tpl = document.createElement("template");
  tpl.innerHTML = markup;
  sanitizeComponentTree(tpl.content);
  renderInlineMarkdown(tpl.content);
  const scope = "genui-" + componentCounter++;
  const ids = namespaceIds(tpl.content, scope);
  rewriteComponentRefs(tpl.content, ids);
  for (const style of tpl.content.querySelectorAll("style"))
    style.textContent = scopeCss(style.textContent || "", "." + scope, ids);
  return (
    '<span class="genui-component ' +
    scope +
    '" data-genui-scope="' +
    scope +
    '">' +
    tpl.innerHTML +
    "</span>"
  );
}
/** Render only inline emphasis and links occurring in generated card text. */
function renderInlineMarkdown(parent: Node): void {
  const doc = parent.ownerDocument;
  if (!doc) return;
  const walker = doc.createTreeWalker(
    parent,
    doc.defaultView?.NodeFilter.SHOW_TEXT ?? 4,
  );
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text;
    if (
      textNode.parentElement?.closest("pre,code,style") ||
      !textNode.nodeValue
    )
      continue;
    if (/\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/.test(textNode.nodeValue))
      nodes.push(textNode);
  }
  for (const textNode of nodes) {
    const value = textNode.nodeValue || "";
    const fragment = doc.createDocumentFragment();
    const pattern =
      /\*\*([^*\n]+?)\*\*|\[([^\]\n]+)\]\((?:<([^<>\n]+)>|([^)\s]+))\)/g;
    let last = 0;
    for (const match of value.matchAll(pattern)) {
      const at = match.index || 0;
      if (at > last) fragment.append(doc.createTextNode(value.slice(last, at)));
      if (match[1] !== undefined) {
        const strong = doc.createElement("strong");
        strong.textContent = match[1];
        fragment.append(strong);
        renderInlineMarkdown(strong);
      } else {
        const label = match[2];
        const href = match[3] ?? match[4];
        let url: URL | undefined;
        try {
          url = new URL(href);
        } catch {}
        if (url && (url.protocol === "https:" || url.protocol === "http:")) {
          const anchor = doc.createElement("a");
          anchor.href = url.href;
          anchor.target = "_blank";
          anchor.rel = "noreferrer noopener";
          anchor.textContent = label;
          fragment.append(anchor);
        } else {
          const span = doc.createElement("span");
          span.className = "genui-attachment";
          span.textContent = label + "（附件未导出）";
          fragment.append(span);
        }
      }
      last = at + match[0].length;
    }
    if (last < value.length)
      fragment.append(doc.createTextNode(value.slice(last)));
    textNode.replaceWith(fragment);
  }
}
function readComponentBlock(
  s: string,
  start: number,
  open: TagInfo,
): { end: number; raw: string } | null {
  if (open.selfClosing) return { end: open.end, raw: s.slice(start, open.end) };
  let depth = 1,
    i = open.end;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt === -1) return null;
    const tag = readTag(s, lt);
    if (!tag) {
      i = lt + 1;
      continue;
    }
    if (tag.name === open.name) {
      if (tag.closing) {
        depth--;
        if (!depth) return { end: tag.end, raw: s.slice(start, tag.end) };
      } else if (!tag.selfClosing) depth++;
    }
    i = tag.end;
  }
  return null;
}
function protectComponents(s: string) {
  const html = new Map<string, string>();
  let out = "",
    i = 0,
    fence: string | null = null;
  while (i < s.length) {
    const lineStart = i === 0 || s[i - 1] === "\n";
    if (lineStart) {
      const nl = s.indexOf("\n", i);
      const line = s.slice(i, nl === -1 ? s.length : nl);
      if (fence) {
        out += line + (nl === -1 ? "" : "\n");
        const close = line.match(/^ {0,3}(`+|~+)\s*$/);
        if (
          close &&
          close[1][0] === fence[0] &&
          close[1].length >= fence.length
        )
          fence = null;
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
      const open = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (open) {
        fence = open[1];
        out += line + (nl === -1 ? "" : "\n");
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
      if (/^(?: {4}|\t)/.test(line)) {
        out += line + (nl === -1 ? "" : "\n");
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
    }
    if (s[i] === "`") {
      let ticks = 0;
      while (s[i + ticks] === "`") ticks++;
      let j = i + ticks;
      while (j < s.length) {
        if (s[j] !== "`") {
          j++;
          continue;
        }
        let close = 0;
        while (s[j + close] === "`") close++;
        if (close === ticks) break;
        j += close;
      }
      const end = j < s.length ? j + ticks : i + ticks;
      out += s.slice(i, end);
      i = end;
      continue;
    }
    if (s[i] === "<") {
      const tag = readTag(s, i);
      if (
        tag &&
        !tag.closing &&
        [
          "card",
          "svg",
          "grid",
          "button",
          "title",
          "caption",
          "badge",
          "showcase",
        ].includes(tag.name)
      ) {
        const block = readComponentBlock(s, i, tag);
        if (block) {
          const key = "<genui-component-" + html.size + ">";
          html.set(key, componentToHtml(block.raw));
          out += key;
          i = block.end;
          continue;
        }
      }
    }
    out += s[i++];
  }
  return { text: out, html };
}
function cleanBadges(s: string) {
  let f: string | null = null;
  return s
    .split("\n")
    .map((l) => {
      const m = l.match(/^ {0,3}(`{3,}|~{3,})/);
      if (m) {
        const c = m[1];
        if (!f) f = c;
        else if (c[0] === f[0] && c.length >= f.length) f = null;
        return l;
      }
      if (f || !/^ {0,3}\|/.test(l) || l.includes("`")) return l;
      return l.replace(/<badge\b[^>]*>([^<>]*)<\/badge>/g, "$1");
    })
    .join("\n");
}

export {
  rawFor,
  cleanBoxes,
  cleanComponents,
  cleanBadges,
  protectComponents,
  componentToHtml,
};
