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
    const max = code.join("\n").match(/`+/g) || [];
    const ticks = "`".repeat(Math.max(3, ...max.map((x) => x.length + 1)));
    const lang =
      (start[1].match(/\blanguage=["']([a-z0-9_+.-]+)["']/i) || [])[1] || "";
    out.push(ticks + lang, ...code, ticks);
    i = j;
  }
  return out.join("\n");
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
const svgTags = new Set(
  (
    "g defs rect circle ellipse line polyline polygon path tspan textpath title desc style " +
    "lineargradient radialgradient stop clippath mask pattern use symbol filter fedropshadow fegaussianblur foreignobject image"
  ).split(" "),
);
function readTag(s: string, i: number) {
  if (s[i] !== "<") return null;
  let j = i + 1;
  if (s[j] === "/") j++;
  const start = j;
  while (j < s.length && /[A-Za-z0-9:-]/.test(s[j])) j++;
  if (j === start) return null;
  const name = s.slice(start, j).toLowerCase();
  let quote = "";
  for (; j < s.length; j++) {
    const c = s[j];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") {
      const raw = s.slice(i, j + 1);
      return {
        name,
        closing: s[i + 1] === "/",
        selfClosing: /\/\s*>$/.test(raw),
        end: j + 1,
      };
    } else if (c === "<") return null;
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
        if (tag.name === "svg") {
          if (tag.closing) svgDepth = Math.max(0, svgDepth - 1);
          else if (!tag.selfClosing) svgDepth++;
          out += "\n";
          i = tag.end;
          continue;
        }
        if (svgDepth > 0 && svgTags.has(tag.name)) {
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
        } else if (["badge", "icon", "text", "caption"].includes(tag.name)) {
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

export { rawFor, cleanBoxes, cleanComponents, cleanBadges };
