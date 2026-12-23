// ==UserScript==
// @name         ChatGPT 单会话导出
// @namespace    local.chat-session-export
// @version      0.3.2
// @description  当前分支独立选择问答，本地导出 MD、HTML、PNG、PDF
// @match        https://chatgpt.com/*
// @grant        none
// @noframes
// @run-at       document-start
// @require      https://cdn.jsdelivr.net/npm/markdown-it@14.1.0/dist/markdown-it.min.js
// @require      https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js
// @require      https://cdn.jsdelivr.net/npm/markdown-it-texmath@1.0.0/texmath.min.js
// @require      https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js
// ==/UserScript==
(function() {
  "use strict";
  function rawForOriginal(m) {
    const p = m.content?.parts;
    let s = Array.isArray(p) ? p.map((x) => typeof x === "string" ? x : "[附件或非文本内容未导出]").join("\n\n") : "[非文本内容未导出]";
    if (!Array.isArray(p) || p.length !== 1 || typeof p[0] !== "string") return s;
    const cs = Array.isArray(m.metadata?.genui_components) ? m.metadata.genui_components : [];
    let end = s.length;
    for (const c of cs.filter((x) => x?.type === "cite").sort((a, b) => b.start_index - a.start_index)) {
      const a = c.start_index, b = c.end_index;
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b > end || b <= a)
        continue;
      const tag = s.slice(a, b);
      if (!/^<Cite\b[^>]*\/>$/.test(tag)) continue;
      const links = [];
      for (const v of Array.isArray(c.safe_urls) ? c.safe_urls : []) {
        try {
          const u = new URL(v.url);
          if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password)
            links.push(
              "[来源" + (links.length + 1) + "](<" + u.href.replace(/</g, "%3C").replace(/>/g, "%3E") + ">)"
            );
        } catch {
        }
      }
      if (links.length) {
        s = s.slice(0, a) + links.join(" ") + s.slice(b);
        end = a;
      }
    }
    return s;
  }
  function convertCodeBlocks(s) {
    const lines = s.split("\n");
    let fence = null, out = [];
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
      const lang = (start[1].match(/\blanguage=["']([a-z0-9_+.-]+)["']/i) || [])[1] || "";
      out.push(ticks + lang, ...code, ticks);
      i = j;
    }
    return out.join("\n");
  }
  function convertLists(s) {
    const lines = s.split("\n"), out = [];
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
      let items = [], curr = null, ok = true;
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
          ...body.filter((x) => x.trim()).map((x) => (x.match(/^[ \t]*/) || [""])[0].length)
        );
        const b = body.map((x) => x.trim() ? x.slice(indent) : "");
        const marker2 = numbered ? idx + 1 + ". " : "- ";
        out.push(
          marker2 + b[0],
          ...b.slice(1).map((x) => x ? " ".repeat(marker2.length) + x : ""),
          ""
        );
      });
      i = j;
    }
    return out.join("\n");
  }
  function convertLinks(s) {
    let fence = "";
    return s.split("\n").map((line) => {
      const f = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^\s*$/.test(f[2]))
          fence = "";
        return line;
      }
      if (f) {
        fence = f[1];
        return line;
      }
      if (/^(?: {4}|\t)/.test(line) || line.includes("`") || line.includes("\\<Link"))
        return line;
      return line.replace(
        /<Link\s+url="([^"\r\n]+)"\s+title="([^"\r\n]*)"\s*\/>/g,
        (full, href, title) => {
          try {
            const u = new URL(href);
            if (!/^https?:$/.test(u.protocol) || u.username || u.password)
              return full;
            const label = Array.from(
              title || href,
              (c) => "\\[]*_".includes(c) ? "\\" + c : c
            ).join("");
            return "[" + label + "](<" + u.href.replace(/</g, "%3C").replace(/>/g, "%3E") + ">)";
          } catch (_) {
            return full;
          }
        }
      );
    }).join("\n");
  }
  function rawFor(m) {
    return convertLinks(convertLists(convertCodeBlocks(rawForOriginal(m))));
  }
  function cleanBoxes(s) {
    const a = s.split("\n"), out = [];
    let fence = null;
    for (let i = 0; i < a.length; i++) {
      const fm = a[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (fm) {
        const c = fm[1];
        if (!fence) fence = c;
        else if (c[0] === fence[0] && c.length >= fence.length && /^\s*$/.test(fm[2]))
          fence = null;
        out.push(a[i]);
        continue;
      }
      if (fence || !/^ {0,3}<box\b[^>]*>\s*$/.test(a[i])) {
        out.push(a[i]);
        continue;
      }
      let stack = [], buf = [], ok = true, j = i;
      for (; j < a.length; j++) {
        const t = a[j].trim(), op = t.match(/^<(box|row)\b[^>]*>$/), cl = t.match(/^<\/(box|row)>$/), tx = t.match(/^<text\b[^>]*>([^<]*)<\/text>$/);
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
        if (/^<icon\b[^>]*name=["'](?:chart-line|calendar-days|activity)["'][^>]*\/>$/.test(
          t
        ))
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
  const iconGlyphs = {
    "arrow-down": "↓",
    "arrow-up": "↑",
    "arrow-left": "←",
    "arrow-right": "→",
    "chevron-down": "⌄",
    "chevron-up": "⌃",
    "chevron-left": "‹",
    "chevron-right": "›"
  };
  function readTag(s, i) {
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
          end: j + 1
        };
      } else if (c === "<" && braces === 0) return null;
    }
    return null;
  }
  function cleanComponents(s) {
    let out = "", i = 0, fence = null, svgDepth = 0;
    while (i < s.length) {
      const lineStart = i === 0 || s[i - 1] === "\n";
      if (lineStart) {
        const nl = s.indexOf("\n", i);
        const line = s.slice(i, nl === -1 ? s.length : nl);
        if (fence) {
          out += line + (nl === -1 ? "" : "\n");
          const close = line.match(/^ {0,3}(`+|~+)\s*$/);
          if (close && close[1][0] === fence[0] && close[1].length >= fence.length)
            fence = null;
          i = nl === -1 ? s.length : nl + 1;
          continue;
        }
        const open2 = line.match(/^ {0,3}(`{3,}|~{3,})/);
        if (open2) {
          fence = open2[1];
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
            if (tag.name === "text" || tag.name === "title" || tag.name === "desc") {
              if (tag.closing) out += "\n";
            } else if (tag.name === "tspan") {
              if (tag.closing) out += " ";
            }
            i = tag.end;
            continue;
          }
          if ([
            "card",
            "box",
            "row",
            "col",
            "column",
            "stack",
            "list",
            "list-item"
          ].includes(tag.name)) {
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
  const svgAttrMap = {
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
    preserveAspectRatio: "preserveAspectRatio"
  };
  const escAttr = (s) => s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c
  );
  function parseTagAttributes(body) {
    const attrs = [];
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
          expression: false
        });
        if (body[i] === c) i++;
      } else if (c === "{") {
        let depth = 0, quote = "";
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
          expression: true
        });
      } else {
        const valueStart = i;
        while (i < body.length && !/\s/.test(body[i])) i++;
        attrs.push({
          name,
          value: body.slice(valueStart, i),
          expression: false
        });
      }
    }
    return attrs;
  }
  function splitTopLevel(s, separator) {
    const parts = [];
    let start = 0, quote = "", parens = 0, brackets = 0, braces = 0;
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
      else if (c === separator && parens === 0 && brackets === 0 && braces === 0) {
        parts.push(s.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(s.slice(start));
    return parts;
  }
  function unquoteExpression(expr) {
    const s = expr.trim();
    if (s.length >= 2) {
      const first = s[0], last = s[s.length - 1];
      if (first === '"' && last === '"' || first === "'" && last === "'" || first === "`" && last === "`")
        return s.slice(1, -1);
    }
    return s;
  }
  const cssLengthProperties = new Set(
    "font-size stroke-width stroke-dashoffset stroke-miterlimit letter-spacing word-spacing width height min-width max-width min-height max-height margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left gap row-gap column-gap top right bottom left inset border-radius border-width outline-width border-top-width border-right-width border-bottom-width border-left-width border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius".split(" ")
  );
  function styleExpressionToCss(expr) {
    const s = expr.trim();
    if (!s) return "";
    if (s.startsWith('"') || s.startsWith("'") || s.startsWith("`"))
      return unquoteExpression(s);
    if (!s.startsWith("{") || !s.endsWith("}")) return unquoteExpression(s);
    const declarations = [];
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
  function normalizeSvgTag(raw, tag) {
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
  function componentMarkup(raw) {
    let out = "", i = 0, svgDepth = 0;
    while (i < raw.length) {
      if (raw[i] !== "<") {
        out += raw[i++];
        continue;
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
        out += normalizeSvgTag(rawTag, tag) + raw.slice(tag.end, close ? tag.end + close.index : raw.length) + (close ? "</style>" : "");
        i = end;
        continue;
      }
      if (svgDepth > 0) {
        out += normalizeSvgTag(rawTag, tag);
        i = tag.end;
        continue;
      }
      if (name === "card") {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-card"></span>' : '<span class="genui-card">';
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
      if (["box", "row", "col", "column", "stack", "list", "list-item"].includes(
        name
      )) {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-' + name + '"></span>' : '<span class="genui-' + name + '">';
        i = tag.end;
        continue;
      }
      if (name === "text" || name === "caption") {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-text"></span>' : '<span class="genui-text">';
        i = tag.end;
        continue;
      }
      if (name === "badge") {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-badge"></span>' : '<span class="genui-badge">';
        i = tag.end;
        continue;
      }
      if (name === "icon") {
        if (!tag.closing && !tag.selfClosing) {
          const attrs = parseTagAttributes(
            rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, "")
          );
          const iconName = unquoteExpression(
            attrs.find((a) => a.name === "name")?.value || ""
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
          out += '<span class="genui-placeholder">' + (name === "chart" ? "[图表未导出]" : "[图片未导出]") + "</span>";
        i = tag.end;
        continue;
      }
      out += rawTag;
      i = tag.end;
    }
    return out;
  }
  const droppedComponentTags = new Set(
    "script iframe object embed link meta base form input button textarea select option video audio canvas img image noscript template frame frameset applet animate set animatemotion animatetransform discard handler".split(" ")
  );
  const allowedComponentTags = new Set(
    "span div p br strong em b i code pre ul ol li blockquote table thead tbody tfoot tr th td h1 h2 h3 h4 h5 h6 hr sub sup del s kbd a svg g defs rect circle ellipse line polyline polygon path text tspan textpath title desc style lineargradient radialgradient stop clippath mask pattern use symbol filter fedropshadow fegaussianblur feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight feflood femerge femergenode femorphology feoffset fepointlight fespecularlighting fespotlight fetile feturbulence marker foreignobject".split(" ")
  );
  function sanitizeCss(css) {
    return css.replace(/@import[\s\S]*?(?:;|$)/gi, "").replace(/expression\s*\(/gi, "(").replace(/javascript\s*:/gi, "").replace(/-moz-binding\s*:[^;]*;?/gi, "").replace(/behavior\s*:[^;]*;?/gi, "").replace(/url\s*\(\s*([^)]*)\)/gi, (full, inner) => {
      const value = inner.trim();
      return value.startsWith("#") || value.startsWith('"#') || value.startsWith("'#") ? full : "none";
    });
  }
  function sanitizeComponentTree(parent) {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 3) continue;
      if (node.nodeType !== 1) {
        node.remove();
        continue;
      }
      const el = node;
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
        if (name.startsWith("on") || [
          "srcdoc",
          "formaction",
          "action",
          "src",
          "srcset",
          "poster",
          "data"
        ].includes(name)) {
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
        if (name === "class" || name === "id" || name === "role" || name === "xmlns" || name === "xmlns:xlink" || name.startsWith("data-") || name.startsWith("aria-"))
          continue;
        if (name.includes("{") || name.includes("}") || /javascript:/i.test(value) || /url\s*\(/i.test(value) && !/url\s*\(\s*['"]?#/i.test(value)) {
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
  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function rewriteUrlRefs(value, ids) {
    if (!ids.size || !value.includes("url(")) return value;
    return value.replace(
      /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
      (full, quote, id) => ids.has(id) ? "url(" + quote + "#" + ids.get(id) + quote + ")" : full
    );
  }
  function rewriteCssSelectorIds(selector, ids) {
    let out = selector;
    for (const [oldId, newId] of ids)
      out = out.replace(
        new RegExp("#" + escapeRegExp(oldId) + "(?![\\w-])", "g"),
        "#" + newId
      );
    return out;
  }
  function splitCssSelectorList(selectorList) {
    return splitTopLevel(selectorList, ",");
  }
  function findCssBoundary(s, start, targets) {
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
  function findCssBlockEnd(s, open2) {
    let depth = 0, quote = "";
    for (let i = open2; i < s.length; i++) {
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
  function prefixCssSelectors(selectorList, prefix) {
    return splitCssSelectorList(selectorList).map((raw) => {
      let selector = raw.trim();
      if (!selector) return "";
      if (selector.startsWith("@")) return selector;
      if (/^:root(?=$|[\s>+~.:#\[])/.test(selector))
        selector = selector.replace(/^:root/, prefix);
      else if (/^(?:html|body)(?=$|[\s>+~.:#\[])/.test(selector))
        selector = selector.replace(/^(?:html|body)/, prefix);
      else selector = prefix + " " + selector;
      return selector;
    }).filter(Boolean).join(",");
  }
  function scopeCss(css, prefix, ids) {
    function transform(input) {
      let out = "", i = 0;
      while (i < input.length) {
        const c = input[i];
        if (/\s/.test(c)) {
          out += c;
          i++;
          continue;
        }
        if (c === "/" && input[i + 1] === "*") {
          const end2 = input.indexOf("*/", i + 2);
          if (end2 < 0) return out + input.slice(i);
          out += input.slice(i, end2 + 2);
          i = end2 + 2;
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
          const end2 = findCssBlockEnd(input, boundary);
          if (end2 < 0) {
            out += input.slice(i);
            break;
          }
          const prelude = input.slice(i, boundary).trim();
          const inner = input.slice(boundary + 1, end2);
          const name = prelude.match(/^@([\w-]+)/)?.[1]?.toLowerCase() || "";
          if ([
            "media",
            "supports",
            "layer",
            "container",
            "document",
            "scope"
          ].includes(name))
            out += prelude + "{" + transform(inner) + "}";
          else out += prelude + "{" + rewriteUrlRefs(inner, ids) + "}";
          i = end2 + 1;
          continue;
        }
        const open2 = findCssBoundary(input, i, "{");
        if (open2 < 0) {
          out += input.slice(i);
          break;
        }
        const end = findCssBlockEnd(input, open2);
        if (end < 0) {
          out += input.slice(i);
          break;
        }
        const selector = rewriteCssSelectorIds(input.slice(i, open2), ids);
        const body = rewriteUrlRefs(input.slice(open2 + 1, end), ids);
        out += prefixCssSelectors(selector, prefix) + "{" + body + "}";
        i = end + 1;
      }
      return out;
    }
    return transform(css);
  }
  function namespaceIds(root2, namespace) {
    const ids = /* @__PURE__ */ new Map();
    let counter = 0;
    for (const el of root2.querySelectorAll("[id]")) {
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
  function rewriteComponentRefs(root2, ids) {
    if (!ids.size) return;
    for (const el of root2.querySelectorAll("*")) {
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        let value = attr.value;
        if (name === "href" || name === "xlink:href") {
          const id = value.trim().replace(/^#/, "");
          if (value.trim().startsWith("#") && ids.has(id))
            value = "#" + ids.get(id);
        } else if (name === "aria-labelledby" || name === "aria-describedby") {
          value = value.split(/\s+/).map((id) => ids.get(id) || id).join(" ");
        } else if (name !== "id") {
          value = rewriteUrlRefs(value, ids);
        }
        if (value !== attr.value) el.setAttribute(attr.name, value);
      }
    }
  }
  let componentCounter = 0;
  function componentToHtml(raw) {
    const markup = componentMarkup(raw);
    if (typeof document === "undefined")
      return cleanComponents(raw).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const tpl = document.createElement("template");
    tpl.innerHTML = markup;
    sanitizeComponentTree(tpl.content);
    const scope2 = "genui-" + componentCounter++;
    const ids = namespaceIds(tpl.content, scope2);
    rewriteComponentRefs(tpl.content, ids);
    for (const style2 of tpl.content.querySelectorAll("style"))
      style2.textContent = scopeCss(style2.textContent || "", "." + scope2, ids);
    return '<span class="genui-component ' + scope2 + '" data-genui-scope="' + scope2 + '">' + tpl.innerHTML + "</span>";
  }
  function readComponentBlock(s, start, open2) {
    if (open2.selfClosing) return { end: open2.end, raw: s.slice(start, open2.end) };
    let depth = 1, i = open2.end;
    while (i < s.length) {
      const lt = s.indexOf("<", i);
      if (lt === -1) return null;
      const tag = readTag(s, lt);
      if (!tag) {
        i = lt + 1;
        continue;
      }
      if (tag.name === open2.name) {
        if (tag.closing) {
          depth--;
          if (!depth) return { end: tag.end, raw: s.slice(start, tag.end) };
        } else if (!tag.selfClosing) depth++;
      }
      i = tag.end;
    }
    return null;
  }
  function protectComponents(s) {
    const html2 = /* @__PURE__ */ new Map();
    let out = "", i = 0, fence = null;
    while (i < s.length) {
      const lineStart = i === 0 || s[i - 1] === "\n";
      if (lineStart) {
        const nl = s.indexOf("\n", i);
        const line = s.slice(i, nl === -1 ? s.length : nl);
        if (fence) {
          out += line + (nl === -1 ? "" : "\n");
          const close = line.match(/^ {0,3}(`+|~+)\s*$/);
          if (close && close[1][0] === fence[0] && close[1].length >= fence.length)
            fence = null;
          i = nl === -1 ? s.length : nl + 1;
          continue;
        }
        const open2 = line.match(/^ {0,3}(`{3,}|~{3,})/);
        if (open2) {
          fence = open2[1];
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
        if (tag && !tag.closing && (tag.name === "card" || tag.name === "svg")) {
          const block2 = readComponentBlock(s, i, tag);
          if (block2) {
            const key = "<genui-component-" + html2.size + ">";
            html2.set(key, componentToHtml(block2.raw));
            out += key;
            i = block2.end;
            continue;
          }
        }
      }
      out += s[i++];
    }
    return { text: out, html: html2 };
  }
  function cleanBadges(s) {
    let f = null;
    return s.split("\n").map((l) => {
      const m = l.match(/^ {0,3}(`{3,}|~{3,})/);
      if (m) {
        const c = m[1];
        if (!f) f = c;
        else if (c[0] === f[0] && c.length >= f.length) f = null;
        return l;
      }
      if (f || !/^ {0,3}\|/.test(l) || l.includes("`")) return l;
      return l.replace(/<badge\b[^>]*>([^<>]*)<\/badge>/g, "$1");
    }).join("\n");
  }
  function messageKey(m) {
    return JSON.stringify([m.id, m.role, m.seq, m.content, m.labels]);
  }
  function uniqueIndex(ms) {
    const index = /* @__PURE__ */ new Map();
    for (const [i, m] of ms.entries()) {
      if (!m.id || index.has(m.id))
        throw new Error("消息 ID 缺失或重复，无法验证分支。");
      index.set(m.id, i);
    }
    return index;
  }
  function assertVisibleSubset(snapshot, visible) {
    if (!visible.length) throw new Error("当前页面没有可验证消息。");
    const index = uniqueIndex(snapshot);
    uniqueIndex(visible);
    let last = -1;
    for (const m of visible) {
      const i = index.get(m.id);
      if (i === void 0 || i <= last || messageKey(snapshot[i]) !== messageKey(m))
        throw new Error("当前可见内容或分支已变化，请关闭后重新扫描。");
      last = i;
    }
  }
  function assertApiBranch(history, visible) {
    if (!visible.length || visible.some((m) => !m.stableId))
      throw new Error("没有可靠的页面消息 ID，无法验证接口分支；保留网页记录。");
    const index = uniqueIndex(history);
    uniqueIndex(visible);
    let last = -1;
    for (const m of visible) {
      const i = index.get(m.id);
      if (i === void 0 || i <= last || history[i].role !== m.role)
        throw new Error("接口消息与当前分支不匹配；保留网页记录。");
      last = i;
    }
  }
  function mergePages(newestFirst) {
    const result = /* @__PURE__ */ new Map();
    for (const page of [...newestFirst].reverse()) {
      uniqueIndex(page.records);
      const existing = [...result.keys()];
      const overlap = page.records.filter((m) => result.has(m.id)).map((m) => m.id);
      if (overlap.length && (overlap.some((id, i) => page.records[i]?.id !== id) || overlap.some(
        (id, i) => existing[existing.length - overlap.length + i] !== id
      )))
        throw new Error("分页重叠顺序异常。");
      for (const m of page.records) {
        const old = result.get(m.id);
        if (old && (old.role !== m.role || JSON.stringify(old.content) !== JSON.stringify(m.content)))
          throw new Error("分页消息内容冲突。");
        if (!old) result.set(m.id, m);
      }
    }
    if (!result.size) throw new Error("接口未返回可导出的问答。");
    return [...result.values()].map((m, i) => ({ ...m, seq: i + 1 }));
  }
  function preserveSelection(old, next, indices) {
    const index = uniqueIndex(next);
    const out = /* @__PURE__ */ new Set();
    for (const i of indices) {
      const m = old[i], j = m && index.get(m.id);
      if (m && m.stableId && j !== void 0 && next[j].stableId && next[j].role === m.role)
        out.add(j);
    }
    return out;
  }
  function throwIfAborted(signal) {
    signal.throwIfAborted();
  }
  function abortable(promise, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
    });
  }
  async function withTimeout(fn, parent, ms = 2e4) {
    const controller = new AbortController();
    const cancel = () => controller.abort(parent.reason);
    parent.addEventListener("abort", cancel, { once: true });
    if (parent.aborted) cancel();
    const timer = setTimeout(
      () => controller.abort(new Error("请求超时，请重试。")),
      ms
    );
    try {
      throwIfAborted(controller.signal);
      return await abortable(fn(controller.signal), controller.signal);
    } finally {
      clearTimeout(timer);
      parent.removeEventListener("abort", cancel);
    }
  }
  function endpoint(input, origin) {
    const u = new URL(input, origin);
    const m = u.pathname.match(
      /^\/backend-api\/conversations\/([a-z0-9-]+)(\/messages)?$/i
    );
    return u.origin === origin && m ? { id: m[1], root: !m[2] } : null;
  }
  function decodePage(value) {
    const j = value;
    if (!j || !Array.isArray(j.messages) || !j.page_info || typeof j.page_info.has_previous_page !== "boolean")
      throw new Error("接口响应格式异常。");
    const records = j.messages.filter(
      (m) => m && !m.metadata?.is_visually_hidden_from_conversation && (m.author?.role === "user" || m.author?.role === "assistant" && m.channel === "final" && m.recipient === "all")
    ).map((m) => {
      if (typeof m.id !== "string" || !m.id)
        throw new Error("接口消息 ID 异常。");
      return {
        id: m.id,
        role: m.author.role,
        source: "api",
        stableId: true,
        seq: null,
        content: { text: cleanBadges(cleanBoxes(rawFor(m))), raw: true },
        labels: []
      };
    });
    const cursor = j.page_info.start_cursor;
    const title = typeof j.title === "string" ? j.title.replace(/\s+/g, " ").trim() : "";
    return {
      records,
      info: {
        start_cursor: typeof cursor === "string" ? cursor : null,
        has_previous_page: j.page_info.has_previous_page
      },
      ...title ? { title } : {}
    };
  }
  class FetchCapture {
    constructor(win) {
      this.win = win;
      this.original = win.fetch;
    }
    win;
    latest = null;
    epoch = 0;
    pending = /* @__PURE__ */ new Map();
    original;
    wrapper = null;
    install() {
      if (this.wrapper) return;
      const self = this;
      this.wrapper = function(...args) {
        let ep = null, request, epoch = 0;
        try {
          const input = args[0], raw = typeof input === "string" ? new URL(input, self.win.location.href).href : input instanceof URL ? input.href : input.url;
          ep = endpoint(raw, self.win.location.origin);
          const method = (args[1]?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
          if (!ep?.root || method !== "GET") ep = null;
          if (ep) {
            request = new Request(raw, {
              method: "GET",
              headers: args[1]?.headers ?? (input instanceof Request ? input.headers : void 0),
              credentials: args[1]?.credentials ?? (input instanceof Request ? input.credentials : void 0)
            });
            epoch = ++self.epoch;
            self.pending.set(ep.id, epoch);
            if (ep.id === self.routeId()) self.latest = null;
          }
        } catch {
          ep = null;
        }
        const p = self.original.apply(this, args);
        if (ep && request) {
          const id = ep.id, headers = new Headers(request.headers), credentials = request.credentials;
          void p.then(async (r) => {
            if (!r.ok || !r.url || id !== self.routeId() || self.pending.get(id) !== epoch)
              return;
            const returned = endpoint(r.url, self.win.location.origin);
            if (!returned?.root || returned.id !== id) return;
            const root2 = decodePage(await r.clone().json());
            if (self.pending.get(id) === epoch && id === self.routeId())
              self.latest = { id, root: root2, headers, credentials, epoch };
          }).catch(() => {
          }).finally(() => {
            if (self.pending.get(id) === epoch) self.pending.delete(id);
          });
        }
        return p;
      };
      this.win.fetch = this.wrapper;
      this.win.addEventListener("pagehide", () => {
        this.latest = null;
        this.pending.clear();
        this.epoch++;
      });
    }
    routeId() {
      return this.win.location.pathname.match(/\/c\/([a-z0-9-]+)/i)?.[1];
    }
    current() {
      return this.latest?.id === this.routeId() ? this.latest : null;
    }
    request(url, init) {
      return this.original.call(this.win, url, init);
    }
  }
  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      throwIfAborted(signal);
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      function cancel() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
  function retryAfter(response) {
    const value = response.headers.get("Retry-After")?.trim();
    if (!value) return response.status === 429 ? Infinity : 0;
    if (/^\d+$/.test(value)) return Number(value) * 1e3;
    const date = Date.parse(value);
    return Number.isFinite(date) && /GMT$/i.test(value) ? Math.max(0, date - Date.now()) : Infinity;
  }
  async function requestPage(fetchPage, signal, check) {
    for (let attempt = 0; ; attempt++) {
      const result = await withTimeout(async (s) => {
        let r;
        try {
          r = await fetchPage(s);
        } catch (error2) {
          throwIfAborted(s);
          if (!(error2 instanceof TypeError)) throw error2;
          return { error: new Error("网络请求失败，请稍后重试。"), wait: 0 };
        }
        if (r.ok) return decodePage(await r.json());
        const error = new Error(`直接分页失败（HTTP ${r.status}）。`);
        if (![429, 500, 502, 503, 504].includes(r.status)) throw error;
        const wait = retryAfter(r);
        if (wait > 2e4) throw new Error(error.message + "请稍后手动重试。");
        return { error, wait };
      }, signal);
      if (!("error" in result)) return result;
      if (attempt >= 2) throw result.error;
      await delay(Math.max(result.wait, 500 * 2 ** attempt), signal);
      throwIfAborted(signal);
      check();
    }
  }
  async function loadHistory(root2, request, origin, signal, check, progress) {
    const chain = [root2.root], cursors = /* @__PURE__ */ new Set();
    let page = root2.root;
    while (page.info.has_previous_page) {
      throwIfAborted(signal);
      check();
      const cursor = page.info.start_cursor;
      if (!cursor || cursors.has(cursor) || cursors.size >= 1e3)
        throw new Error("分页游标异常，无法核实完整性。");
      cursors.add(cursor);
      progress(chain.length + 1);
      const u = new URL(
        "/backend-api/conversations/" + encodeURIComponent(root2.id) + "/messages",
        origin
      );
      u.searchParams.set("before", cursor);
      u.searchParams.set("num_turns", "50");
      page = await requestPage(
        (s) => request(u.href, {
          method: "GET",
          headers: root2.headers,
          credentials: root2.credentials,
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: s
        }),
        signal,
        check
      );
      chain.push(page);
    }
    throwIfAborted(signal);
    check();
    return mergePages(chain);
  }
  const capture = typeof window !== "undefined" ? new FetchCapture(window) : null;
  const scopeLabels = {
    whole: "整段会话",
    select: "选择问答",
    answers: "仅选回答"
  };
  function eligible(mode, message) {
    return mode !== "answers" || message.role === "assistant";
  }
  function answerSelection(messages, previous) {
    return new Set(
      messages.flatMap(
        (m, i) => eligible("answers", m) && (!previous || previous.has(i)) ? [i] : []
      )
    );
  }
  function contentText(n) {
    if ("text" in n) return n.raw ? cleanComponents(n.text) : n.text;
    return n.k === "br" ? " " : n.c.map(contentText).join("");
  }
  function exportScope(state2) {
    const {
      messages,
      mode,
      selected,
      bulkAnswers,
      historyApplied,
      conversationTitle: conversationTitle2,
      busy,
      printPreview
    } = state2;
    const records = messages.filter(
      (m, i) => mode === "whole" || selected.has(i) && eligible(mode, m)
    );
    const questions = records.filter((m) => m.role === "user").length;
    const answers = records.length - questions;
    const partial = mode === "whole" || bulkAnswers || historyApplied;
    const ready = !busy && records.length > 0;
    const firstUser = messages.find((m) => m.role === "user");
    const fallbackTitle = firstUser ? contentText(firstUser.content).replace(/\s+/g, " ").trim() : "";
    const title = Array.from(
      (conversationTitle2 || "").replace(/\s+/g, " ").trim() || fallbackTitle || "ChatGPT 会话"
    ).slice(0, 120).join("").trim() || "ChatGPT 会话";
    const action = printPreview ? "打开 PDF 打印预览" : partial ? "导出部分记录" : "导出选段";
    function prepare(date) {
      const label = partial ? "部分记录（历史完整性及分支未独立核实）" : "选段";
      const meta = `${label} · ${records.length} 条 · ${date.toLocaleString("zh-CN", { hour12: false })}`;
      const day = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
      ].join("-");
      const fileTitle = Array.from(
        title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "")
      ).slice(0, 80).join("").replace(/^-+|-+$/g, "") || "ChatGPT-会话";
      const name = `${fileTitle}-${day}${partial ? "-部分" : ""}`;
      return { out: { title, meta, ms: records }, name };
    }
    return {
      questions,
      answers,
      partial,
      action,
      prepare: ready ? prepare : null
    };
  }
  const doc$2 = document, scope = "[data-message-author-role]", route = () => /^\/(?:g\/[^/]+\/)?c\/[a-z0-9-]+\/?$/i.test(location.pathname);
  const state = () => location.origin + location.pathname;
  const keep = new Set(
    "p div span h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li table thead tbody tfoot tr th td strong em del s kbd sub sup br hr a".split(
      " "
    )
  );
  const avoid = 'script,style,noscript,svg,iframe,canvas,button,input,textarea,select,form,[role="button"],[aria-hidden="true"],[hidden],.sr-only,.visually-hidden';
  function isDiagramSvg(el) {
    if (el.closest('button,[role="button"],a[download]')) return false;
    const labels2 = [
      ...el.querySelectorAll("text, tspan, foreignObject, foreignobject")
    ].map((n) => n.textContent || "").join("").trim();
    if (labels2) return true;
    const shapes = el.querySelectorAll(
      "rect, circle, ellipse, line, polyline, polygon, path, use"
    ).length;
    const viewBox = (el.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    const w = parseFloat(el.getAttribute("width") || "0");
    const h = parseFloat(el.getAttribute("height") || "0");
    const wide = viewBox.length === 4 && (viewBox[2] >= 64 || viewBox[3] >= 64) || w >= 64 || h >= 64;
    if (!wide) return false;
    return shapes >= 2 || viewBox.length === 4 && (viewBox[2] >= 200 || viewBox[3] >= 150);
  }
  function extract(n) {
    if (n.nodeType === 3) return { text: n.nodeValue ?? "" };
    if (n.nodeType === 1 && n.tagName.toLowerCase() === "svg") {
      const svg = n;
      return isDiagramSvg(svg) ? { text: svg.outerHTML, raw: true } : null;
    }
    if (!(n instanceof HTMLElement) || n.matches(avoid)) return null;
    if (n.matches(".katex")) {
      const tex = n.querySelector(
        'annotation[encoding="application/x-tex"]'
      )?.textContent;
      if (tex)
        return {
          math: true,
          text: n.closest(".katex-display") ? "\n$$\n" + tex + "\n$$\n" : "$" + tex + "$"
        };
    }
    if (n.matches("img,picture,video,audio,object,embed"))
      return { text: "[媒体未导出]" };
    const t = { B: "strong", I: "em", STRIKE: "del" }[n.tagName] || n.tagName.toLowerCase(), k = keep.has(t) ? t : "span";
    const kids = () => [...n.childNodes].map(extract).filter((x) => x !== null);
    if (k === "pre") {
      const code = n.querySelector("code");
      const lang = [...code?.classList || []].find((i) => /^language-[a-z0-9_+#.-]+$/i.test(i))?.slice(9) || "";
      return {
        k,
        lang,
        c: [
          {
            text: (code ? code.textContent : n.innerText || n.textContent) ?? ""
          }
        ]
      };
    }
    let href = "";
    if (k === "a") {
      const raw = n.getAttribute("href") || "", label = n.getAttribute("download") || n.textContent?.trim() || "附件";
      if (/^sandbox:|^blob:/i.test(raw) || n.hasAttribute("download"))
        return { text: "[附件：" + label + "，未导出]" };
      try {
        const u = new URL(raw, location.href);
        if (u.origin === location.origin && /\/(?:backend-api|api)\/(?:files|assets)\b|\/sandbox\//i.test(
          u.pathname
        ))
          return { text: "[附件：" + label + "，未导出]" };
        if (/^https?:$/.test(u.protocol) && !u.username && !u.password && raw)
          href = u.href;
      } catch {
      }
    }
    return { k, c: kids(), ...href ? { href } : {} };
  }
  function collect() {
    const m = doc$2.querySelector("main");
    if (!m) return [];
    const old = [...m.querySelectorAll(scope)].filter(
      (n) => ["assistant", "user"].includes(
        n.getAttribute("data-message-author-role") ?? ""
      ) && !n.parentElement?.closest(scope)
    );
    const nodes = old.length ? old : [
      ...m.querySelectorAll(
        '[data-user-message-bubble="true"],[data-response-body]'
      )
    ];
    return nodes.map((n, index) => {
      const role = n.getAttribute("data-message-author-role") === "assistant" || n.hasAttribute("data-response-body") ? "assistant" : "user", el = n.closest(
        '[data-turn-id],[data-testid^="conversation-turn-"],[data-turn-key]'
      ) || n;
      const id = n.getAttribute("data-message-id") || (n.getAttribute("data-response-body") && !/^(true|false)$/i.test(n.getAttribute("data-response-body") ?? "") ? n.getAttribute("data-response-body") : "") || el.getAttribute("data-turn-id") || (el.getAttribute("data-turn-key") || "snapshot-" + index) + ":" + role, tid = el.getAttribute("data-testid") || "";
      const seq = /conversation-turn-(\d+)/.exec(tid)?.[1];
      let body = n.querySelector(
        role === "assistant" ? '.markdown,.prose,[data-markdown-text-style="assistant-message"]' : ".whitespace-pre-wrap"
      ) || n;
      if (role === "assistant" && n.querySelectorAll(".markdown").length > 1)
        body = n;
      const content = extract(body), labels2 = [...n.querySelectorAll("img[alt]")].map((i) => i.alt.trim()).filter(Boolean);
      return {
        id,
        source: "dom",
        stableId: !!(n.getAttribute("data-message-id") || /^[a-z0-9-]{16,}$/i.test(n.getAttribute("data-response-body") || "") && n.getAttribute("data-response-body")),
        seq: seq == null ? null : Number(seq),
        role,
        content: content || { k: "div", c: [] },
        labels: labels2,
        body
      };
    });
  }
  function streaming() {
    return !!doc$2.querySelector(
      '[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="停止生成"]'
    );
  }
  function conversationTitle() {
    const raw = doc$2.title.replace(/\s+/g, " ").trim();
    if (raw) {
      const cleaned = raw.replace(/\s*[-–—|]\s*(?:ChatGPT|OpenAI)\s*$/i, "").replace(/^(?:ChatGPT|OpenAI)\s*[-–—|]\s*/i, "").trim();
      if (cleaned && !/^(?:ChatGPT|OpenAI)$/i.test(cleaned)) return cleaned;
    }
    const el = doc$2.querySelector(
      '[data-testid="conversation-title"], [data-testid*="conversation-title"]'
    );
    const text = el?.textContent?.replace(/\s+/g, " ").trim() || "";
    return text && !/^(?:ChatGPT|OpenAI)$/i.test(text) ? text : "";
  }
  function pagemeta(ms) {
    const seq = ms.map((m) => m.seq), numbered = seq.length > 0 && seq.every((v) => Number.isSafeInteger(v));
    return {
      gap: numbered && seq.some((v, i) => i > 0 && v !== (seq[i - 1] ?? -1) + 1)
    };
  }
  const tick = String.fromCharCode(96);
  const esc = (s) => String(s).replace(
    /[&<>"']/g,
    (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[c]
  );
  function codeBlockHtml(lang, codeHtml) {
    const language = (lang || "").trim().split(/\s+/)[0] || "";
    return '<div class="code-block"><div class="code-toolbar"><span class="code-language">' + esc(language || "代码") + '</span><button type="button" class="copy-code" aria-label="复制代码">复制代码</button></div><pre><code' + (language ? ' class="language-' + esc(language) + '"' : "") + ">" + codeHtml + "</code></pre></div>";
  }
  let renderer;
  let componentHtml;
  function renderRaw(s) {
    const protectedComponents = protectComponents(s);
    s = cleanBadges(cleanComponents(cleanBoxes(protectedComponents.text)));
    if (!renderer) {
      if (typeof markdownit !== "function" || typeof texmath !== "function" || typeof katex === "undefined")
        throw Error("渲染依赖不可用");
      renderer = markdownit({ html: false, linkify: false }).use(texmath, {
        engine: katex,
        delimiters: ["dollars", "brackets"],
        katexOptions: { output: "mathml", throwOnError: false, trust: false }
      });
      renderer.inline.ruler.before(
        "html_inline",
        "chatgpt_component",
        (state2, silent) => {
          const src = state2.src.slice(state2.pos);
          const component = src.match(/^<genui-component-(\d+)>/);
          if (component) {
            if (!silent)
              state2.push("html_inline", "", 0).content = componentHtml?.get(component[0]) || "";
            state2.pos += component[0].length;
            return true;
          }
          const m = src.match(/^<(Chart|AsyncImageGroup)\b[\s\S]*?\/>/i);
          if (m) {
            if (!silent)
              state2.push("text", "", 0).content = m[1].toLowerCase() === "chart" ? "[图表未导出]" : "[图片未导出]";
            state2.pos += m[0].length;
            return true;
          }
          const t = src.match(/^<\/?(?:text|caption|box|row|icon)\b[^<>]*>/i);
          if (!t) return false;
          state2.pos += t[0].length;
          return true;
        }
      );
      renderer.renderer.rules.image = (tokens, i) => "[图片未导出：" + esc(tokens[i].content || "图片") + "]";
      renderer.renderer.rules.fence = (tokens, i) => codeBlockHtml(tokens[i].info || "", esc(tokens[i].content || "")) + "\n";
      renderer.renderer.rules.code_block = (tokens, i) => codeBlockHtml("", esc(tokens[i].content || "")) + "\n";
    }
    componentHtml = protectedComponents.html;
    try {
      return renderer.render(s);
    } finally {
      componentHtml = void 0;
    }
  }
  function html(n) {
    if ("text" in n && n.raw) return renderRaw(n.text);
    if ("text" in n && n.math && typeof katex !== "undefined") {
      const display = n.text.startsWith("\n$$");
      const tex = display ? n.text.trim().slice(2, -2).trim() : n.text.slice(1, -1);
      return katex.renderToString(tex, {
        displayMode: display,
        output: "mathml",
        throwOnError: false,
        trust: false
      });
    }
    if ("text" in n) return esc(n.text);
    if (n.k === "br" || n.k === "hr") return "<" + n.k + ">";
    if (n.k === "pre") return codeBlockHtml(n.lang || "", esc(plain(n)));
    return "<" + n.k + (n.href ? ' href="' + esc(n.href) + '" rel="noreferrer noopener"' : "") + ">" + n.c.map(html).join("") + "</" + n.k + ">";
  }
  function plain(n) {
    return "text" in n ? n.raw ? cleanBadges(cleanComponents(cleanBoxes(n.text))) : n.text : n.k === "br" ? "\n" : n.c.map(plain).join("");
  }
  const block = new Set(
    "div p pre blockquote ul ol li table h1 h2 h3 h4 h5 h6 hr".split(" ")
  );
  const longTick = (s) => Math.max(0, ...(s.match(/[\u0060]+/g) || []).map((t) => t.length));
  function md(n) {
    if ("text" in n && n.math) return n.text;
    if ("text" in n && n.raw)
      return cleanBadges(cleanComponents(cleanBoxes(n.text)));
    if ("text" in n) return n.text.replace(/[\\*_~<>\u0060\[\]]/g, "\\$&");
    const v = () => n.c.map(md).join("");
    switch (n.k) {
      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6":
        return "\n\n" + "#".repeat(Math.min(6, Number(n.k[1]) + 1)) + " " + v().trim() + "\n\n";
      case "pre": {
        const s = plain(n), f = tick.repeat(Math.max(3, 1 + longTick(s)));
        return "\n\n" + f + (n.lang || "") + "\n" + s.replace(/\n$/, "") + "\n" + f + "\n\n";
      }
      case "code": {
        const s = plain(n), f = tick.repeat(1 + longTick(s));
        return f + (/^[\u0060 ]|[\u0060 ]$/.test(s) ? " " + s + " " : s) + f;
      }
      case "strong":
        return "**" + v() + "**";
      case "em":
        return "_" + v() + "_";
      case "del":
      case "s":
        return "~~" + v() + "~~";
      case "a":
        return n.href ? "[" + (v() || n.href) + "](<" + n.href.replace(/>/g, "%3E") + ">)" : v();
      case "br":
        return "  \n";
      case "hr":
        return "\n\n---\n\n";
      case "ul":
      case "ol":
        return "\n\n" + n.c.filter((a) => "k" in a && a.k === "li").map((x, i) => {
          const p = n.k === "ol" ? i + 1 + ". " : "- ";
          return p + md(x).trim().replace(/\n/g, "\n" + " ".repeat(p.length));
        }).join("\n") + "\n\n";
      case "blockquote":
        return "\n\n" + v().trim().split("\n").map((l) => "> " + l).join("\n") + "\n\n";
      case "table": {
        const rows = [];
        const visit = (x) => {
          if (!("k" in x)) return;
          if (x.k === "tr")
            rows.push(
              x.c.filter((y) => "k" in y && (y.k === "td" || y.k === "th")).map(
                (c) => md(c).trim().replace(/\|/g, "\\|").replace(/\n+/g, " ")
              )
            );
          else if (x.c) x.c.forEach(visit);
        };
        visit(n);
        if (!rows.length) return "";
        const w = Math.max(...rows.map((r) => r.length)), line = (r) => "| " + Array.from({ length: w }, (_, i) => r[i] || "").join(" | ") + " |";
        return "\n\n" + [
          line(rows[0]),
          line(Array(w).fill("---")),
          ...rows.slice(1).map(line)
        ].join("\n") + "\n\n";
      }
      default: {
        const s = v();
        return block.has(n.k) ? "\n\n" + s.trim() + "\n\n" : s;
      }
    }
  }
  const labels = { user: "问题", assistant: "回答" };
  const avatarMarks = {
    user: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="3.5" fill="currentColor"/><path fill="currentColor" d="M4.5 20.5c0-3.7 3.4-6.2 7.5-6.2s7.5 2.5 7.5 6.2v.5h-15z"/></svg>',
    assistant: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2.2l2.3 6.1 6.3 1.7-6.3 1.8L12 18l-2.3-6.2L3.4 10l6.3-1.7L12 2.2z"/><circle cx="18.2" cy="18" r="1.8" fill="currentColor"/></svg>'
  };
  const avatarNames = {
    user: "用户头像",
    assistant: "助手头像"
  };
  function avatar(role) {
    const key = role === "user" ? "user" : "assistant";
    return '<span class="avatar avatar-' + key + '" data-role="' + key + '" role="img" aria-label="' + avatarNames[key] + '">' + avatarMarks[key] + "</span>";
  }
  const style = ':root{color-scheme:light}*{box-sizing:border-box}body{max-width:900px;margin:36px auto;padding:0 24px;font:16px/1.65 system-ui,-apple-system,sans-serif;color:#142231;background:#fff;overflow-wrap:anywhere}h1{font-size:27px}small{color:#486076}article{margin:20px 0;padding:16px;border:1px solid #d6e0e9;border-radius:10px}article h1{font-size:26px}article h2{font-size:23px}article h3{font-size:21px}article h4{font-size:19px}article h5{font-size:18px}article h6{font-size:17px}pre{background:#f1f5f8;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere}code{font-family:ui-monospace,monospace}table{border-collapse:collapse;max-width:100%;width:100%;table-layout:fixed}td,th{border:1px solid #d6e0e9;padding:5px;text-align:left}blockquote{margin:8px 0;padding:0 12px;border-left:3px solid #a8bbce}a{color:#1b58a2}@page{size:A4;margin:16mm 13mm}@media print{body{margin:0;padding:0;max-width:none;font-size:10.5pt}article{border:none;margin:0 0 14pt;padding:0}h1,h2,h3{break-after:avoid-page}tr{break-inside:avoid-page}thead{display:table-header-group}}body{max-width:800px;color:#212121;background:#fff}article.user{border:0;background:#f4f4f4;border-radius:24px;max-width:80%;margin:24px 0 24px auto;padding:12px 20px}article.assistant{border:0;margin:24px 0;padding:0}article>h2:first-child{display:flex;align-items:center;gap:6px;font-size:13px;line-height:1.4;color:#676767;margin:0 0 8px}.avatar{display:inline-flex;align-items:center;justify-content:center;flex:0 0 20px;width:20px;height:20px;border-radius:50%;color:#fff;overflow:hidden}.avatar svg{display:block;width:20px;height:20px}.avatar-user{background:#1b58a2}.avatar-assistant{background:#142231}.genui-component{display:block;max-width:100%}.genui-card{display:block;margin:14px 0;padding:16px;border:1px solid #e5e7eb;border-radius:16px;background:#fff;box-shadow:0 1px 2px #0000000a}.genui-card>svg,.genui-component>svg{display:block;max-width:100%;height:auto}.genui-card>svg{width:100%}.genui-component>svg[width="100%"]{width:100%}.genui-row,.genui-box{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.genui-col,.genui-column,.genui-stack,.genui-list{display:flex;flex-direction:column;gap:8px}.genui-list-item{display:block}.genui-badge{display:inline-block;padding:1px 7px;border-radius:999px;background:#eef4fa;color:#385269;font-size:12px;line-height:1.5}.genui-spacer{display:inline-block;width:.75em}.genui-card .genui-spacer{width:1em}.genui-icon{display:inline-block;line-height:1;color:#486076}.code-block{margin:12px 0;border:1px solid #d6e0e9;border-radius:8px;background:#f1f5f8;overflow:hidden}.code-toolbar{display:none}.js .code-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid #d6e0e9;background:#e7eef4;color:#486076;font-size:12px;line-height:1.4}.code-language{font-family:ui-monospace,monospace}.copy-code{appearance:none;border:1px solid #b9c9d6;border-radius:6px;background:#fff;color:#1b58a2;font:inherit;line-height:1.4;padding:2px 10px;cursor:pointer}.copy-code:hover{background:#eef4fa}.copy-code:focus-visible{outline:2px solid #1b58a2;outline-offset:1px}.copy-code.copied{color:#17604d;border-color:#8bb9a7}.code-block pre{margin:0;padding:12px;border-radius:0;background:transparent}article.assistant p:not(:is(li,blockquote,table,pre) p):not(:has(math[display=block],.katex-display,section,eqn)){text-indent:2em;line-height:1.75;margin:.8em 0}article :is(h1,h2,h3,h4,h5,h6):not(article>h2:first-child){line-height:1.4;margin:1.2em 0 .5em}thead th{background:#f5f6f7;font-weight:600}@media print{.code-toolbar{display:none!important}.code-block{break-inside:avoid-page}.genui-card,.genui-component{break-inside:avoid-page}article.user{max-width:80%;margin:12pt 0 12pt auto;padding:8pt 12pt}article.assistant{margin:12pt 0;padding:0}}';
  const script = [
    "(function(){",
    "  document.documentElement.classList.add('js');",
    "  function fallbackCopy(text){",
    "    var area=document.createElement('textarea');",
    "    area.value=text;",
    "    area.setAttribute('readonly','');",
    "    area.style.cssText='position:fixed;top:0;left:-9999px;opacity:0';",
    "    document.body.appendChild(area);",
    "    var ok=false;",
    "    try{area.focus();area.select();area.setSelectionRange(0,area.value.length);ok=document.execCommand('copy');}catch(e){ok=false;}",
    "    area.remove();",
    "    return ok;",
    "  }",
    "  function copyText(text){",
    "    if(navigator.clipboard&&typeof navigator.clipboard.writeText==='function'){",
    "      var pending;",
    "      try{pending=navigator.clipboard.writeText(text);}catch(e){return Promise.resolve(fallbackCopy(text));}",
    "      if(pending&&typeof pending.then==='function')return pending.then(function(){return true;},function(){return fallbackCopy(text);});",
    "      return Promise.resolve(true);",
    "    }",
    "    return Promise.resolve(fallbackCopy(text));",
    "  }",
    "  document.addEventListener('click',function(event){",
    "    var target=event.target;",
    "    var button=target&&target.closest?target.closest('.copy-code'):null;",
    "    if(!button)return;",
    "    var block=button.closest('.code-block');",
    "    var code=block?block.querySelector('pre code'):null;",
    "    if(!code)return;",
    "    copyText(code.textContent||'').then(function(ok){",
    "      button.textContent=ok?'已复制':'复制失败';",
    "      button.classList.toggle('copied',ok);",
    "      if(button._copyTimer)clearTimeout(button._copyTimer);",
    "      button._copyTimer=setTimeout(function(){button.textContent='复制代码';button.classList.remove('copied');},1600);",
    "    });",
    "  });",
    "})();"
  ].join("\n");
  function footer(m) {
    return m.labels.length ? "[图片未导出：" + m.labels.join("、") + "]" : "";
  }
  function htmlFile(out) {
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; script-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;"><title>' + esc(out.title) + "</title><style>" + style + "</style><body><h1>" + esc(out.title) + "</h1><p><small>" + esc(out.meta) + "</small></p>" + out.ms.map(
      (m) => '<article class="' + m.role + '" data-role="' + m.role + '"><h2>' + avatar(m.role) + "<span>" + labels[m.role] + "</span></h2>" + html(m.content) + (footer(m) ? "<p>" + esc(footer(m)) + "</p>" : "") + "</article>"
    ).join("") + '<script type="text/javascript">' + script + "<\/script></body></html>";
  }
  function markdown(out) {
    return "# " + md({ text: out.title }) + "\n\n" + out.meta + "\n\n" + out.ms.map(
      (m) => "## " + labels[m.role] + "\n\n" + md(m.content).trim() + (footer(m) ? "\n\n" + md({ text: footer(m) }) : "")
    ).join("\n\n") + "\n";
  }
  new TextEncoder();
  const doc$1 = document;
  const pngWidth = 900, pngScale = 2, pngMaxHeight = 3e4, pngPadding = 48, pngMinScale = 0.1, pngSliceHeight = 2e3, pngMaxSliceHeight = 6e3;
  function planLongSlices(total, intervals) {
    if (!Number.isFinite(total) || total <= 0) throw Error("无效图片尺寸。");
    const merged = [];
    for (const [a0, b0] of [...intervals].map(
      ([a, b]) => [Math.max(0, Math.min(total, a)), Math.max(0, Math.min(total, b))]
    ).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
      const last = merged[merged.length - 1];
      if (last && a0 <= last[1]) last[1] = Math.max(last[1], b0);
      else merged.push([a0, b0]);
    }
    const parts = [];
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
  function longImageLayout(total, intervals) {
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
  async function pngFile(out, check, signal, progress = () => {
  }) {
    if (typeof html2canvas !== "function") throw Error("图片渲染依赖不可用");
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-same-origin");
    f.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:1400px;border:0;pointer-events:none";
    const ready = new Promise((ok, fail) => {
      f.onload = ok;
      f.onerror = fail;
    });
    f.srcdoc = htmlFile(out);
    document.body.appendChild(f);
    let target;
    try {
      await withTimeout((s) => abortable(ready, s), signal);
      const d = f.contentDocument;
      if (!d || !d.body) throw Error("无法创建图片渲染页面");
      if (d.fonts) await withTimeout((s) => abortable(d.fonts.ready, s), signal);
      const intervals = [], add = (r) => {
        if (r.width > 0 && r.height > 0) {
          if (r.left < 0 || r.right > 901)
            throw Error("内容超出图片宽度，请改用 HTML 或 PDF");
          intervals.push([Math.floor(r.top) - 2, Math.ceil(r.bottom) + 2]);
        }
      };
      const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
      let n;
      while (n = walker.nextNode()) {
        if (!n.nodeValue?.trim()) continue;
        const range = d.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) add(r);
      }
      for (const m of d.querySelectorAll("math, svg, hr"))
        add(m.getBoundingClientRect());
      const total = Math.ceil(
        Math.max(d.body.getBoundingClientRect().bottom + 36, d.body.scrollHeight)
      );
      const { parts, heights, scale, width, height } = longImageLayout(
        total,
        intervals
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
        const page = await html2canvas(d.documentElement, {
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
          logging: false
        });
        throwIfAborted(signal);
        if (page.width !== width || page.height !== heights[i])
          throw Error("图片画布尺寸异常。");
        if (intervals.some(([t, z]) => t < b && z > a)) {
          const pctx = page.getContext("2d");
          if (!pctx) throw Error("无法读取图片画布");
          const p = pctx.getImageData(0, 0, page.width, page.height).data;
          let ink = false;
          for (let i2 = 0; i2 < p.length; i2 += 4)
            if (p[i2] < 245 || p[i2 + 1] < 245 || p[i2 + 2] < 245) {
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
      const blob = await new Promise(
        (ok, no) => c.toBlob((x) => x ? ok(x) : no(Error("生成 PNG 失败")), "image/png")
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
  Uint32Array.from({ length: 256 }, (_, i) => {
    for (let j = 0; j < 8; j++) i = i & 1 ? 3988292384 ^ i >>> 1 : i >>> 1;
    return i;
  });
  function download(blob, name) {
    const url = URL.createObjectURL(blob), a = doc$1.createElement("a");
    a.href = url;
    a.download = name;
    doc$1.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 12e4);
  }
  function print(out, name = out.title) {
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
  function verifyBranch(records, visible) {
    const anchors = visible.filter((m) => m.stableId);
    if (anchors.length) assertApiBranch(records, anchors);
    return anchors.length >= 2 ? "matched" : "uncertain";
  }
  async function prepareHistory(source, origin, snapshot, signal, check, progress) {
    signal.throwIfAborted();
    check();
    const deadline = Date.now() + 3e3;
    let root2 = source.current();
    while (!root2 && Date.now() < deadline) {
      await delay(Math.min(100, deadline - Date.now()), signal);
      root2 = source.current();
    }
    signal.throwIfAborted();
    if (!root2) throw Error("未捕获当前会话请求，请刷新页面后重试。");
    const validate = () => {
      signal.throwIfAborted();
      const visible = check();
      if (source.current() !== root2)
        throw Error("会话数据已刷新，请重新打开导出。");
      return visible;
    };
    validate();
    const records = await loadHistory(
      root2,
      source.request.bind(source),
      origin,
      signal,
      validate,
      progress
    );
    verifyBranch(records, snapshot);
    const status = verifyBranch(records, validate());
    return {
      status,
      apply(selected, confirmed) {
        const latest = verifyBranch(records, validate());
        if (!confirmed && (status === "uncertain" || latest === "uncertain"))
          throw Error("可见消息不足，请重新核对后加载。");
        return {
          root: root2,
          records,
          selected: preserveSelection(snapshot, records, selected),
          uncertain: latest === "uncertain"
        };
      }
    };
  }
  const doc = document;
  let host, root, activeModal = null, ctl, closeActive = null, activeUrl;
  const E = (tag, txt = "", cls = "") => {
    const e = doc.createElement(tag);
    if (txt) e.textContent = txt;
    if (cls) e.className = cls;
    return e;
  };
  const button = (txt, fn, cls = "") => {
    const e = E("button", txt, cls);
    e.type = "button";
    e.addEventListener("click", fn);
    return e;
  };
  const sheet = ":host{all:initial;font:14px/1.45 system-ui,sans-serif;color:#142231}*{box-sizing:border-box}button,select{font:inherit;border:1px solid #aebdcc;border-radius:8px;background:#fff;color:#152336;padding:7px 10px;cursor:pointer}button:disabled,select:disabled{opacity:.5;cursor:default}.primary,.launch{background:#17604d;color:#fff;border:0}.launch{position:fixed;right:20px;bottom:115px;z-index:2147483645;box-shadow:0 2px 8px #0004}.back{position:fixed;inset:0;background:#0006;z-index:2147483646;display:grid;place-items:center}.pane{background:#fff;max-height:90vh;width:min(760px,95vw);padding:18px;border-radius:14px;display:grid;grid-template-rows:auto auto auto minmax(0,1fr) auto;gap:12px;box-shadow:0 12px 42px #0003}.line{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.list{overflow:auto;min-height:0;border:1px solid #d6e0e9;border-radius:8px}.round{padding:9px 10px;border-bottom:1px solid #e6edf2}.round:last-child{border-bottom:0}.row{display:flex;gap:8px;padding:4px 0}.snippet{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:95%}.status{color:#385269}.warning{color:#8e4312}h2{font-size:21px;margin:0 auto 0 0}.num{font-weight:bold}.foot{display:grid;gap:5px}.empty{padding:12px}";
  function mount() {
    if (!host && doc.body) {
      host = E("div");
      host.dataset.localChatExport = "";
      root = host.attachShadow({ mode: "open" });
      const css = E("style", sheet);
      root.append(css);
      ctl = button("导出会话", open, "launch");
      root.append(ctl);
      doc.body.append(host);
    }
    if (activeModal && activeUrl !== state()) closeActive?.();
    if (ctl) ctl.hidden = !route();
  }
  function open() {
    if (!route() || activeModal || !root) return;
    const shadow = root;
    const url = state(), controller = new AbortController(), signal = controller.signal;
    let ms = collect(), domSnapshot = ms, mode = "whole", selected = /* @__PURE__ */ new Set(), closed = false, busy = false, bulkAnswers = false;
    const prior = doc.activeElement;
    activeUrl = url;
    closeActive = close;
    const back = E("div", "", "back"), pane = E("section", "", "pane");
    back.append(pane);
    shadow.append(back);
    activeModal = back;
    pane.setAttribute("role", "dialog");
    pane.setAttribute("aria-modal", "true");
    pane.setAttribute("aria-label", "导出 ChatGPT 当前会话");
    const top = E("div", "", "line"), head = E("h2", "导出当前会话");
    top.append(head, button("关闭", close));
    const controls = E("div", "", "line"), modes = E("select");
    modes.setAttribute("aria-label", "导出范围");
    for (const [v, t] of Object.entries(scopeLabels)) {
      const e = E("option", t);
      e.value = v;
      modes.append(e);
    }
    let loading = null, pending = null, uncertain = false;
    const load = button("加载历史", () => {
      if (loading) cancelHistory();
      else void loadEarlier();
    }), useHistory = button("确认使用未核实的历史", () => {
      if (pending) applyHistory(pending, true);
    }), all = button("选择已加载的全部回答", () => {
      selected = answerSelection(ms);
      bulkAnswers = true;
      render();
    });
    const clear = button("清空选择", () => {
      selected.clear();
      bulkAnswers = false;
      render();
    });
    controls.append(modes, load, useHistory, all, clear);
    const msg = E("div", "", "status"), list = E("div", "", "list"), foot = E("div", "", "foot"), selection = E("div", "", "num");
    const actions = E("div", "", "line"), format = E("select");
    format.setAttribute("aria-label", "文件格式");
    for (const f of ["MD", "HTML", "PNG", "PDF"]) {
      const o = E("option", f);
      o.value = f;
      format.append(o);
    }
    const run = button("导出", doExport, "primary"), feedback = E("div", "", "status");
    feedback.setAttribute("aria-live", "polite");
    actions.append(format, run);
    foot.append(selection, actions, feedback);
    pane.append(top, controls, msg, list, foot);
    let apiRoot = null;
    const checkPage = () => {
      throwIfAborted(signal);
      if (closed || !route() || state() !== url)
        throw Error("已取消，或当前会话已切换。请重新打开导出。");
      if (streaming()) throw Error("回答仍在生成。请等待结束后重试。");
      const now = collect();
      assertVisibleSubset(domSnapshot, now);
      return now;
    };
    const check = () => {
      const now = checkPage();
      if (apiRoot) {
        if (capture?.current() !== apiRoot)
          throw Error("会话数据已刷新，请重新打开导出。");
        if (verifyBranch(ms, now) === "uncertain" && !uncertain)
          throw Error("可见消息不足，请重新打开导出。");
      }
    };
    function close() {
      closed = true;
      cancelHistory();
      controller.abort(new Error("已取消导出。"));
      activeModal = null;
      closeActive = null;
      back.remove();
      if (prior instanceof HTMLElement) prior.focus();
    }
    pane.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      if (e.key === "Tab") {
        const xs = [
          ...pane.querySelectorAll("button,select,input")
        ].filter((x) => !x.disabled && x.getClientRects().length);
        if (e.shiftKey && shadow.activeElement === xs[0]) {
          e.preventDefault();
          xs.at(-1)?.focus();
        } else if (!e.shiftKey && shadow.activeElement === xs.at(-1)) {
          e.preventDefault();
          xs[0]?.focus();
        }
      }
    });
    modes.addEventListener("change", () => {
      if (!Object.hasOwn(scopeLabels, modes.value)) return;
      mode = modes.value;
      if (mode === "answers") selected = answerSelection(ms, selected);
      render();
    });
    format.addEventListener("change", update);
    function sessionTitle() {
      const fromPage = conversationTitle();
      const fromApi = apiRoot?.root.title || capture?.current()?.root.title || "";
      const firstUser = ms.find((m) => m.role === "user");
      const fromMessage = firstUser ? plain(firstUser.content).replace(/\s+/g, " ").trim() : "";
      return fromPage || fromApi || fromMessage || "";
    }
    function currentScope() {
      return exportScope({
        messages: ms,
        mode,
        selected,
        bulkAnswers,
        historyApplied: !!apiRoot,
        conversationTitle: sessionTitle(),
        busy,
        printPreview: format.value === "PDF"
      });
    }
    function update() {
      const scope2 = currentScope();
      selection.textContent = "已选 " + scope2.questions + " 个问题、" + scope2.answers + " 个回答 · " + (apiRoot ? uncertain ? "历史分支未核实" : "页面锚点已匹配，历史分支未独立核实" : "当前可见分支") + " · 不含附件原件";
      run.disabled = !scope2.prepare;
      format.disabled = busy;
      modes.disabled = busy;
      load.hidden = !!apiRoot;
      load.disabled = busy;
      load.textContent = loading ? "取消加载" : "重试加载历史";
      useHistory.hidden = !pending;
      run.textContent = scope2.action;
      all.hidden = mode !== "answers";
      all.disabled = busy;
      clear.hidden = mode === "whole";
      clear.disabled = busy;
    }
    function render() {
      const y = list.scrollTop, rounds = [];
      list.replaceChildren();
      for (let i = 0; i < ms.length; i++) {
        if (ms[i].role === "user" || !rounds.length) rounds.push([]);
        rounds.at(-1).push(i);
      }
      if (!rounds.length)
        list.append(
          E(
            "div",
            "未识别到会话消息。可等待页面加载后重试；不会生成空文件。",
            "empty"
          )
        );
      const changed = () => {
        bulkAnswers = false;
        update();
      };
      function checkbox(initial, change, label) {
        const c = E("input");
        c.type = "checkbox";
        c.checked = initial;
        c.disabled = busy;
        c.setAttribute("aria-label", label);
        c.addEventListener("change", () => change(c.checked));
        return c;
      }
      for (const [j, g] of rounds.entries()) {
        const ids = g.filter((i) => eligible(mode, ms[i]));
        if (!ids.length) continue;
        const card = E("div", "", "round"), title = E("label", "", "line");
        if (mode === "select" && ids.length > 1) {
          const b = checkbox(
            ids.every((i) => selected.has(i)),
            (v) => {
              ids.forEach((i) => v ? selected.add(i) : selected.delete(i));
              changed();
              render();
            },
            "选择第 " + (j + 1) + " 轮"
          );
          b.indeterminate = ids.some((i) => selected.has(i)) && !b.checked;
          title.append(b);
        }
        title.append(E("strong", "第 " + (j + 1) + " 轮"));
        card.append(title);
        for (const i of ids) {
          const m = ms[i], label = E("label", "", "row"), preview = plain(m.content).replace(/\s+/g, " ").trim().slice(0, 200) || "[无可预览文本]";
          if (mode !== "whole")
            label.append(
              checkbox(
                selected.has(i),
                (v) => {
                  v ? selected.add(i) : selected.delete(i);
                  changed();
                  if (mode === "select") {
                    const group = title.querySelector("input");
                    if (group) {
                      group.checked = ids.every((k) => selected.has(k));
                      group.indeterminate = ids.some((k) => selected.has(k)) && !group.checked;
                    }
                  }
                },
                "第 " + (j + 1) + " 轮" + labels[m.role]
              )
            );
          label.append(E("span", labels[m.role] + "：" + preview, "snippet"));
          card.append(label);
        }
        list.append(card);
      }
      const meta = pagemeta(ms);
      msg.textContent = "当前识别 " + ms.length + " 条。" + (meta.gap ? "可见轮次编号不连续。" : "") + "网页无法独立核实历史是否完整；整段和全选回答将直接另存为部分记录。";
      list.scrollTop = y;
      update();
    }
    function cancelHistory() {
      loading?.abort();
      loading = null;
      pending = null;
      if (!closed) {
        feedback.textContent = "已取消加载，保留网页记录。";
        update();
      }
    }
    function failed(e) {
      loading = null;
      pending = null;
      feedback.textContent = e instanceof Error ? e.message : String(e);
      feedback.className = "warning";
      update();
    }
    function applyHistory(candidate, confirmed) {
      try {
        const next = candidate.apply(selected, confirmed);
        const lost = selected.size - next.selected.size;
        ms = next.records;
        selected = next.selected;
        apiRoot = next.root;
        uncertain = next.uncertain;
        loading = null;
        pending = null;
        bulkAnswers = false;
        feedback.className = lost || uncertain ? "warning" : "status";
        feedback.textContent = `已加载 ${ms.length} 条记录，历史完整性未核实。` + (lost ? `${lost} 条选择无法可靠匹配，请重新选择。` : "");
        render();
      } catch (e) {
        failed(e);
      }
    }
    async function loadEarlier() {
      if (busy || loading || !capture || apiRoot) return;
      const task = new AbortController();
      loading = task;
      feedback.className = "status";
      feedback.textContent = "正在获取历史，可继续选择或导出网页记录。";
      update();
      try {
        const candidate = await prepareHistory(
          capture,
          location.origin,
          domSnapshot,
          task.signal,
          checkPage,
          (n) => {
            if (loading === task) feedback.textContent = `正在加载第 ${n} 页…`;
          }
        );
        if (loading !== task) return;
        if (candidate.status === "uncertain") {
          pending = candidate;
          feedback.className = "warning";
          feedback.textContent = "可靠消息不足两条，无法核实分支。确认替换网页记录？无法匹配的选择不会保留。";
          update();
        } else applyHistory(candidate, false);
      } catch (e) {
        if (loading === task) failed(e);
      }
    }
    async function doExport() {
      const { prepare } = currentScope();
      if (!prepare) return;
      try {
        check();
        const f = format.value;
        const { out, name } = prepare(/* @__PURE__ */ new Date());
        if (loading) cancelHistory();
        busy = true;
        feedback.className = "status";
        feedback.textContent = "正在准备本地文件…";
        render();
        if (f === "PDF") {
          print(out, name);
          feedback.textContent = "请在打印预览选择「另存为 PDF」。关闭预览不代表已保存。";
        } else {
          let file, ext = f.toLowerCase();
          if (f === "MD")
            file = new Blob([markdown(out)], {
              type: "text/markdown;charset=utf-8"
            });
          else if (f === "HTML")
            file = new Blob([htmlFile(out)], { type: "text/html;charset=utf-8" });
          else {
            file = await pngFile(out, check, signal, (i, n) => {
              feedback.textContent = "正在生成 PNG 长图 " + i + "/" + n + " 段…";
            });
          }
          check();
          download(file, name + "." + ext);
          feedback.textContent = "已交给浏览器下载。";
        }
      } catch (e) {
        if (!closed) {
          feedback.textContent = e instanceof Error ? e.message : String(e);
          feedback.className = "warning";
        }
      } finally {
        if (!closed) {
          busy = false;
          render();
        }
      }
    }
    render();
    modes.focus();
    void loadEarlier();
  }
  const marker = /* @__PURE__ */ Symbol.for("local.chat-session-export.installed");
  const runtime = window;
  if (!runtime[marker]) {
    runtime[marker] = true;
    capture?.install();
    mount();
    setInterval(mount, 800);
  }
})();
