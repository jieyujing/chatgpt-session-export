// ==UserScript==
// @name         ChatGPT 单会话导出
// @namespace    local.chat-session-export
// @version      0.5.3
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
/*!
 * Phosphor Icons 2.1.1 — MIT License
 * Source: https://unpkg.com/@phosphor-icons/core@2.1.1/LICENSE
 * Copyright (c) 2023 Phosphor Icons
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(function() {
  "use strict";
  class TemplateSyntaxError extends Error {
    constructor(message) {
      super(message);
      this.name = "TemplateSyntaxError";
    }
  }
  const MAX_DEPTH = 32;
  const MAX_ITERATIONS = 1024;
  const MAX_OUTPUT = 1024 * 1024;
  const forbidden = /* @__PURE__ */ new Set(["__proto__", "prototype", "constructor"]);
  function fail(message) {
    throw new TemplateSyntaxError(message);
  }
  const isObject = (v) => typeof v === "object" && v !== null;
  const own = (value, key) => {
    if (forbidden.has(key) || value == null) return false;
    return typeof value === "string" || typeof value === "number" || Array.isArray(value) || isObject(value) ? Object.prototype.hasOwnProperty.call(value, key) : false;
  };
  function property(value, key) {
    if (!own(value, key)) fail("不支持的属性访问");
    const result = value[key];
    if (typeof result === "function") fail("不支持函数调用");
    return result;
  }
  function textValue(value) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      return String(value);
    if (value === null || value === void 0) return "";
    return fail("不支持的模板值");
  }
  function attrValue(value) {
    if (value === null || value === void 0) return fail("不支持的属性值");
    return textValue(value);
  }
  const escapeText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  class LiteralParser {
    constructor(source, scope2, depth = 0) {
      this.source = source;
      this.scope = scope2;
      if (depth > MAX_DEPTH || source.length > 16384) fail("表达式过于复杂");
      this.depth = depth;
    }
    source;
    scope;
    i = 0;
    depth;
    nested(work) {
      if (this.depth >= MAX_DEPTH) fail("表达式嵌套过深");
      this.depth++;
      try {
        return work();
      } finally {
        this.depth--;
      }
    }
    parse() {
      const value = this.additive();
      this.space();
      if (this.i !== this.source.length) fail("不支持的表达式");
      return value;
    }
    space() {
      while (/\s/.test(this.source[this.i] ?? "")) this.i++;
    }
    take(s) {
      this.space();
      if (this.source.startsWith(s, this.i)) {
        this.i += s.length;
        return true;
      }
      return false;
    }
    expect(s) {
      if (!this.take(s)) fail("表达式不完整");
    }
    additive() {
      let left = this.multiplicative();
      while (true) {
        const op = this.take("+") ? "+" : this.take("-") ? "-" : "";
        if (!op) return left;
        const right = this.multiplicative();
        if (op === "+" && (typeof left === "string" || typeof right === "string"))
          left = textValue(left) + textValue(right);
        else {
          if (typeof left !== "number" || typeof right !== "number" || !Number.isFinite(left) || !Number.isFinite(right))
            fail("运算类型不支持");
          left = op === "+" ? left + right : left - right;
          if (!Number.isFinite(left)) fail("运算结果无效");
        }
      }
    }
    multiplicative() {
      let left = this.unary();
      while (true) {
        const op = this.take("*") ? "*" : this.take("/") ? "/" : this.take("%") ? "%" : "";
        if (!op) return left;
        const right = this.unary();
        if (typeof left !== "number" || typeof right !== "number" || !Number.isFinite(left) || !Number.isFinite(right))
          fail("运算类型不支持");
        if ((op === "/" || op === "%") && right === 0) fail("无效的除以零");
        left = op === "*" ? left * right : op === "/" ? left / right : left % right;
        if (!Number.isFinite(left)) fail("运算结果无效");
      }
    }
    unary() {
      if (this.take("-")) {
        const n = this.nested(() => this.unary());
        if (typeof n !== "number") fail("需要数字");
        return -n;
      }
      if (this.take("+")) {
        const n = this.nested(() => this.unary());
        if (typeof n !== "number") fail("需要数字");
        return n;
      }
      if (this.take("!")) return !this.nested(() => this.unary());
      return this.member();
    }
    member() {
      let value = this.primary();
      while (true) {
        if (this.take(".")) {
          this.space();
          const m = /^[A-Za-z_$][\w$]*/.exec(this.source.slice(this.i));
          if (!m) fail("属性名无效");
          this.i += m[0].length;
          value = property(value, m[0]);
        } else if (this.take("[")) {
          const key = this.additive();
          this.expect("]");
          if (typeof key !== "string" && typeof key !== "number")
            fail("不支持的属性键");
          value = property(value, String(key));
        } else return value;
      }
    }
    primary() {
      this.space();
      const c = this.source[this.i];
      if (c === "(") {
        this.i++;
        const value = this.nested(() => this.additive());
        this.expect(")");
        return value;
      }
      if (c === "[") {
        this.i++;
        const out = [];
        while (!this.take("]")) {
          out.push(this.nested(() => this.additive()));
          if (!this.take(",")) {
            this.expect("]");
            break;
          }
        }
        return out;
      }
      if (c === "{") {
        this.i++;
        const out = /* @__PURE__ */ Object.create(null);
        while (!this.take("}")) {
          this.space();
          let key;
          const first = this.source[this.i];
          if (first === '"' || first === "'" || first === "`")
            key = this.string();
          else {
            const m2 = /^[A-Za-z_$][\w$]*|^\d+/.exec(this.source.slice(this.i));
            if (!m2) fail("属性键无效");
            this.i += m2[0].length;
            key = m2[0];
          }
          if (forbidden.has(key)) fail("属性键不允许");
          if (this.take(":")) out[key] = this.nested(() => this.additive());
          else {
            if (!this.scope.has(key)) fail("不支持的属性简写");
            out[key] = this.scope.get(key);
          }
          if (!this.take(",")) {
            this.expect("}");
            break;
          }
        }
        return out;
      }
      if (c === '"' || c === "'" || c === "`") return this.string();
      if (c !== void 0 && /[0-9.]/.test(c)) {
        const m2 = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(
          this.source.slice(this.i)
        );
        if (!m2) fail("数字无效");
        this.i += m2[0].length;
        const n = Number(m2[0]);
        if (!Number.isFinite(n)) fail("数字无效");
        return n;
      }
      const m = /^[A-Za-z_$][\w$]*/.exec(this.source.slice(this.i));
      if (!m) return fail("不支持的表达式");
      this.i += m[0].length;
      if (m[0] === "true") return true;
      if (m[0] === "false") return false;
      if (m[0] === "null") return null;
      if (m[0] === "undefined") return void 0;
      if (!this.scope.has(m[0])) fail("未知模板变量");
      return this.scope.get(m[0]);
    }
    string() {
      const quote = this.source[this.i++];
      let out = "";
      if (quote === "`") {
        while (this.i < this.source.length) {
          const c = this.source[this.i++];
          if (c === "`") return out;
          if (c === "\\") {
            out += this.escape();
            continue;
          }
          if (c === "$" && this.source[this.i] === "{") {
            this.i++;
            let depth = 1, start = this.i;
            while (this.i < this.source.length && depth) {
              const ch = this.source[this.i++];
              if (ch === '"' || ch === "'" || ch === "`") {
                this.skipString(ch);
                continue;
              }
              if (ch === "{") depth++;
              else if (ch === "}") depth--;
              if (!depth) break;
            }
            if (depth) fail("模板字符串未结束");
            out += textValue(
              new LiteralParser(
                this.source.slice(start, this.i - 1),
                this.scope,
                this.depth + 1
              ).parse()
            );
            continue;
          }
          out += c;
        }
        fail("模板字符串未结束");
      }
      while (this.i < this.source.length) {
        const c = this.source[this.i++];
        if (c === quote) return out;
        if (c === "\\") out += this.escape();
        else if (c === "\n" || c === "\r") fail("字符串未结束");
        else out += c;
      }
      fail("字符串未结束");
    }
    skipString(quote) {
      while (this.i < this.source.length) {
        const c = this.source[this.i++];
        if (c === "\\") this.i++;
        else if (c === quote) return;
      }
      fail("字符串未结束");
    }
    escape() {
      const c = this.source[this.i++] ?? "";
      const map = {
        n: "\n",
        r: "\r",
        t: "	",
        b: "\b",
        f: "\f",
        v: "\v",
        "0": "\0"
      };
      if (c in map) return map[c];
      if (c === "u" || c === "x") {
        const length = c === "u" ? 4 : 2, hex = this.source.slice(this.i, this.i + length);
        if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(hex)) fail("无效转义");
        this.i += length;
        return String.fromCodePoint(parseInt(hex, 16));
      }
      return c;
    }
  }
  function braceEnd(s, start) {
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (c === '"' || c === "'" || c === "`") {
        for (i++; i < s.length; i++) {
          if (s[i] === "\\") i++;
          else if (s[i] === c) break;
        }
        if (i >= s.length) fail("引号未结束");
      } else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return i;
    }
    return fail("花括号未结束");
  }
  function tagEnd(s, start) {
    let quote = "";
    for (let i = start + 1; i < s.length; i++) {
      const c = s[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === ">") return i;
      else if (c === "<") return -1;
    }
    return -1;
  }
  function scopeFor(vars, names, values) {
    const next = new Map(vars);
    names.forEach((name, i) => {
      if (forbidden.has(name)) fail("不支持的变量名");
      next.set(name, values[i]);
    });
    return next;
  }
  function evalExpr(expr, scope2) {
    return new LiteralParser(expr, scope2).parse();
  }
  function legacyExpression(value, scope2) {
    const trimmed = value.trim();
    if (!scope2.size || !/^[A-Za-z_$][\w$]*(?:\s*[+\-*/]|[.[])/.test(trimmed))
      return null;
    try {
      return attrValue(evalExpr(trimmed, scope2));
    } catch {
      return null;
    }
  }
  function interpolateString(value, scope2, quote) {
    let out = "";
    for (let i = 0; i < value.length; ) {
      if (value[i] === "$" && value[i + 1] === "{") {
        i++;
        continue;
      }
      if (value[i] === "{") {
        const end = braceEnd(value, i);
        const text = attrValue(evalExpr(value.slice(i + 1, end), scope2));
        if (text.includes(quote)) fail("属性值引号冲突");
        out += text;
        i = end + 1;
      } else {
        const c = value[i++];
        if (c === quote) fail("属性值引号冲突");
        out += c;
      }
    }
    return out;
  }
  function expandTag(raw, scope2) {
    const m = /^<\s*([A-Za-z][\w:.-]*)/.exec(raw);
    if (!m || /^<\s*\//.test(raw)) return raw;
    let out = raw.slice(0, m[0].length);
    let i = m[0].length;
    const end = raw.length - 1;
    while (i < end) {
      const c = raw[i];
      if (c === '"' || c === "'") {
        const stop = raw.indexOf(c, i + 1);
        if (stop < 0 || stop > end) fail("属性引号未结束");
        let value = raw.slice(i + 1, stop);
        if (value.includes("{")) value = interpolateString(value, scope2, c);
        else {
          const legacy = legacyExpression(value, scope2);
          if (legacy !== null) {
            if (legacy.includes('"') && legacy.includes("'"))
              fail("属性值引号冲突");
            const delim = legacy.includes('"') ? "'" : '"';
            out += delim + legacy + delim;
            i = stop + 1;
            continue;
          }
        }
        out += c + value + c;
        i = stop + 1;
      } else if (c === "{") {
        const stop = braceEnd(raw, i);
        const value = attrValue(evalExpr(raw.slice(i + 1, stop), scope2));
        if (value.includes('"') && value.includes("'")) fail("属性值引号冲突");
        const delim = value.includes('"') ? "'" : '"';
        const before = /^(.*?)(\s+)([A-Za-z_:][\w:.-]*)(\s*)=\s*$/.exec(out);
        if (!before) fail("不支持的属性表达式");
        out = before[1] + before[2] + before[3] + before[4] + "=" + delim + value + delim;
        i = stop + 1;
      } else {
        out += c;
        i++;
      }
    }
    return out + raw.slice(end);
  }
  function eachBounds(s, start) {
    let depth = 1;
    for (let i = start; i < s.length; ) {
      if (s.startsWith("<!--", i)) {
        const end = s.indexOf("-->", i + 4);
        if (end < 0) fail("注释未结束");
        i = end + 3;
        continue;
      }
      if (s[i] === "<") {
        const m = /^<\s*([A-Za-z][\w:.-]*)/.exec(s.slice(i));
        const end = tagEnd(s, i);
        if (!m || end < 0) {
          i++;
          continue;
        }
        if (/^<\s*(?:style|script)\b/i.test(s.slice(i)) && !/\/\s*>$/.test(s.slice(i, end + 1))) {
          const close = new RegExp(`</${m[1]}\\s*>`, "i").exec(s.slice(end + 1));
          if (!close) fail("原始文本块未结束");
          i = end + 1 + close.index + close[0].length;
          continue;
        }
        i = end + 1;
        continue;
      }
      if (s.startsWith("{#each", i)) {
        const header = s.slice(i, braceEnd(s, i) + 1);
        if (!/^\s*\{#each[\s]/.test(header)) fail("不支持块");
        depth++;
        i += header.length;
        continue;
      }
      const closing = /^\s*\{\s*\/each\s*\}/.exec(s.slice(i));
      if (closing) {
        if (--depth === 0)
          return {
            bodyEnd: i,
            bodyStart: start,
            closeEnd: i + closing[0].length
          };
        i += closing[0].length;
        continue;
      }
      i++;
    }
    return fail("each 块未闭合");
  }
  function range(s, scope2, context, depth) {
    if (depth > MAX_DEPTH) fail("模板嵌套过深");
    let out = "";
    const add = (v) => {
      context.chars += v.length;
      if (context.chars > MAX_OUTPUT) fail("模板输出过大");
      out += v;
    };
    for (let i = 0; i < s.length; ) {
      if (s.startsWith("{#each", i)) {
        const headerEnd = braceEnd(s, i);
        const header = s.slice(i + 6, headerEnd).match(
          /^([\s\S]*?)\s+as\s+([A-Za-z_$][\w$]*)(?:\s*,\s*([A-Za-z_$][\w$]*))?\s*$/
        );
        if (!header) fail("不支持的解构或 each 语法");
        const list = evalExpr(header[1], scope2);
        if (!Array.isArray(list)) fail("each 需要数组");
        if (list.length > MAX_ITERATIONS || context.iterations + list.length > MAX_ITERATIONS)
          fail("循环次数过多");
        const bounds = eachBounds(s, headerEnd + 1);
        const body = s.slice(bounds.bodyStart, bounds.bodyEnd);
        const names = header[3] ? [header[2], header[3]] : [header[2]];
        for (let j = 0; j < list.length; j++) {
          context.iterations++;
          add(
            range(body, scopeFor(scope2, names, [list[j], j]), context, depth + 1)
          );
        }
        i = bounds.closeEnd;
        continue;
      }
      if (/^\s*\{\s*\/each\s*\}/.test(s.slice(i))) fail("多余的 each 闭合");
      if (s.startsWith("<!--", i)) {
        const end = s.indexOf("-->", i + 4);
        if (end < 0) fail("注释未结束");
        add(s.slice(i, end + 3));
        i = end + 3;
        continue;
      }
      if (s[i] === "<") {
        const end = tagEnd(s, i);
        if (end < 0) {
          add(s[i++]);
          continue;
        }
        const tag = s.slice(i, end + 1);
        const rawText = /^<\s*(style|script)\b/i.exec(tag);
        if (rawText && !/\/\s*>$/.test(tag)) {
          const closing = new RegExp(`</${rawText[1]}\\s*>`, "i").exec(
            s.slice(end + 1)
          );
          if (!closing) fail("原始文本块未结束");
          const stop = end + 1 + closing.index + closing[0].length;
          add(s.slice(i, stop));
          i = stop;
          continue;
        }
        add(expandTag(tag, scope2));
        i = end + 1;
        continue;
      }
      if (s[i] === "{") {
        const end = braceEnd(s, i);
        add(escapeText(textValue(evalExpr(s.slice(i + 1, end), scope2))));
        i = end + 1;
        continue;
      }
      const next = s.slice(i).search(/[<{]/);
      if (next === 0) {
        add(s[i++]);
        continue;
      }
      if (next < 0) {
        add(s.slice(i));
        break;
      }
      add(s.slice(i, i + next));
      i += next;
    }
    return out;
  }
  function expandStaticTemplates(raw) {
    if (!raw.includes("{#each")) return raw;
    return range(raw, /* @__PURE__ */ new Map(), { iterations: 0, chars: 0 }, 0);
  }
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
      const lang = (start[1].match(/\blanguage=["']([a-z0-9_+.-]+)["']/i) || [])[1] || "";
      const rich = !lang && looksLikeGeneratedLayout(code);
      if (rich) {
        const richText = code.join("\n").trim();
        const titleStart = richText.search(/^\s*<title\b/i);
        const closeTitle = titleStart >= 0 ? richText.indexOf("</title>", titleStart) : -1;
        let badgeAt = j + 1;
        while (badgeAt < lines.length && !lines[badgeAt].trim()) badgeAt++;
        const badgeLine = badgeAt < lines.length && /^ {0,3}<badge\b[^>]*>[\s\S]*?<\/badge>\s*$/i.test(
          lines[badgeAt].trim()
        ) ? lines[badgeAt].trim() : "";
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
          const rows = code.map((line2) => line2.trim()).filter(Boolean).map((line2) => `<text>${line2}</text>`);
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
  function isTextLayout(lines) {
    const meaningful = lines.map((line) => line.trim()).filter(Boolean);
    return meaningful.length >= 2 && meaningful.every((line) => /^\*\*[^*\n]+\*\*(?:[：:].*)?$/.test(line));
  }
  function looksLikeGeneratedLayout(lines) {
    const text = lines.join("\n").trim();
    if (!text) return false;
    if (/<\/?(?:caption|badge|icon|card|grid|grid-item|spacer|box|row|col|column|stack)\b[^>]*>/i.test(
      text
    ) || /<title\s+[^>]*(?:size|color|tabularNums)\s*=/i.test(text) || /<Link\s+url=["'][^"']+["']\s+title=["'][^"']*["']\s*\/>/i.test(text))
      return true;
    return isTextLayout(lines);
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
          if (tag.name === "svg" && !tag.closing) {
            const block2 = readComponentBlock(s, i, tag);
            if (block2) {
              let expanded = null;
              try {
                expanded = expandStaticTemplates(block2.raw);
              } catch {
                out += "\n[图示包含无法静态展开的模板，未导出]\n";
                i = block2.end;
                continue;
              }
              if (expanded !== block2.raw) {
                out += "\n" + cleanComponents(expanded) + "\n";
                i = block2.end;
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
            "list-item",
            "grid",
            "grid-item",
            "button",
            "showcase"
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
          } else if (["badge", "icon", "text", "caption", "title"].includes(tag.name)) {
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
      if (raw[i - 1] === "(" && (raw.startsWith("<http://", i) || raw.startsWith("<https://", i))) {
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
      if (name === "showcase") {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-showcase"></span>' : '<span class="genui-showcase">';
        i = tag.end;
        continue;
      }
      if (name === "grid") {
        if (tag.closing) out += "</span>";
        else if (tag.selfClosing) out += '<span class="genui-grid"></span>';
        else {
          const attrs = parseTagAttributes(
            rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, "")
          );
          const read = (key) => {
            const value = unquoteExpression(
              attrs.find((a) => a.name === key)?.value || ""
            );
            return value;
          };
          const columns = read("columns");
          const gap = read("gap");
          const vars = [
            /^[1-6]$/.test(columns) ? `--genui-columns:${columns}` : "",
            /^\d+(?:\.\d+)?$/.test(gap) && Number(gap) <= 8 ? `--genui-gap:${gap}` : ""
          ].filter(Boolean);
          out += '<span class="genui-grid"' + (vars.length ? ` style="${vars.join(";")}"` : "") + ">";
        }
        i = tag.end;
        continue;
      }
      if (name === "grid-item") {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-grid-item"></span>' : '<span class="genui-grid-item">';
        i = tag.end;
        continue;
      }
      if (name === "title") {
        if (tag.closing) out += "</span>";
        else {
          const attrs = parseTagAttributes(
            rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, "")
          );
          const read = (key) => unquoteExpression(attrs.find((a) => a.name === key)?.value || "");
          const size = read("size");
          const color = read("color");
          const classes = ["genui-title"];
          if (/^(?:sm|md|lg|xl|2xl)$/.test(size))
            classes.push("genui-title--" + size);
          if (/^(?:success|warning|danger|info)$/.test(color))
            classes.push("genui-title--" + color);
          if (read("tabularNums") === "true") classes.push("genui-tabular");
          out += '<span class="' + classes.join(" ") + '">' + (tag.selfClosing ? "</span>" : "");
        }
        i = tag.end;
        continue;
      }
      if (name === "button") {
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-button"></span>' : '<span class="genui-button">';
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
        out += tag.closing ? "</span>" : tag.selfClosing ? '<span class="genui-text"></span>' : '<span class="' + (name === "caption" ? "genui-caption" : "genui-text") + '">';
        i = tag.end;
        continue;
      }
      if (name === "badge") {
        const attrs = parseTagAttributes(
          rawTag.replace(/^<[^\s/>]+/, "").replace(/\/?>$/, "")
        );
        const color = unquoteExpression(
          attrs.find((a) => a.name === "color")?.value || ""
        );
        const tone = /^(?:success|warning|danger|info)$/.test(color) ? " genui-badge--" + color : "";
        out += tag.closing ? "</span>" : tag.selfClosing ? `<span class="genui-badge${tone}"></span>` : `<span class="genui-badge${tone}">`;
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
      const el2 = node;
      const tag = el2.tagName.toLowerCase();
      if (droppedComponentTags.has(tag)) {
        el2.remove();
        continue;
      }
      if (!allowedComponentTags.has(tag)) {
        sanitizeComponentTree(el2);
        while (el2.firstChild) parent.insertBefore(el2.firstChild, el2);
        el2.remove();
        continue;
      }
      for (const attr of [...el2.attributes]) {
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
          el2.removeAttribute(attr.name);
          continue;
        }
        if (name === "href" || name === "xlink:href") {
          const v = value.trim();
          if (!v.startsWith("#") && !(tag === "a" && /^https?:\/\//i.test(v)))
            el2.removeAttribute(attr.name);
          continue;
        }
        if (name === "style") {
          const css = sanitizeCss(value);
          if (css.trim()) el2.setAttribute(attr.name, css);
          else el2.removeAttribute(attr.name);
          continue;
        }
        if (name === "class" || name === "id" || name === "role" || name === "xmlns" || name === "xmlns:xlink" || name.startsWith("data-") || name.startsWith("aria-"))
          continue;
        if (name.includes("{") || name.includes("}") || /javascript:/i.test(value) || /url\s*\(/i.test(value) && !/url\s*\(\s*['"]?#/i.test(value)) {
          el2.removeAttribute(attr.name);
          continue;
        }
      }
      if (tag === "a") {
        const href = el2.getAttribute("href") || "";
        if (/^https?:\/\//i.test(href)) {
          el2.setAttribute("target", "_blank");
          el2.setAttribute("rel", "noreferrer noopener");
        }
      }
      if (tag === "style") el2.textContent = sanitizeCss(el2.textContent || "");
      sanitizeComponentTree(el2);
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
    for (const el2 of root2.querySelectorAll("[id]")) {
      const oldId = el2.getAttribute("id");
      if (!oldId) continue;
      let newId = ids.get(oldId);
      if (!newId) {
        newId = namespace + "-id-" + counter++;
        ids.set(oldId, newId);
        el2.setAttribute("id", newId);
      } else {
        el2.setAttribute("id", namespace + "-id-" + counter++);
      }
    }
    return ids;
  }
  function rewriteComponentRefs(root2, ids) {
    if (!ids.size) return;
    for (const el2 of root2.querySelectorAll("*")) {
      for (const attr of [...el2.attributes]) {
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
        if (value !== attr.value) el2.setAttribute(attr.name, value);
      }
    }
  }
  let componentCounter = 0;
  function componentToHtml(raw) {
    let expanded;
    try {
      expanded = expandStaticTemplates(raw);
    } catch {
      return '<span class="genui-component"><span class="genui-placeholder">[图示包含无法静态展开的模板，未导出]</span></span>';
    }
    const markup = componentMarkup(expanded);
    if (typeof document === "undefined")
      return cleanComponents(expanded).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const tpl = document.createElement("template");
    tpl.innerHTML = markup;
    sanitizeComponentTree(tpl.content);
    renderInlineMarkdown(tpl.content);
    const scope2 = "genui-" + componentCounter++;
    const ids = namespaceIds(tpl.content, scope2);
    rewriteComponentRefs(tpl.content, ids);
    for (const style2 of tpl.content.querySelectorAll("style"))
      style2.textContent = scopeCss(style2.textContent || "", "." + scope2, ids);
    return '<span class="genui-component ' + scope2 + '" data-genui-scope="' + scope2 + '">' + tpl.innerHTML + "</span>";
  }
  function renderInlineMarkdown(parent) {
    const doc2 = parent.ownerDocument;
    if (!doc2) return;
    const walker = doc2.createTreeWalker(
      parent,
      doc2.defaultView?.NodeFilter.SHOW_TEXT ?? 4
    );
    const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const textNode = node;
      if (textNode.parentElement?.closest("pre,code,style") || !textNode.nodeValue)
        continue;
      if (/\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/.test(textNode.nodeValue))
        nodes.push(textNode);
    }
    for (const textNode of nodes) {
      const value = textNode.nodeValue || "";
      const fragment = doc2.createDocumentFragment();
      const pattern = /\*\*([^*\n]+?)\*\*|\[([^\]\n]+)\]\((?:<([^<>\n]+)>|([^)\s]+))\)/g;
      let last = 0;
      for (const match of value.matchAll(pattern)) {
        const at = match.index || 0;
        if (at > last) fragment.append(doc2.createTextNode(value.slice(last, at)));
        if (match[1] !== void 0) {
          const strong = doc2.createElement("strong");
          strong.textContent = match[1];
          fragment.append(strong);
          renderInlineMarkdown(strong);
        } else {
          const label = match[2];
          const href = match[3] ?? match[4];
          let url;
          try {
            url = new URL(href);
          } catch {
          }
          if (url && (url.protocol === "https:" || url.protocol === "http:")) {
            const anchor = doc2.createElement("a");
            anchor.href = url.href;
            anchor.target = "_blank";
            anchor.rel = "noreferrer noopener";
            anchor.textContent = label;
            fragment.append(anchor);
          } else {
            const span = doc2.createElement("span");
            span.className = "genui-attachment";
            span.textContent = label + "（附件未导出）";
            fragment.append(span);
          }
        }
        last = at + match[0].length;
      }
      if (last < value.length)
        fragment.append(doc2.createTextNode(value.slice(last)));
      textNode.replaceWith(fragment);
    }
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
        if (tag && !tag.closing && [
          "card",
          "svg",
          "grid",
          "button",
          "title",
          "caption",
          "badge",
          "showcase"
        ].includes(tag.name)) {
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
  function assertApiBranch(history2, visible) {
    if (!visible.length || visible.some((m) => !m.stableId))
      throw new Error("没有可靠的页面消息 ID，无法验证接口分支；保留网页记录。");
    const index = uniqueIndex(history2);
    uniqueIndex(visible);
    let last = -1;
    for (const m of visible) {
      const i = index.get(m.id);
      if (i === void 0 || i <= last || history2[i].role !== m.role)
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
  function contentText$1(n) {
    if ("text" in n) return n.raw ? cleanComponents(n.text) : n.text;
    return n.k === "br" ? " " : n.c.map(contentText$1).join("");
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
    const fallbackTitle = firstUser ? contentText$1(firstUser.content).replace(/\s+/g, " ").trim() : "";
    const title = Array.from(
      (conversationTitle2 || "").replace(/\s+/g, " ").trim() || fallbackTitle || "ChatGPT 会话"
    ).slice(0, 120).join("").trim() || "ChatGPT 会话";
    const action = printPreview ? "打开 PDF 打印预览" : partial ? "导出部分记录" : "导出选段";
    function filename(date) {
      const day = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
      ].join("-");
      const fileTitle = Array.from(
        title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "")
      ).slice(0, 80).join("").replace(/^-+|-+$/g, "") || "ChatGPT-会话";
      return `${fileTitle}-${day}${partial ? "-部分" : ""}`;
    }
    function prepare(date) {
      const label = partial ? "部分记录（历史完整性及分支未独立核实）" : "选段";
      const meta = `${label} · ${records.length} 条 · ${date.toLocaleString("zh-CN", { hour12: false })}`;
      const name = filename(date);
      return { out: { title, meta, ms: records }, name };
    }
    return {
      title,
      filename,
      questions,
      answers,
      partial,
      action,
      prepare: ready ? prepare : null
    };
  }
  const doc$3 = document, scope = "[data-message-author-role]", route = () => /^\/(?:g\/[^/]+\/)?c\/[a-z0-9-]+\/?$/i.test(location.pathname);
  const state = () => location.origin + location.pathname;
  const keep = new Set(
    "p div span h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li table thead tbody tfoot tr th td strong em del s kbd sub sup br hr a".split(
      " "
    )
  );
  const avoid = 'script,style,noscript,svg,iframe,canvas,button,input,textarea,select,form,[role="button"],[aria-hidden="true"],[hidden],.sr-only,.visually-hidden';
  function isDiagramSvg(el2) {
    if (el2.closest('button,[role="button"],a[download]')) return false;
    const labels2 = [
      ...el2.querySelectorAll("text, tspan, foreignObject, foreignobject")
    ].map((n) => n.textContent || "").join("").trim();
    if (labels2) return true;
    const shapes = el2.querySelectorAll(
      "rect, circle, ellipse, line, polyline, polygon, path, use"
    ).length;
    const viewBox = (el2.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    const w = parseFloat(el2.getAttribute("width") || "0");
    const h = parseFloat(el2.getAttribute("height") || "0");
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
    const modern = collectNewUiMessages();
    if (modern.length) return modern;
    const m = doc$3.querySelector("main");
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
      const role = n.getAttribute("data-message-author-role") === "assistant" || n.hasAttribute("data-response-body") ? "assistant" : "user", el2 = n.closest(
        '[data-turn-id],[data-testid^="conversation-turn-"],[data-turn-key]'
      ) || n;
      const id = n.getAttribute("data-message-id") || (n.getAttribute("data-response-body") && !/^(true|false)$/i.test(n.getAttribute("data-response-body") ?? "") ? n.getAttribute("data-response-body") : "") || el2.getAttribute("data-turn-id") || (el2.getAttribute("data-turn-key") || "snapshot-" + index) + ":" + role, tid = el2.getAttribute("data-testid") || "";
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
  function normalizeTimelineText(node) {
    let text = (node.textContent || "").replace(/\s+/g, " ").trim();
    text = text.replace(/^(?:you\s+said|said|您说|你说)\s*[:：]?\s*/i, "");
    return text;
  }
  function firstSearchMessageId(unit, fallback) {
    if (unit) {
      const holder2 = unit.hasAttribute("data-chatgpt-search-message-ids") ? unit : unit.querySelector("[data-chatgpt-search-message-ids]");
      const raw2 = holder2?.getAttribute("data-chatgpt-search-message-ids") || "";
      const id2 = raw2.trim().split(/\s+/)[0];
      if (id2) return id2;
    }
    const holder = fallback.closest("[data-chatgpt-search-message-ids]") || fallback.querySelector("[data-chatgpt-search-message-ids]");
    const raw = holder?.getAttribute("data-chatgpt-search-message-ids") || "";
    const id = raw.trim().split(/\s+/)[0];
    if (id) return id;
    return fallback.getAttribute("data-message-id") || fallback.getAttribute("data-chatgpt-selection-message-id") || fallback.closest("[data-chatgpt-selection-message-id]")?.getAttribute("data-chatgpt-selection-message-id") || "";
  }
  function activeThreadContainer() {
    if (typeof document.querySelectorAll !== "function") return null;
    const containers = [...document.querySelectorAll(".thread-scroll-container")];
    if (!containers.length) return null;
    if (containers.length === 1) return containers[0];
    const cid = /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(location.pathname)?.[1];
    if (cid) {
      const matching = containers.find(
        (container) => [
          ...container.querySelectorAll(
            "[data-chatgpt-selection-conversation-id]"
          )
        ].some(
          (el2) => el2.getAttribute("data-chatgpt-selection-conversation-id") === cid
        )
      );
      if (matching) return matching;
    }
    const visible = containers.filter((container) => {
      const el2 = container;
      return el2.clientHeight > 0 || el2.offsetParent !== null || el2.getBoundingClientRect().height > 0;
    });
    return visible.at(-1) || containers.at(-1) || null;
  }
  function newUiMessageIdentity(role, unit, fallback, turnKey, index) {
    const searchId = firstSearchMessageId(unit, fallback);
    const directId = fallback.getAttribute("data-message-id") || fallback.closest("[data-message-id]")?.getAttribute("data-message-id") || "";
    if (searchId || directId) return { id: searchId || directId, stableId: true };
    if (role === "user" && turnKey) return { id: turnKey, stableId: true };
    return {
      id: `${turnKey || `snapshot-${index}`}:${role}`,
      stableId: false
    };
  }
  function collectNewUiMessages() {
    const thread = activeThreadContainer();
    const root2 = thread || doc$3.querySelector("[data-rail-chat-transcript]") || doc$3.querySelector("main");
    if (!root2) return [];
    const turns = [...root2.querySelectorAll("[data-turn-key]")];
    if (!turns.length) return [];
    const cid = /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(location.pathname)?.[1];
    const out = [];
    turns.forEach((turn) => {
      const owner = turn.querySelector(
        "[data-chatgpt-selection-conversation-id]"
      );
      if (cid && owner && owner.getAttribute("data-chatgpt-selection-conversation-id") !== cid)
        return;
      const turnKey = turn.getAttribute("data-turn-key") || "";
      const userBubble = turn.querySelector("[data-user-message-bubble]");
      if (userBubble) {
        const userUnit = userBubble.closest(
          '[data-chatgpt-search-unit-key$=":user"]'
        ) || [
          ...turn.querySelectorAll('[data-chatgpt-search-unit-key$=":user"]')
        ].find((unit) => unit.contains(userBubble)) || null;
        const identity2 = newUiMessageIdentity(
          "user",
          userUnit,
          userBubble,
          turnKey,
          out.length
        );
        const body = userBubble.querySelector(".whitespace-pre-wrap,[data-message-text]") || userBubble;
        out.push({
          ...identity2,
          role: "user",
          source: "dom",
          seq: null,
          content: extract(body) || { k: "div", c: [] },
          labels: [...body.querySelectorAll("img[alt]")].map((image) => image.alt.trim()).filter(Boolean),
          body
        });
      }
      const assistantUnit = turn.querySelector(
        '[data-chatgpt-search-unit-key$=":assistant"]'
      );
      const assistantBody = assistantUnit?.querySelector(
        '[data-markdown-copy="contents"],[data-dil-response],[data-markdown-text-style="assistant-message"],.markdown'
      ) || turn.querySelector(
        '[data-markdown-text-style="assistant-message"],[data-markdown-copy="contents"],[data-dil-response],.markdown'
      ) || assistantUnit || turn.querySelector("[data-response-body]");
      if (!assistantBody) return;
      const identity = newUiMessageIdentity(
        "assistant",
        assistantUnit,
        assistantBody,
        turnKey,
        out.length
      );
      out.push({
        ...identity,
        role: "assistant",
        source: "dom",
        seq: null,
        content: extract(assistantBody) || { k: "div", c: [] },
        labels: [...assistantBody.querySelectorAll("img[alt]")].map((image) => image.alt.trim()).filter(Boolean),
        body: assistantBody
      });
    });
    return out;
  }
  function newUiTimelineTurns() {
    const thread = activeThreadContainer();
    const root2 = thread || doc$3.querySelector("main") || doc$3;
    const turns = [...root2.querySelectorAll("[data-turn-key]")];
    if (!turns.length) return [];
    const cid = /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(location.pathname)?.[1];
    const out = [];
    turns.forEach((turn, index) => {
      const bubble = turn.querySelector("[data-user-message-bubble]");
      if (!bubble) return;
      const owner = turn.querySelector(
        "[data-chatgpt-selection-conversation-id]"
      );
      if (cid && owner && owner.getAttribute("data-chatgpt-selection-conversation-id") !== cid)
        return;
      const turnKey = turn.getAttribute("data-turn-key") || "";
      const userUnit = bubble.closest(
        '[data-chatgpt-search-unit-key$=":user"]'
      ) || [
        ...turn.querySelectorAll('[data-chatgpt-search-unit-key$=":user"]')
      ].find((unit) => unit.contains(bubble)) || null;
      const messageId = firstSearchMessageId(userUnit, bubble);
      const stable = Boolean(messageId || turnKey);
      const id = messageId || turnKey || (turn.getAttribute("data-turn-key") || "snapshot-" + index) + ":user";
      out.push({
        id,
        stableId: stable,
        text: normalizeTimelineText(bubble),
        element: bubble,
        ...messageId ? { messageId } : {},
        ...turnKey ? { turnKey } : {}
      });
    });
    return out;
  }
  function timelineTurns() {
    const modern = newUiTimelineTurns();
    if (modern.length) return modern;
    const m = doc$3.querySelector("main") || activeThreadContainer();
    if (!m) return [];
    let nodes = [...m.querySelectorAll(scope)].filter(
      (n) => n.getAttribute("data-message-author-role") === "user" && !n.parentElement?.closest(scope)
    );
    if (!nodes.length)
      nodes = [...m.querySelectorAll("[data-user-message-bubble]")].filter(
        (n) => !n.parentElement?.closest(scope)
      );
    return nodes.map((n, index) => {
      const idContainer = n.closest(
        '[data-turn-id],[data-testid^="conversation-turn-"],[data-turn-key]'
      ) || n;
      const directId = n.getAttribute("data-message-id") || "";
      const containerId = idContainer.getAttribute("data-message-id") || "";
      const id = directId || containerId || idContainer.getAttribute("data-turn-id") || (idContainer.getAttribute("data-turn-key") || "snapshot-" + index) + ":user";
      const body = n.querySelector(".whitespace-pre-wrap,[data-message-text]") || n;
      return {
        id,
        stableId: Boolean(directId || containerId),
        text: normalizeTimelineText(body),
        element: n,
        ...directId || containerId ? { messageId: directId || containerId } : {}
      };
    });
  }
  function streaming() {
    return !!doc$3.querySelector(
      '[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="停止生成"]'
    );
  }
  function conversationTitle() {
    const raw = doc$3.title.replace(/\s+/g, " ").trim();
    if (raw) {
      const cleaned = raw.replace(/\s*[-–—|]\s*(?:ChatGPT|OpenAI)\s*$/i, "").replace(/^(?:ChatGPT|OpenAI)\s*[-–—|]\s*/i, "").trim();
      if (cleaned && !/^(?:ChatGPT|OpenAI)$/i.test(cleaned)) return cleaned;
    }
    const el2 = doc$3.querySelector(
      '[data-testid="conversation-title"], [data-testid*="conversation-title"]'
    );
    const text = el2?.textContent?.replace(/\s+/g, " ").trim() || "";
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
  const componentStyles = ".genui-title{display:block;font-weight:650;line-height:1.45;margin:2px 0 4px;color:#142231;overflow-wrap:anywhere}.genui-title--sm{font-size:13px}.genui-title--md{font-size:15px}.genui-title--lg{font-size:18px}.genui-title--xl{font-size:22px}.genui-title--2xl{font-size:26px}.genui-title--success{color:#17604d}.genui-title--warning{color:#8a4b08}.genui-title--danger{color:#9b2c22}.genui-title--info{color:#1e4e79}.genui-tabular{font-variant-numeric:tabular-nums}.genui-grid{display:grid;grid-template-columns:repeat(var(--genui-columns,2),minmax(0,1fr));gap:calc(var(--genui-gap,2) * 8px);margin:12px 0;align-items:stretch}.genui-grid-item{display:block;min-width:0;padding:10px 12px;border:1px solid #d6e0e9;border-radius:10px;background:#f8fafb;overflow-wrap:anywhere}.genui-grid-item>.genui-text,.genui-grid-item>.genui-caption{display:block}.genui-caption{display:block;color:#486076;font-size:13px;margin-top:2px}.genui-button{display:inline-flex;align-items:center;padding:7px 14px;border:1px solid #a9c8e4;border-radius:999px;color:#1b58a2;font-size:14px;font-weight:600}.genui-attachment{color:#486076}.genui-placeholder{color:#486076}.genui-component .genui-spacer{display:inline-block;width:.5em}.genui-showcase{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:16px;align-items:start;margin:8px 0 22px;color:#212121}.genui-component{text-indent:0}.genui-showcase>.genui-title{grid-column:1 / -1;font-size:20px;line-height:1.45;font-weight:700;margin:0 0 10px;color:#202123}.genui-showcase a{color:inherit;text-decoration:underline;text-underline-offset:4px;font-weight:650}.genui-showcase>.genui-text{grid-column:1;grid-row:2;display:block;margin:0;color:#212121;font-size:16px;line-height:1.75;text-indent:0}.genui-showcase>.genui-badge{grid-column:2;grid-row:2;align-self:start;margin-top:4px;white-space:nowrap}.genui-badge{vertical-align:middle}.genui-badge--success{background:#dcfce7;color:#166534}.genui-badge--warning{background:#fef3c7;color:#92400e}.genui-badge--danger{background:#fee2e2;color:#991b1b}.genui-badge--info{background:#e0f2fe;color:#075985}.genui-grid-item{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:16px 18px;box-shadow:0 1px 2px rgba(16,24,40,.03)}.genui-grid-item>.genui-box{display:flex;flex-direction:column;align-items:flex-start;gap:4px}.genui-grid-item .genui-text{color:#6b7280;font-size:13px;line-height:1.5}.genui-title--xl{font-size:24px;line-height:1.3;letter-spacing:-.015em}.genui-grid-item .genui-title--success{color:#047857}@media (max-width:520px){.genui-grid{grid-template-columns:1fr}.genui-showcase{grid-template-columns:1fr}.genui-showcase>.genui-text,.genui-showcase>.genui-badge{grid-column:1;grid-row:auto}.genui-showcase>.genui-badge{justify-self:start;margin-top:8px}}@media print{.genui-grid,.genui-grid-item,tr{break-inside:avoid-page}.genui-grid-item{border-color:#c9d5df}}";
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
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; script-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;"><title>' + esc(out.title) + "</title><style>" + style + componentStyles + "</style><body><h1>" + esc(out.title) + "</h1><p><small>" + esc(out.meta) + "</small></p>" + out.ms.map(
      (m) => '<article class="' + m.role + '" data-role="' + m.role + '"><h2>' + avatar(m.role) + "<span>" + labels[m.role] + "</span></h2>" + html(m.content) + (footer(m) ? "<p>" + esc(footer(m)) + "</p>" : "") + "</article>"
    ).join("") + '<script type="text/javascript">' + script + "<\/script></body></html>";
  }
  function markdown(out) {
    return "# " + md({ text: out.title }) + "\n\n" + out.meta + "\n\n" + out.ms.map(
      (m) => "## " + labels[m.role] + "\n\n" + md(m.content).trim() + (footer(m) ? "\n\n" + md({ text: footer(m) }) : "")
    ).join("\n\n") + "\n";
  }
  new TextEncoder();
  const doc$2 = document;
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
    const ready = new Promise((ok, fail2) => {
      f.onload = ok;
      f.onerror = fail2;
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
        const range2 = d.createRange();
        range2.selectNodeContents(n);
        for (const r of range2.getClientRects()) add(r);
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
          logging: false
        });
        void rendering.then(
          (page2) => {
            if (signal.aborted) page2.width = page2.height = 0;
          },
          () => {
          }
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
      const blob = await abortable(
        new Promise(
          (ok, no) => c.toBlob((x) => x ? ok(x) : no(Error("生成 PNG 失败")), "image/png")
        ),
        signal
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
    const url = URL.createObjectURL(blob), a = doc$2.createElement("a");
    a.href = url;
    a.download = name;
    doc$2.body.append(a);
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
  const historyJobs = /* @__PURE__ */ new Map();
  function abortReason(signal) {
    return signal.reason ?? new Error("已取消。");
  }
  function removeSubscriber(root2, job, subscriber, error) {
    if (!job.subscribers.delete(subscriber)) return;
    subscriber.signal.removeEventListener("abort", subscriber.onAbort);
    if (error !== void 0) subscriber.reject(error);
    if (!job.subscribers.size) {
      job.controller.abort(error ?? new Error("已取消。"));
      historyJobs.delete(root2);
    }
  }
  function startHistoryJob(root2, request, origin, job) {
    const check = () => {
      for (const subscriber of [...job.subscribers]) {
        if (subscriber.signal.aborted) {
          removeSubscriber(root2, job, subscriber, abortReason(subscriber.signal));
          continue;
        }
        try {
          subscriber.check();
        } catch (error) {
          removeSubscriber(root2, job, subscriber, error);
        }
      }
      if (!job.subscribers.size) throw new Error("已取消。");
    };
    const progress = (pages) => {
      job.pages = pages;
      for (const subscriber of job.subscribers) {
        try {
          subscriber.progress(pages);
        } catch {
        }
      }
    };
    void loadHistory(
      root2,
      request,
      origin,
      job.controller.signal,
      check,
      progress
    ).then((records) => {
      job.records = records;
      const subscribers = [...job.subscribers];
      job.subscribers.clear();
      for (const subscriber of subscribers) {
        subscriber.signal.removeEventListener("abort", subscriber.onAbort);
        subscriber.resolve(records);
      }
    }).catch((error) => {
      const subscribers = [...job.subscribers];
      job.subscribers.clear();
      historyJobs.delete(root2);
      for (const subscriber of subscribers) {
        subscriber.signal.removeEventListener("abort", subscriber.onAbort);
        subscriber.reject(error);
      }
    });
  }
  function peekHistory(root2) {
    return historyJobs.get(root2)?.records ?? null;
  }
  function loadHistoryShared(root2, request, origin, signal, check, progress) {
    const existing = historyJobs.get(root2);
    if (existing?.records) {
      try {
        if (signal.aborted) throw abortReason(signal);
        check();
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(existing.records);
    }
    let job = existing;
    if (!job) {
      for (const [key, old] of historyJobs)
        if (key !== root2 && !old.subscribers.size) historyJobs.delete(key);
      job = {
        controller: new AbortController(),
        subscribers: /* @__PURE__ */ new Set(),
        pages: 0,
        started: false
      };
      historyJobs.set(root2, job);
    }
    const ownJob = job;
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(abortReason(signal));
        return;
      }
      const subscriber = {
        signal,
        check,
        progress,
        resolve,
        reject,
        onAbort: () => removeSubscriber(root2, ownJob, subscriber, abortReason(signal))
      };
      ownJob.subscribers.add(subscriber);
      signal.addEventListener("abort", subscriber.onAbort, { once: true });
      if (ownJob.pages) {
        try {
          progress(ownJob.pages);
        } catch {
        }
      }
      if (!ownJob.started) {
        ownJob.started = true;
        startHistoryJob(root2, request, origin, ownJob);
      }
    });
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
    const records = await loadHistoryShared(
      root2,
      source.request.bind(source),
      origin,
      signal,
      () => {
        validate();
      },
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
  const paths = {
    "download-simple": "M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z",
    x: "M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z",
    "check-circle": "M173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34ZM232,128A104,104,0,1,1,128,24,104.11,104.11,0,0,1,232,128Zm-16,0a88,88,0,1,0-88,88A88.1,88.1,0,0,0,216,128Z",
    "warning-circle": "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm-8-80V80a8,8,0,0,1,16,0v56a8,8,0,0,1-16,0Zm20,36a12,12,0,1,1-12-12A12,12,0,0,1,140,172Z",
    info: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm16-40a8,8,0,0,1-8,8,16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40A8,8,0,0,1,144,176ZM112,84a12,12,0,1,1,12,12A12,12,0,0,1,112,84Z",
    "shield-check": "M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm0,72c0,37.07-13.66,67.16-40.6,89.42A129.3,129.3,0,0,1,128,223.62a128.25,128.25,0,0,1-38.92-21.81C61.82,179.51,48,149.3,48,112l0-56,160,0ZM82.34,141.66a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32l-56,56a8,8,0,0,1-11.32,0Z",
    "file-text": "M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z",
    "file-code": "M181.66,146.34a8,8,0,0,1,0,11.32l-24,24a8,8,0,0,1-11.32-11.32L164.69,152l-18.35-18.34a8,8,0,0,1,11.32-11.32Zm-72-24a8,8,0,0,0-11.32,0l-24,24a8,8,0,0,0,0,11.32l24,24a8,8,0,0,0,11.32-11.32L91.31,152l18.35-18.34A8,8,0,0,0,109.66,122.34ZM216,88V216a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V40A16,16,0,0,1,56,24h96a8,8,0,0,1,5.66,2.34l56,56A8,8,0,0,1,216,88Zm-56-8h28.69L160,51.31Zm40,136V96H152a8,8,0,0,1-8-8V40H56V216H200Z",
    "file-png": "M60,144H44a8,8,0,0,0-8,8v56a8,8,0,0,0,16,0v-8h8a28,28,0,0,0,0-56Zm0,40H52V160h8a12,12,0,0,1,0,24Zm164,16.87a8,8,0,0,1-2.22,5.53A30.06,30.06,0,0,1,200,216c-17.65,0-32-16.15-32-36s14.35-36,32-36a29.45,29.45,0,0,1,16.48,5.11,8,8,0,0,1-9,13.27A13.21,13.21,0,0,0,200,160c-8.82,0-16,9-16,20s7.18,20,16,20a13.57,13.57,0,0,0,8-2.72V192a8,8,0,0,1,0-16h8a8,8,0,0,1,8,8ZM156,152v56a8,8,0,0,1-5.56,7.62A7.91,7.91,0,0,1,148,216a8,8,0,0,1-6.51-3.35L116,177v31a8,8,0,0,1-16,0V152a8,8,0,0,1,14.51-4.65L140,183V152a8,8,0,0,1,16,0ZM48,120a8,8,0,0,0,8-8V40h88V88a8,8,0,0,0,8,8h48v16a8,8,0,0,0,16,0V88a8,8,0,0,0-2.34-5.66l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40v72A8,8,0,0,0,48,120ZM160,51.31,188.69,80H160Z",
    "file-pdf": "M224,152a8,8,0,0,1-8,8H192v16h16a8,8,0,0,1,0,16H192v16a8,8,0,0,1-16,0V152a8,8,0,0,1,8-8h32A8,8,0,0,1,224,152ZM92,172a28,28,0,0,1-28,28H56v8a8,8,0,0,1-16,0V152a8,8,0,0,1,8-8H64A28,28,0,0,1,92,172Zm-16,0a12,12,0,0,0-12-12H56v24h8A12,12,0,0,0,76,172Zm88,8a36,36,0,0,1-36,36H112a8,8,0,0,1-8-8V152a8,8,0,0,1,8-8h16A36,36,0,0,1,164,180Zm-16,0a20,20,0,0,0-20-20h-8v40h8A20,20,0,0,0,148,180ZM40,112V40A16,16,0,0,1,56,24h96a8,8,0,0,1,5.66,2.34l56,56A8,8,0,0,1,216,88v24a8,8,0,0,1-16,0V96H152a8,8,0,0,1-8-8V40H56v72a8,8,0,0,1-16,0ZM160,80h28.69L160,51.31Z",
    "arrow-clockwise": "M240,56v48a8,8,0,0,1-8,8H184a8,8,0,0,1,0-16H211.4L184.81,71.64l-.25-.24a80,80,0,1,0-1.67,114.78,8,8,0,0,1,11,11.63A95.44,95.44,0,0,1,128,224h-1.32A96,96,0,1,1,195.75,60L224,85.8V56a8,8,0,1,1,16,0Z",
    printer: "M214.67,72H200V40a8,8,0,0,0-8-8H64a8,8,0,0,0-8,8V72H41.33C27.36,72,16,82.77,16,96v80a8,8,0,0,0,8,8H56v32a8,8,0,0,0,8,8H192a8,8,0,0,0,8-8V184h32a8,8,0,0,0,8-8V96C240,82.77,228.64,72,214.67,72ZM72,48H184V72H72ZM184,208H72V160H184Zm40-40H200V152a8,8,0,0,0-8-8H64a8,8,0,0,0-8,8v16H32V96c0-4.41,4.19-8,9.33-8H214.67c5.14,0,9.33,3.59,9.33,8Zm-24-52a12,12,0,1,1-12-12A12,12,0,0,1,200,116Z",
    "list-checks": "M224,128a8,8,0,0,1-8,8H128a8,8,0,0,1,0-16h88A8,8,0,0,1,224,128ZM128,72h88a8,8,0,0,0,0-16H128a8,8,0,0,0,0,16Zm88,112H128a8,8,0,0,0,0,16h88a8,8,0,0,0,0-16ZM82.34,42.34,56,68.69,45.66,58.34A8,8,0,0,0,34.34,69.66l16,16a8,8,0,0,0,11.32,0l32-32A8,8,0,0,0,82.34,42.34Zm0,64L56,132.69,45.66,122.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Zm0,64L56,196.69,45.66,186.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Z",
    stack: "M230.91,172A8,8,0,0,1,228,182.91l-96,56a8,8,0,0,1-8.06,0l-96-56A8,8,0,0,1,36,169.09l92,53.65,92-53.65A8,8,0,0,1,230.91,172ZM220,121.09l-92,53.65L36,121.09A8,8,0,0,0,28,134.91l96,56a8,8,0,0,0,8.06,0l96-56A8,8,0,1,0,220,121.09ZM24,80a8,8,0,0,1,4-6.91l96-56a8,8,0,0,1,8.06,0l96,56a8,8,0,0,1,0,13.82l-96,56a8,8,0,0,1-8.06,0l-96-56A8,8,0,0,1,24,80Zm23.88,0L128,126.74,208.12,80,128,33.26Z",
    "chat-dots": "M116,128a12,12,0,1,1,12,12A12,12,0,0,1,116,128ZM84,140a12,12,0,1,0-12-12A12,12,0,0,0,84,140Zm88,0a12,12,0,1,0-12-12A12,12,0,0,0,172,140Zm60-76V192a16,16,0,0,1-16,16H83l-32.6,28.16-.09.07A15.89,15.89,0,0,1,40,240a16.13,16.13,0,0,1-6.8-1.52A15.85,15.85,0,0,1,24,224V64A16,16,0,0,1,40,48H216A16,16,0,0,1,232,64ZM40,224h0ZM216,64H40V224l34.77-30A8,8,0,0,1,80,192H216Z",
    check: "M229.66,69.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,180.69,218.34,58.34a8,8,0,0,1,11.32,11.32Z"
  };
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 256 256");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
  }
  const sheet = `
:host{
  --font-sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC","Helvetica Neue",Arial,sans-serif;
  --font-mono:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;

  /* 表面与文字 */
  --paper:#FBFAF6;
  --surface:#FFFFFF;
  --surface-2:#F4F2EC;
  --surface-3:#ECEAE2;
  --ink:#16251F;
  --ink-2:#46574F;
  --ink-3:#5F6F67;
  --line:#E4E1D7;
  --line-2:#D3D8D1;
  --line-strong:#AEBAB2;

  /* 品牌与状态 */
  --brand:#17604D;
  --brand-hover:#114C3D;
  --brand-active:#0D3D31;
  --brand-soft:#E8F2ED;
  --brand-soft-2:#CFE4DA;
  --on-brand:#FFFFFF;

  --amber-ink:#7A4207;
  --amber-bg:#FFF6E6;
  --amber-line:#EBCB93;
  --amber-solid:#9A4D08;
  --amber-solid-hover:#7C3E06;

  --danger-ink:#9B2C22;
  --danger-bg:#FDF0EE;
  --danger-line:#EFC4BD;

  --info-ink:#1E4E79;
  --info-bg:#EEF5FB;
  --info-line:#C4D8EA;

  --disabled-bg:#DEE3DE;
  --disabled-ink:#4D5D55;

  --focus:#0E6B57;
  --focus-ring:0 0 0 3px rgba(23,96,77,.30);

  /* 间距：4px 基准，8px 节奏 */
  --space-1:4px;
  --space-2:8px;
  --space-3:12px;
  --space-4:16px;
  --space-5:20px;
  --space-6:24px;
  --space-7:28px;
  --space-8:32px;
  --space-10:40px;

  /* 圆角 */
  --radius-xs:6px;
  --radius-sm:8px;
  --radius-md:10px;
  --radius-lg:12px;
  --radius-xl:16px;
  --radius-2xl:22px;
  --radius-full:999px;

  /* 字号 */
  --text-display:24px;
  --text-title:15px;
  --text-section:13.5px;
  --text-body:13px;
  --text-meta:12px;
  --text-micro:11.5px;

  /* 阴影与动效 */
  --shadow-dialog:0 32px 80px -16px rgba(8,26,19,.45),0 8px 24px rgba(8,26,19,.16);
  --shadow-card:0 1px 2px rgba(16,38,29,.05);
  --shadow-fab:0 6px 18px rgba(8,26,19,.22),0 1px 3px rgba(8,26,19,.16);
  --ease:cubic-bezier(.2,.7,.2,1);
  --dur-fast:120ms;
  --dur:180ms;
  --dur-slow:280ms;
}

:host {
  all: initial;
  display: block;
  position: relative;
  z-index: 2147483647;
  font-family: var(--font-sans);
  font-size: var(--text-body);
  font-weight: 400;
  line-height: 1.55;
  color: var(--ink);
  color-scheme: light;
  isolation: isolate;
  direction: ltr;
  text-align: left;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
*, *::before, *::after { box-sizing: border-box; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
button:disabled { cursor: not-allowed; }
[hidden] { display: none !important; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
.icon { width: 1em; height: 1em; display: inline-block; vertical-align: -.14em; flex: none; fill: currentColor; }

/* 入口按钮：保留宿主页右下角位置，降低存在感、强化可识别性 */
.launch-fab{
  position:fixed;right:24px;bottom:104px;z-index:2147483646;
  display:inline-flex;align-items:center;gap:8px;
  height:42px;padding:0 16px 0 14px;
  border:1px solid rgba(255,255,255,.16);border-radius:var(--radius-full);
  background:var(--brand);color:var(--on-brand);
  font-size:13.5px;font-weight:650;letter-spacing:.01em;
  box-shadow:var(--shadow-fab);
  transition:background var(--dur-fast),box-shadow var(--dur),transform var(--dur-fast);
}
.launch-fab:hover{background:var(--brand-hover);box-shadow:0 10px 24px rgba(8,26,19,.26)}
.launch-fab:active{transform:translateY(1px);background:var(--brand-active)}
.launch-fab:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.launch-fab .icon{font-size:17px}

/* ============================================================
   对话框外壳
   ============================================================ */
.back{
  position:fixed;inset:0;z-index:2147483647;
  display:flex;align-items:center;justify-content:center;
  padding:16px;background:rgba(9,20,16,.56);
  -webkit-backdrop-filter:blur(2.5px);backdrop-filter:blur(2.5px);
}
.dialog{
  width:min(960px,100%);height:min(800px,100%);
  display:flex;flex-direction:column;overflow:hidden;
  background:var(--paper);border:1px solid rgba(255,255,255,.6);
  border-radius:var(--radius-2xl);box-shadow:var(--shadow-dialog);
  animation:dialog-in var(--dur-slow) var(--ease);
}
@keyframes dialog-in{from{opacity:0;transform:translateY(10px) scale(.992)}to{opacity:1;transform:none}}
.dialog-head{
  display:flex;align-items:flex-start;justify-content:space-between;gap:16px;
  padding:22px 28px 18px;border-bottom:1px solid var(--line);
  background:linear-gradient(180deg,#FCFBF8 0%,var(--paper) 100%);
}
.head-copy{min-width:0}
.eyebrow{
  display:inline-flex;align-items:center;gap:6px;
  font-size:var(--text-micro);font-weight:650;letter-spacing:.05em;color:var(--brand);
}
.eyebrow .icon{font-size:14px}
.dialog h2{
  margin:6px 0 4px;font-size:var(--text-display);line-height:1.3;
  font-weight:680;letter-spacing:-.015em;color:var(--ink);
}
.session-title{
  margin:0;display:flex;align-items:center;gap:8px;min-width:0;
  font-size:12.5px;line-height:20px;color:var(--ink-2);
}
.session-label{
  flex:none;font-size:11px;font-weight:600;color:var(--ink-3);
  padding:0 6px;height:20px;display:inline-flex;align-items:center;
  border:1px solid var(--line-2);border-radius:5px;background:var(--surface);
}
.session-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dialog-body{flex:1;min-height:0;padding:18px 28px 24px}
.workspace{
  display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:24px;
  height:100%;min-height:0;
}
.main{display:flex;flex-direction:column;gap:10px;min-width:0;min-height:0}

/* ============================================================
   范围切换（分段单选）
   ============================================================ */
.scope-fieldset{border:0;padding:0;margin:0;min-width:0}
.segmented{
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;
  padding:4px;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--radius-lg);
}
.seg{position:relative;display:block;cursor:pointer}
.seg input{
  position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;
}
.seg > span{
  display:flex;align-items:center;justify-content:center;gap:6px;
  height:36px;padding:0 6px;border-radius:9px;
  font-size:var(--text-section);font-weight:620;color:var(--ink-2);white-space:nowrap;
  transition:background var(--dur-fast),color var(--dur-fast),box-shadow var(--dur-fast);
}
.seg > span .icon{font-size:15px;opacity:.8}
.seg:hover input:not(:disabled) + span{background:rgba(255,255,255,.6);color:var(--ink)}
.seg input:checked + span{
  background:var(--surface);color:var(--brand);
  box-shadow:0 1px 2px rgba(16,38,29,.10),0 0 0 1px rgba(16,38,29,.05);
}
.seg input:focus-visible + span{outline:2px solid var(--focus);outline-offset:2px}
.seg input:disabled{cursor:not-allowed}
.seg input:disabled + span{opacity:.55}
.scope-hint{margin:7px 2px 0;font-size:12.5px;line-height:19px;color:var(--ink-3);min-height:19px}

/* ============================================================
   提示条 / 状态卡（历史加载、导出反馈）
   ============================================================ */
.history-region{display:flex;flex-direction:column;gap:8px;outline:none}
.notice{
  display:flex;align-items:flex-start;gap:10px;
  padding:10px 12px;border:1px solid var(--line);border-radius:var(--radius-md);
  background:var(--surface);font-size:12.5px;line-height:19px;
}
.notice > .icon,.notice > .spinner{margin-top:2px;font-size:16px}
.notice-body{min-width:0;flex:1}
.notice-title{font-size:13px;font-weight:650;line-height:20px;color:var(--ink);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.notice-desc{color:var(--ink-2);margin-top:1px}
.notice-desc strong{font-weight:650;color:inherit}
.notice-hint{color:var(--ink-3);font-size:12px;margin-top:3px}
.notice-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:7px}
.notice--loading{background:var(--surface);border-color:var(--line)}
.notice--success{background:var(--brand-soft);border-color:var(--brand-soft-2)}
.notice--success .notice-title{color:#104535}
.notice--success .notice-desc{color:#2C5547}
.notice--warn{background:var(--amber-bg);border-color:var(--amber-line)}
.notice--warn .notice-title,.notice--warn > .icon{color:var(--amber-ink)}
.notice--warn .notice-desc{color:#6A4317}
.notice--error{background:var(--danger-bg);border-color:var(--danger-line)}
.notice--error .notice-title,.notice--error > .icon{color:var(--danger-ink)}
.notice--error .notice-desc{color:#78312A}
.notice--info{background:var(--info-bg);border-color:var(--info-line)}
.notice--info .notice-title,.notice--info > .icon{color:var(--info-ink)}
.notice--info .notice-desc{color:#2E4C68}
.lost-note{
  display:flex;align-items:flex-start;gap:6px;margin-top:6px;padding-top:6px;
  border-top:1px dashed rgba(122,66,7,.3);color:var(--amber-ink);font-weight:550;
}
.lost-note .icon{margin-top:2px;font-size:14px}

.spinner{
  display:inline-block;width:15px;height:15px;flex:none;border-radius:50%;
  border:2px solid var(--brand-soft-2);border-top-color:var(--brand);
  animation:spin .8s linear infinite;
}
.spinner--on-brand{border-color:rgba(255,255,255,.35);border-top-color:#fff}
@keyframes spin{to{transform:rotate(360deg)}}

/* ============================================================
   列表工具栏与消息列表
   ============================================================ */
.list-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:28px;padding:0 2px}
.toolbar-left{display:flex;align-items:baseline;gap:8px;min-width:0}
.list-title{font-size:13px;font-weight:650;color:var(--ink);white-space:nowrap}
.list-count{font-size:12px;color:var(--ink-3);white-space:nowrap}
.toolbar-right{display:flex;align-items:center;gap:2px;flex-wrap:wrap;justify-content:flex-end}
.toolbar-hint{font-size:12px;color:var(--ink-3)}
.link-btn{
  display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;
  border:1px solid transparent;border-radius:7px;background:transparent;
  font-size:12.5px;font-weight:620;color:var(--brand);white-space:nowrap;
  transition:background var(--dur-fast),color var(--dur-fast);
}
.link-btn .icon{font-size:15px}
.link-btn:hover:not(:disabled){background:var(--brand-soft)}
.link-btn:active:not(:disabled){background:var(--brand-soft-2)}
.link-btn:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.link-btn:disabled{color:#66776D;opacity:.8}

.message-scroll{
  flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;
  margin:0 -8px;padding:2px 8px 6px;scrollbar-gutter:stable;
  outline:none;scrollbar-width:thin;scrollbar-color:#C9D2CB transparent;
}
.message-scroll::-webkit-scrollbar{width:8px}
.message-scroll::-webkit-scrollbar-thumb{background:#C9D2CB;border-radius:8px;border:2px solid transparent;background-clip:padding-box}
.message-list{display:flex;flex-direction:column;gap:8px}

.round{
  background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-lg);
  padding:8px 8px 4px;box-shadow:var(--shadow-card);
  transition:border-color var(--dur-fast),box-shadow var(--dur-fast);
}
.round:hover{border-color:var(--line-2)}
.round.has-selection{border-color:var(--brand-soft-2)}
.round-head{display:flex;align-items:center;gap:4px;padding:0 4px 4px;min-height:26px}
.round-check{margin-left:-2px}
.round-index{font-size:12px;font-weight:650;color:var(--ink-2);letter-spacing:.01em}
.round-rule{flex:1;height:1px;background:var(--line);margin:0 4px}
.round-count{font-size:11.5px;color:var(--ink-3);white-space:nowrap;font-variant-numeric:tabular-nums}
.round-body{display:flex;flex-direction:column}
.msg-row{
  display:flex;align-items:flex-start;gap:8px;
  min-height:44px;padding:7px 6px;border-radius:var(--radius-sm);
  transition:background var(--dur-fast);
}
.msg-row + .msg-row{box-shadow:inset 0 1px 0 #F0EEE6}
label.msg-row{cursor:pointer}
label.msg-row:hover{background:#F7F6F1}
label.msg-row.is-selected{background:#F1F7F3}
label.msg-row:active{background:var(--brand-soft)}
.msg-row .role{
  flex:none;display:inline-flex;align-items:center;justify-content:center;
  height:22px;min-width:38px;padding:0 7px;margin-top:0;
  border-radius:6px;font-size:11.5px;font-weight:650;line-height:1;
}
.role--user{background:#F1EEE6;color:#5A5341;border:1px solid #E6E1D3}
.role--assistant{background:var(--brand-soft);color:#15513F;border:1px solid var(--brand-soft-2)}
.snippet{
  flex:1;min-width:0;margin:0;font-size:13px;line-height:20px;color:var(--ink-2);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
  overflow-wrap:anywhere;
}
.msg-row.is-selected .snippet{color:var(--ink)}

/* 自定义复选框：视觉 18px，命中区 28px，整行可点 */
.check{
  position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;
  width:28px;height:28px;margin:-4px -3px -4px -4px;cursor:pointer;
}
.check input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.check .box{
  width:18px;height:18px;border:1.5px solid #8FA198;border-radius:5px;background:var(--surface);
  display:grid;place-items:center;color:#fff;
  transition:background var(--dur-fast),border-color var(--dur-fast),box-shadow var(--dur-fast);
}
.check:hover input:not(:disabled) + .box{border-color:var(--brand);box-shadow:0 0 0 3px rgba(23,96,77,.10)}
.check input:checked + .box,.check input:indeterminate + .box{background:var(--brand);border-color:var(--brand)}
.check input:checked + .box::after{
  content:"";width:9px;height:5px;border-left:2px solid #fff;border-bottom:2px solid #fff;
  transform:rotate(-45deg) translate(1px,-1px);
}
.check input:indeterminate + .box::after{content:"";width:9px;height:2px;border-radius:2px;background:#fff}
.check input:focus-visible + .box{outline:2px solid var(--focus);outline-offset:2px}
.check input:disabled + .box{opacity:.5;background:var(--surface-2)}
.check input:disabled:checked + .box,.check input:disabled:indeterminate + .box{background:#6F8E80;border-color:#6F8E80;opacity:.8}
.check input:disabled ~ *{cursor:not-allowed}

/* 空状态 */
.empty-state{
  min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;
  text-align:center;padding:28px 20px 36px;gap:6px;
}
.empty-icon{
  width:56px;height:56px;border-radius:18px;display:grid;place-items:center;
  background:var(--brand-soft);color:var(--brand);font-size:28px;margin-bottom:6px;
  box-shadow:inset 0 0 0 1px var(--brand-soft-2);
}
.empty-state h3{margin:0;font-size:15px;font-weight:650;color:var(--ink)}
.empty-state p{margin:0;max-width:280px;font-size:12.5px;line-height:20px;color:var(--ink-2)}
.empty-state .btn{margin-top:10px}

/* ============================================================
   右侧：摘要、格式、反馈与主操作
   ============================================================ */
.rail{
  display:flex;flex-direction:column;gap:16px;min-height:0;height:100%;
  padding:16px;overflow-y:auto;overscroll-behavior:contain;
  background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-xl);
  box-shadow:var(--shadow-card);scrollbar-width:thin;scrollbar-color:#C9D2CB transparent;
}
.rail > *{flex:none}
.rail-label{
  font-size:11.5px;font-weight:680;letter-spacing:.06em;color:var(--ink-3);
  display:block;padding:0;
}
.summary-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:24px}
.badge{
  display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;
  border-radius:var(--radius-full);font-size:11.5px;font-weight:650;line-height:1;white-space:nowrap;
  border:1px solid transparent;
}
.badge .icon{font-size:12px}
.badge--partial{background:var(--amber-bg);border-color:var(--amber-line);color:var(--amber-ink)}
.badge--visible{background:var(--brand-soft);border-color:var(--brand-soft-2);color:#15513F}
.badge--muted{background:var(--surface-2);border-color:var(--line);color:var(--ink-3)}
.counts{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0 10px}
.count{
  display:flex;align-items:baseline;gap:5px;padding:9px 11px;
  background:var(--surface-2);border-radius:var(--radius-md);min-width:0;
}
.count-num{
  font-size:26px;line-height:32px;font-weight:680;letter-spacing:-.03em;color:var(--ink);
  font-variant-numeric:tabular-nums;
}
.count-label{font-size:12px;color:var(--ink-2);white-space:nowrap}
.summary-note{margin:0;font-size:12.5px;line-height:19px;color:var(--ink-2)}
.filename-row{
  display:flex;flex-direction:column;gap:3px;margin-top:10px;padding-top:10px;
  border-top:1px dashed var(--line);
}
.filename-label{font-size:11px;font-weight:600;color:var(--ink-3);letter-spacing:.02em}
.filename-code{
  display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-family:var(--font-mono);font-size:11px;line-height:17px;color:var(--ink-2);
}

.format-fieldset{border:0;padding:0;margin:0;min-width:0}
.format-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
.format-card{
  position:relative;display:flex;flex-direction:column;gap:5px;min-height:76px;
  padding:10px 10px 9px;background:var(--surface);border:1px solid var(--line);
  border-radius:var(--radius-md);cursor:pointer;
  transition:border-color var(--dur-fast),background var(--dur-fast),box-shadow var(--dur-fast);
}
.format-card input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.format-card:hover{border-color:var(--line-strong);background:#FCFBF8}
.fc-top{display:flex;align-items:center;gap:6px;padding-right:16px;min-width:0}
.fc-icon{font-size:17px;color:var(--ink-2);display:inline-flex}
.fc-title{font-size:12.5px;font-weight:650;line-height:18px;color:var(--ink);white-space:nowrap}
.fc-desc{font-size:11.5px;line-height:16px;color:var(--ink-3)}
.fc-check{
  position:absolute;top:9px;right:8px;width:15px;height:15px;border-radius:50%;
  display:none;place-items:center;background:var(--brand);color:#fff;font-size:11px;
}
.format-card.is-selected{background:var(--brand-soft);border-color:var(--brand);box-shadow:inset 0 0 0 1px var(--brand)}
.format-card.is-selected .fc-icon{color:var(--brand)}
.format-card.is-selected .fc-desc{color:#2C5547}
.format-card.is-selected .fc-check{display:grid}
.format-card input:focus-visible ~ .fc-check{outline:2px solid var(--focus);outline-offset:2px}
.format-card:has(input:focus-visible){outline:2px solid var(--focus);outline-offset:2px}
.format-card:has(input:disabled){cursor:not-allowed;opacity:.55}
.format-card:has(input:disabled):hover{border-color:var(--line);background:var(--surface)}
.format-card.is-selected:has(input:disabled):hover{background:var(--brand-soft);border-color:var(--brand)}

.rail-feedback{display:flex;flex-direction:column;gap:8px}
.rail-feedback:empty{display:none}
/* 导出进行中与结果态：右栏聚焦当前状态，隐藏已完成选择的摘要细节与格式选择 */
.rail.is-result,.rail.is-error{gap:12px}
.rail.is-result .summary-note,.rail.is-result .filename-row,
.rail.is-error .summary-note,.rail.is-error .filename-row{display:none}
.rail.is-result .counts,.rail.is-error .counts{margin-bottom:0}
.rail.is-result .format-fieldset,.rail.is-error .format-fieldset{display:none}
.status-card{
  border:1px solid var(--line);border-radius:var(--radius-lg);padding:12px;
  background:var(--surface);font-size:12.5px;line-height:19px;
}
.status-head{display:flex;align-items:flex-start;gap:9px}
.status-head > .icon,.status-head > .spinner{margin-top:2px;font-size:16px}
.status-head-copy{min-width:0;flex:1}
.status-title{font-size:13px;font-weight:650;line-height:20px;color:var(--ink)}
.status-sub{font-size:11.5px;line-height:17px;color:var(--ink-3);margin-top:1px}
.status-step{margin-left:auto;font-size:12px;color:var(--ink-2);font-variant-numeric:tabular-nums;white-space:nowrap;padding-top:2px}
.status-text{margin:7px 0 0;font-size:12.5px;line-height:19px;color:var(--ink-2)}
.status-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}
.status-icon{
  width:26px;height:26px;border-radius:50%;display:grid;place-items:center;flex:none;font-size:17px;
}
.status-icon--success{background:var(--brand);color:#fff}
.status-icon--info{background:var(--info-bg);color:var(--info-ink);box-shadow:inset 0 0 0 1px var(--info-line)}
.status-icon--error{background:var(--danger-bg);color:var(--danger-ink);box-shadow:inset 0 0 0 1px var(--danger-line)}

.status-card--progress{background:#F6FAF8;border-color:var(--brand-soft-2)}
.status-card--success{background:var(--brand-soft);border-color:var(--brand-soft-2)}
.status-card--success .status-title{color:#104535}
.status-card--success .status-text{color:#2C5547}
.status-card--info{background:var(--info-bg);border-color:var(--info-line)}
.status-card--info .status-title{color:var(--info-ink)}
.status-card--info .status-text{color:#2E4C68}
.status-card--error{background:var(--danger-bg);border-color:var(--danger-line)}
.status-card--error .status-title{color:var(--danger-ink)}
.status-card--error .status-text{color:#78312A}
.progress{
  height:6px;border-radius:var(--radius-full);background:#DCEAE3;overflow:hidden;margin-top:10px;
}
.progress > span{
  display:block;height:100%;border-radius:inherit;background:var(--brand);
  transition:width 420ms var(--ease);
}
.progress-meta{display:flex;justify-content:space-between;margin-top:5px;font-size:11px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.file-chip{
  display:flex;align-items:center;gap:7px;margin-top:9px;padding:8px 9px;
  background:rgba(255,255,255,.72);border:1px solid rgba(23,96,77,.16);border-radius:var(--radius-sm);
  font-family:var(--font-mono);font-size:11px;line-height:16px;color:#1E4639;min-width:0;
}
.file-chip .icon{font-size:15px;flex:none}
.file-chip span{overflow-wrap:anywhere;min-width:0}
.print-steps{margin:9px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:5px}
.print-steps li{display:flex;gap:7px;font-size:12.5px;line-height:19px;color:#2E4C68}
.print-steps b{
  flex:none;width:17px;height:17px;margin-top:1px;border-radius:50%;background:#fff;
  display:inline-grid;place-items:center;font-size:10.5px;font-weight:680;color:var(--info-ink);
  box-shadow:inset 0 0 0 1px var(--info-line);
}
.status-text--warn{color:#6A4317;font-weight:550}

/* 主操作区 */
.cta-area{margin-top:auto;padding-top:2px;display:flex;flex-direction:column;gap:8px}
.cta-reason{
  display:flex;align-items:flex-start;gap:6px;margin:0;padding:8px 10px;
  border-radius:var(--radius-sm);background:var(--surface-2);color:var(--ink-2);
  font-size:12px;line-height:18px;
}
.cta-reason .icon{font-size:14px;margin-top:2px;color:var(--ink-3)}
.cta-reason--warn{background:var(--amber-bg);color:var(--amber-ink);border:1px solid var(--amber-line)}
.cta-reason--warn .icon{color:var(--amber-ink)}
.cta-helper{margin:0;text-align:center;font-size:11.5px;line-height:17px;color:var(--ink-3)}
.cta-helper strong{font-weight:650;color:var(--ink-2)}
.cta-stack{display:flex;flex-direction:column;gap:6px}

.btn{
  appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:7px;
  height:38px;padding:0 14px;border:1px solid transparent;border-radius:var(--radius-md);
  font-size:13px;font-weight:640;line-height:1;white-space:nowrap;
  transition:background var(--dur-fast),border-color var(--dur-fast),box-shadow var(--dur-fast),transform var(--dur-fast),color var(--dur-fast);
}
.btn .icon{font-size:16px}
.btn:active:not(:disabled){transform:translateY(1px)}
.btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.btn-primary{
  background:var(--brand);color:var(--on-brand);
  box-shadow:0 1px 2px rgba(8,40,29,.26),inset 0 1px 0 rgba(255,255,255,.12);
}
.btn-primary:hover:not(:disabled){background:var(--brand-hover)}
.btn-primary:active:not(:disabled){background:var(--brand-active)}
.btn-primary:disabled{background:var(--disabled-bg);color:var(--disabled-ink);box-shadow:none;border-color:transparent}
.btn-secondary{background:var(--surface);color:var(--ink);border-color:var(--line-2)}
.btn-secondary:hover:not(:disabled){background:var(--surface-2);border-color:var(--line-strong)}
.btn-secondary:active:not(:disabled){background:var(--surface-3)}
.btn-soft{background:var(--brand-soft);color:#114838;border-color:var(--brand-soft-2)}
.btn-soft:hover:not(:disabled){background:var(--brand-soft-2)}
.btn-amber{background:var(--amber-solid);color:#fff;box-shadow:0 1px 2px rgba(64,32,3,.2)}
.btn-amber:hover:not(:disabled){background:var(--amber-solid-hover)}
.btn-ghost{background:transparent;color:var(--brand);border-color:transparent}
.btn-ghost:hover:not(:disabled){background:var(--brand-soft)}
.btn-ghost:active:not(:disabled){background:var(--brand-soft-2)}
.btn-lg{height:46px;width:100%;font-size:14px;border-radius:var(--radius-lg)}
.btn-sm{height:31px;padding:0 10px;font-size:12px;border-radius:var(--radius-sm);gap:5px}
.btn-sm .icon{font-size:14px}
.btn:disabled{cursor:not-allowed}
.btn-secondary:disabled,.btn-soft:disabled,.btn-ghost:disabled,.btn-amber:disabled{
  background:var(--surface-2);color:#5C6C64;border-color:var(--line);box-shadow:none;opacity:.85;
}
.btn-row{display:flex;align-items:center;gap:8px}
.btn-row > .btn-primary{flex:1}
.icon-btn{
  flex:none;width:40px;height:40px;display:grid;place-items:center;padding:0;
  border:1px solid transparent;border-radius:var(--radius-md);background:transparent;color:var(--ink-2);
  transition:background var(--dur-fast),color var(--dur-fast),transform var(--dur-fast);
}
.icon-btn .icon{font-size:19px}
.icon-btn:hover{background:var(--surface-2);color:var(--ink)}
.icon-btn:active{transform:translateY(1px);background:var(--surface-3)}
.icon-btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}

/* 轻量提示（重试等） */
.toast{
  position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:100;
  background:#13261F;color:#F1F7F4;border-radius:var(--radius-full);
  padding:8px 14px;font-size:12.5px;box-shadow:0 8px 24px rgba(0,0,0,.24);
  animation:toast-in var(--dur) var(--ease);
}
@keyframes toast-in{from{opacity:0;transform:translate(-50%,6px)}to{opacity:1;transform:translate(-50%,0)}}

/* 矮视口（如 1024×768）压缩纵向节奏，保证主操作始终在右栏首屏内 */
@media (max-height:780px) and (min-width:861px){
  .dialog-head{padding:16px 28px 12px}
  .dialog h2{font-size:22px;margin:4px 0 2px}
  .dialog-body{padding:14px 28px 18px}
  .rail{gap:12px;padding:14px}
  .counts{margin:8px 0}
  .count{padding:7px 10px}
  .count-num{font-size:23px;line-height:28px}
  .summary-note{font-size:12px;line-height:18px}
  .filename-row{margin-top:8px;padding-top:8px}
  .format-grid{gap:6px;margin-top:6px}
  .format-card{min-height:70px;padding:8px 10px}
  .btn-lg{height:44px}
}
@media (max-width:860px){
  .back{padding:8px 0 0;align-items:flex-end}
  .dialog{width:100%;height:calc(100% - 8px);border-radius:20px 20px 0 0;border-bottom:0}
  .dialog-head{padding:16px 18px 12px}
  .eyebrow{font-size:11px}
  .dialog h2{font-size:21px;margin:4px 0 2px}
  .dialog-body{padding:12px 16px 0;overflow:hidden}
  .workspace{display:flex;flex-direction:column;gap:10px}
  .main{flex:1;gap:9px}
  .seg > span{height:36px;font-size:13px}
  .scope-hint{font-size:12px;margin-top:6px}
  .message-scroll{margin:0 -6px;padding:2px 6px 6px}
  .rail{
    flex:none;height:auto;margin:0 -16px;padding:10px 16px 14px;gap:8px;
    border-radius:16px 16px 0 0;border-left:0;border-right:0;border-bottom:0;
    box-shadow:0 -8px 22px rgba(8,26,19,.09);overflow:visible;
  }
  .rail .summary-card{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .summary-top{order:2;min-height:0}
  .rail .rail-label{display:none}
  .counts{order:1;display:flex;gap:6px;margin:0;flex:1}
  .count{padding:4px 10px;gap:4px;border-radius:8px;flex:1;justify-content:center}
  .count-num{font-size:19px;line-height:26px}
  .count-label{font-size:11.5px}
  .summary-note,.filename-row{display:none}
  .format-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:6px}
  .format-card{
    flex-direction:row;align-items:center;justify-content:center;gap:5px;
    min-height:38px;padding:0 4px;border-radius:9px;
  }
  .fc-top{gap:4px;padding-right:0}
  .fc-icon{font-size:15px}
  .fc-title{font-size:12px}
  .fc-desc,.fc-check{display:none!important}
  .format-fieldset .rail-label{display:block;font-size:11px}
  .status-card{padding:10px}
  .cta-helper{display:none}
  .cta-area{gap:6px}
  .btn-lg{height:44px}
  .status-card--success .status-text,.status-card--info .status-text{font-size:12px}
  .status-card--info .print-steps{display:none}
  .launch-fab{right:16px;bottom:86px}
}
@media (max-width:380px){
  .seg > span{font-size:12.5px;gap:4px}
  .seg > span .icon{display:none}
  .dialog h2{font-size:20px}
  .count{padding:4px 6px}
}

@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{
    animation-duration:.01ms!important;animation-iteration-count:1!important;
    transition-duration:.01ms!important;scroll-behavior:auto!important;
  }
  .spinner{border-color:var(--brand-soft-2);border-top-color:var(--brand);border-right-color:var(--brand)}
  .spinner--on-brand{border-color:rgba(255,255,255,.4);border-right-color:#fff;border-top-color:#fff}
}

/* Product integration: never change the host document or its scrolling. */
.back { overflow: hidden; }
.dialog { min-width: 0; min-height: 0; max-height: 100%; }
.dialog-head, .scope-fieldset, .history-region, .list-toolbar { flex-shrink: 0; }
.list-toolbar, .toolbar-left, .btn-row { flex-wrap: wrap; }
.head-copy, .dialog-body, .workspace, .rail, .summary-card, .summary-top { min-width: 0; }
.notice-body, .status-head-copy, .cta-reason { overflow-wrap: anywhere; }
.toolbar-left { row-gap: 2px; }
.message-scroll { overflow-x: hidden; }
.round, .msg-row { min-width: 0; }
.message-item { display: flex; align-items: flex-start; min-width: 0; }
.message-item > .msg-row { flex: 1; }
.message-item + .message-item { box-shadow: inset 0 1px 0 var(--surface-2); }
.snippet.is-expanded { display: block; -webkit-line-clamp: unset; }
.snippet-toggle {
  flex: none; align-self: flex-start; width: 36px; min-height: 36px; padding: 4px 2px;
  border: 0; border-radius: var(--radius-xs); background: transparent;
  color: var(--brand); font-size: var(--text-micro); cursor: pointer;
}
.snippet-toggle:hover:not(:disabled) { background: var(--brand-soft); }
.snippet-toggle:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.snippet-toggle:disabled { color: var(--disabled-ink); cursor: not-allowed; }
@media (pointer: coarse) { .snippet-toggle { width: 44px; min-height: 44px; } }
.check input:disabled, .format-card input:disabled { cursor: not-allowed; }
.toast { max-width: calc(100% - 32px); text-align: center; overflow-wrap: anywhere; }
@media (max-width: 860px) {
  .rail { padding-bottom: max(14px, env(safe-area-inset-bottom, 0px)); }
  .launch-fab { right: max(16px, env(safe-area-inset-right, 0px)); }
}
/* Short phones: scroll the review area, not the primary action. Scope/history
   remain reachable above the list while the export rail stays in the viewport. */
@media (max-width: 860px) and (min-height: 360px) and (max-height: 740px) {
  .dialog-head { padding: 12px 16px 10px; }
  .main { overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; }
  .message-scroll { flex: none; max-height: none; overflow: visible; }
}
@media (max-width: 860px) and (min-height: 360px) and (max-height: 559px) {
  .dialog-head { padding: 8px 16px; align-items: center; }
  .dialog h2 { font-size: 19px; margin: 0; }
  .dialog-head .eyebrow, .dialog-head .session-title { display: none; }
  .dialog-body { padding-top: 8px; }
  .icon-btn { height: 32px; }
  .rail { gap: 6px; padding-top: 6px; padding-bottom: max(8px, env(safe-area-inset-bottom, 0px)); }
  .status-card { padding: 8px; }
}
/* Extremely short landscape: scroll the complete work area rather than clipping
   a pending-history warning or a success card taller than the available space. */
@media (max-height: 359px) {
  .dialog-body { overflow-y: auto; overscroll-behavior: contain; }
  .workspace { height: auto; min-height: 100%; }
  .main { flex: none; min-height: 0; }
  .message-scroll { flex: none; min-height: 120px; max-height: 24vh; max-height: 24dvh; }
  .rail { height: auto; overflow: visible; }
}
`;
  const clamp$1 = (value, low, high) => Math.min(high, Math.max(low, value));
  function hashTimelineText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }
  function markerKeys(turns) {
    const seen = /* @__PURE__ */ new Map();
    return turns.map((turn) => {
      const base = turn.stableId && turn.id ? `id:${turn.id}` : `fp:${hashTimelineText(turn.text)}`;
      const occurrence = seen.get(base) ?? 0;
      seen.set(base, occurrence + 1);
      return occurrence ? `${base}:${occurrence}` : base;
    });
  }
  function summarizeTimelineText(text, max = 160) {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return "（无文字提问）";
    return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean;
  }
  function parseStarIds(raw) {
    if (!raw) return /* @__PURE__ */ new Set();
    try {
      const value = JSON.parse(raw);
      return new Set(
        Array.isArray(value) ? value.filter((item) => typeof item === "string") : []
      );
    } catch {
      return /* @__PURE__ */ new Set();
    }
  }
  const STAR_KEY_PREFIX = "local.chat-session-export.timeline-stars:";
  function starStorageKey(conversationId2) {
    return `${STAR_KEY_PREFIX}${conversationId2}`;
  }
  function conversationIdFromPath(pathname) {
    return /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(pathname)?.[1] ?? `path:${pathname}`;
  }
  function fitTimelinePositions(desired, minTop, maxTop, minGap) {
    const count = desired.length;
    if (!count) return [];
    if (maxTop < minTop) maxTop = minTop;
    const gap = count > 1 ? Math.min(minGap, Math.max(0, (maxTop - minTop) / (count - 1))) : 0;
    const out = desired.slice();
    out[0] = clamp$1(out[0], minTop, maxTop);
    for (let i = 1; i < count; i++) {
      out[i] = Math.max(out[i], out[i - 1] + gap);
    }
    if (out[count - 1] > maxTop) {
      out[count - 1] = maxTop;
      for (let i = count - 2; i >= 0; i--) {
        out[i] = Math.min(out[i], out[i + 1] - gap);
      }
      if (out[0] < minTop) {
        out[0] = minTop;
        for (let i = 1; i < count; i++) {
          out[i] = Math.max(out[i], out[i - 1] + gap);
        }
      }
    }
    for (let i = 0; i < count; i++) {
      out[i] = clamp$1(out[i], minTop, maxTop);
    }
    return out;
  }
  function timelineLayout(bases, railHeight, padding, minGap) {
    const count = bases.length;
    const height = Math.max(1, railHeight);
    if (!count) return { contentHeight: Math.ceil(height), positions: [] };
    const contentHeight2 = Math.max(
      Math.ceil(height),
      2 * padding + Math.max(0, count - 1) * minGap
    );
    const usable = Math.max(1, contentHeight2 - 2 * padding);
    const minTop = padding;
    const maxTop = contentHeight2 - padding;
    const desired = bases.map((base) => minTop + clamp$1(base, 0, 1) * usable);
    return {
      contentHeight: contentHeight2,
      positions: fitTimelinePositions(desired, minTop, maxTop, minGap)
    };
  }
  function activeTimelineMarker(tops, reference) {
    if (!tops.length) return -1;
    let active = 0;
    for (let i = 0; i < tops.length; i++) {
      if (tops[i] <= reference) active = i;
      else break;
    }
    return active;
  }
  const timelineSheet = `
.timeline-bar{
  --tl-bg:rgba(251,250,246,.86);
  --tl-border:rgba(22,37,31,.10);
  --tl-dot:#AEBAB2;
  --tl-dot-hover:#5F6F67;
  --tl-active:#17604D;
  --tl-active-ring:rgba(23,96,77,.20);
  --tl-star:#B36B10;
  --tl-focus:#0E6B57;
  --tl-tip-bg:#FFFFFF;
  --tl-tip-ink:#16251F;
  --tl-tip-line:rgba(22,37,31,.10);
  --tl-tip-shadow:0 12px 32px rgba(8,26,19,.18),0 2px 8px rgba(8,26,19,.10);
  --tl-dot-size:8px;
  --tl-hit:28px;
  --tl-hold-ms:550ms;
  --tl-pad-block:18px;
  --tl-gap:26px;
  position:fixed;
  top:72px;
  bottom:160px;
  right:calc(var(--tl-right,10px) + env(safe-area-inset-right,0px));
  width:28px;
  z-index:2147483645;
  border:1px solid var(--tl-border);
  border-radius:999px;
  background:var(--tl-bg);
  box-shadow:0 8px 24px rgba(8,26,19,.10),0 1px 3px rgba(8,26,19,.08);
  -webkit-backdrop-filter:blur(10px) saturate(1.1);
  backdrop-filter:blur(10px) saturate(1.1);
  color-scheme:light;
  font-family:var(--font-sans);
  font-size:12px;
  line-height:1.5;
  opacity:.74;
  transition:opacity 160ms var(--ease),background-color 160ms var(--ease),border-color 160ms var(--ease);
  -webkit-user-select:none;
  user-select:none;
}
.timeline-bar:hover,.timeline-bar:focus-within{opacity:1}
.timeline-bar.dark{
  --tl-bg:rgba(26,36,32,.88);
  --tl-border:rgba(255,255,255,.11);
  --tl-dot:rgba(208,222,214,.38);
  --tl-dot-hover:rgba(226,240,232,.84);
  --tl-active:#6FD0B2;
  --tl-active-ring:rgba(111,208,178,.20);
  --tl-star:#F0B65A;
  --tl-focus:#8BE0C6;
  --tl-tip-bg:#1D2A25;
  --tl-tip-ink:#ECF4F0;
  --tl-tip-line:rgba(255,255,255,.13);
  --tl-tip-shadow:0 14px 36px rgba(0,0,0,.38),0 2px 8px rgba(0,0,0,.24);
  color-scheme:dark;
  box-shadow:0 10px 28px rgba(0,0,0,.28);
}
.timeline-track{
  position:absolute;
  inset:0;
  overflow-y:auto;
  overflow-x:hidden;
  scrollbar-width:none;
  overscroll-behavior:contain;
  border-radius:999px;
}
.timeline-track::-webkit-scrollbar{display:none;width:0;height:0}
.timeline-track-content{position:relative;width:100%;min-height:100%}
.timeline-dot{
  position:absolute;
  left:50%;
  width:var(--tl-hit);
  height:var(--tl-hit);
  margin:0;
  padding:0;
  border:0;
  border-radius:50%;
  background:transparent;
  transform:translate(-50%,-50%);
  cursor:pointer;
  touch-action:manipulation;
  -webkit-touch-callout:none;
  -webkit-tap-highlight-color:transparent;
  font-size:0;
  line-height:0;
}
.timeline-dot::after{
  content:"";
  position:absolute;
  left:50%;
  top:50%;
  width:var(--tl-dot-size);
  height:var(--tl-dot-size);
  border-radius:50%;
  background:var(--tl-dot);
  transform:translate(-50%,-50%);
  transition:transform 150ms var(--ease),background-color 150ms var(--ease),box-shadow 150ms var(--ease);
}
.timeline-dot:hover::after{
  background:var(--tl-dot-hover);
  transform:translate(-50%,-50%) scale(1.25);
}
.timeline-dot:focus-visible{outline:2px solid var(--tl-focus);outline-offset:-4px}
.timeline-dot.active::after{
  background:var(--tl-bg);
  box-shadow:0 0 0 2px var(--tl-active),0 0 0 5px var(--tl-active-ring);
}
.timeline-dot.starred::after{background:var(--tl-star)}
.timeline-dot.starred.active::after{
  background:var(--tl-star);
  box-shadow:0 0 0 2px var(--tl-active),0 0 0 5px var(--tl-active-ring);
}
.timeline-dot.holding::before{
  content:"";
  position:absolute;
  left:50%;
  top:50%;
  width:calc(var(--tl-dot-size) + 10px);
  height:calc(var(--tl-dot-size) + 10px);
  border:2px solid var(--tl-active);
  border-radius:50%;
  transform:translate(-50%,-50%) scale(.72);
  opacity:.15;
  pointer-events:none;
  animation:tl-hold var(--tl-hold-ms) linear forwards;
}
@keyframes tl-hold{
  from{opacity:.15;transform:translate(-50%,-50%) scale(.72)}
  to{opacity:.72;transform:translate(-50%,-50%) scale(1)}
}
.timeline-tooltip{
  position:absolute;
  right:calc(100% + 11px);
  top:clamp(44px,var(--tl-tip-y,50%),calc(100% - 44px));
  width:max-content;
  min-width:64px;
  max-width:min(288px,calc(100vw - 72px));
  padding:9px 12px;
  border:1px solid var(--tl-tip-line);
  border-radius:12px;
  background:var(--tl-tip-bg);
  color:var(--tl-tip-ink);
  box-shadow:var(--tl-tip-shadow);
  font:500 12px/18px var(--font-sans);
  letter-spacing:0;
  text-align:left;
  opacity:0;
  visibility:hidden;
  pointer-events:none;
  transform:translateY(-50%) scale(.96);
  transform-origin:right center;
  transition:opacity 120ms var(--ease),transform 120ms var(--ease),visibility 120ms;
  z-index:1;
}
.timeline-tooltip.visible{
  opacity:1;
  visibility:visible;
  transform:translateY(-50%) scale(1);
}
.timeline-tooltip::after{
  content:"";
  position:absolute;
  top:50%;
  right:-5px;
  width:9px;
  height:9px;
  border-top:1px solid var(--tl-tip-line);
  border-right:1px solid var(--tl-tip-line);
  background:var(--tl-tip-bg);
  transform:translateY(-50%) rotate(45deg);
}
.timeline-tooltip-text{
  display:-webkit-box;
  -webkit-box-orient:vertical;
  -webkit-line-clamp:3;
  overflow:hidden;
  white-space:normal;
  overflow-wrap:anywhere;
  word-break:break-word;
}
.timeline-sr{
  position:absolute!important;
  width:1px!important;
  height:1px!important;
  margin:-1px!important;
  padding:0!important;
  border:0!important;
  overflow:hidden!important;
  clip:rect(0 0 0 0)!important;
  white-space:nowrap!important;
}
@media (max-width:700px){
  .timeline-bar{
    top:64px;
    bottom:146px;
    right:calc(var(--tl-right,6px) + env(safe-area-inset-right,0px));
    width:26px;
    opacity:.80;
  }
  .timeline-tooltip{max-width:min(264px,calc(100vw - 62px))}
}
@media (prefers-reduced-motion:reduce){
  .timeline-bar,.timeline-dot::after,.timeline-tooltip{transition-duration:.01ms!important}
  .timeline-dot.holding::before{animation:none!important;opacity:.6}
}
`;
  const doc$1 = document;
  const PADDING = 18;
  const MIN_GAP = 26;
  const LONG_PRESS_MS = 550;
  const PRESS_TOLERANCE = 6;
  const CLICK_SUPPRESS_MS = 450;
  const TOOLTIP_ID = "local-chat-export-timeline-tip";
  const HELP_ID = "local-chat-export-timeline-help";
  const CLEANUP_KEY = /* @__PURE__ */ Symbol.for("local.chat-session-export.timeline.cleanup");
  const MESSAGE_PARAM = "message";
  let ui = null;
  let markers = [];
  let markersSignature = "";
  let conversationId = "";
  let starred = /* @__PURE__ */ new Set();
  let suppressed = false;
  let activeIndex = -1;
  let contentHeight = 0;
  let tooltipKey = "";
  let frameId = null;
  let pendingFrame = null;
  let press = null;
  let pressTimer = null;
  let suppressClickUntil = 0;
  let cleanupGlobal = null;
  let apiHistory = null;
  let navigationToken = 0;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const currentCleanupSlot = () => window;
  function requestFrame(callback) {
    if (typeof window.requestAnimationFrame === "function")
      return window.requestAnimationFrame(callback);
    return window.setTimeout(callback, 16);
  }
  function cancelScheduledFrame() {
    if (frameId === null) return;
    if (typeof window.cancelAnimationFrame === "function")
      window.cancelAnimationFrame(frameId);
    else window.clearTimeout(frameId);
    frameId = null;
    pendingFrame = null;
  }
  function scheduleUpdate(kind) {
    if (!ui || ui.timeline.hidden || suppressed) return;
    if (pendingFrame === "geometry" || kind === "geometry")
      pendingFrame = "geometry";
    else if (!pendingFrame) pendingFrame = "scroll";
    if (frameId !== null) return;
    const ownUI = ui;
    frameId = requestFrame(() => {
      frameId = null;
      const work = pendingFrame;
      pendingFrame = null;
      if (!ui || ui !== ownUI || ui.timeline.hidden || suppressed) return;
      if (work === "geometry") updateGeometry();
      else positionTrackToConversation();
      updateActiveFromScroll();
      updateTooltipPosition();
    });
  }
  function closestDot(target) {
    if (!(target instanceof Element)) return null;
    const dot = target.closest(".timeline-dot");
    return dot instanceof HTMLButtonElement ? dot : null;
  }
  function markerForKey(key) {
    return markers.find((marker2) => marker2.key === key);
  }
  function normalizeEventPoint(event) {
    const pointer = event;
    return {
      x: typeof pointer.clientX === "number" ? pointer.clientX : 0,
      y: typeof pointer.clientY === "number" ? pointer.clientY : 0
    };
  }
  function isHostDark() {
    const html2 = doc$1.documentElement;
    const body = doc$1.body;
    if (html2.classList.contains("dark") || body?.classList.contains("dark"))
      return true;
    if (html2.classList.contains("light") || body?.classList.contains("light"))
      return false;
    const theme = html2.getAttribute("data-theme") ?? body?.getAttribute("data-theme");
    if (theme === "dark") return true;
    if (theme === "light") return false;
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function refreshTheme() {
    if (!ui) return;
    ui.timeline.classList.toggle("dark", isHostDark());
    const rootWidth = doc$1.documentElement.clientWidth;
    const scrollbar = rootWidth > 0 ? Math.max(0, (window.innerWidth || 0) - rootWidth) : 0;
    const right = scrollbar > 0 ? Math.round(clamp(scrollbar + 6, 8, 36)) : window.innerWidth <= 700 ? 6 : 10;
    ui.timeline.style.setProperty("--tl-right", `${right}px`);
  }
  function readStars() {
    if (!conversationId) return /* @__PURE__ */ new Set();
    try {
      return parseStarIds(
        window.localStorage.getItem(starStorageKey(conversationId))
      );
    } catch {
      return /* @__PURE__ */ new Set();
    }
  }
  function writeStars() {
    if (!conversationId) return;
    try {
      window.localStorage.setItem(
        starStorageKey(conversationId),
        JSON.stringify([...starred])
      );
    } catch {
    }
  }
  function contentText(content) {
    if ("text" in content) return content.text;
    if (content.k === "br") return "\n";
    return content.c.map(contentText).join(" ");
  }
  function apiUserTurns() {
    const records = apiHistory?.records ?? [];
    return records.filter((record) => record.role === "user").map((record) => ({
      id: record.id,
      stableId: true,
      text: contentText(record.content).replace(/\s+/g, " ").trim(),
      messageId: record.id
    }));
  }
  function syncApiHistory() {
    const current = capture?.current() ?? null;
    if (!current) {
      apiHistory?.loading?.abort();
      apiHistory = null;
      return;
    }
    if (apiHistory?.captured !== current) {
      apiHistory?.loading?.abort();
      apiHistory = {
        captured: current,
        records: current.root.records
      };
    }
    const state2 = apiHistory;
    const cached = peekHistory(current);
    if (cached) {
      if (state2.records !== cached) {
        state2.records = cached;
        state2.loading = void 0;
        state2.failed = false;
      }
      return;
    }
    if (!current.root.info.has_previous_page || state2.loading || state2.failed)
      return;
    const controller = new AbortController();
    state2.loading = controller;
    const check = () => {
      if (controller.signal.aborted || capture?.current() !== current)
        throw new Error("会话已切换。");
    };
    void loadHistoryShared(
      current,
      capture.request.bind(capture),
      location.origin,
      controller.signal,
      check,
      () => {
      }
    ).then((records) => {
      if (controller.signal.aborted || capture?.current() !== current) return;
      state2.records = records;
      state2.loading = void 0;
      state2.failed = false;
      if (apiHistory === state2) syncTimeline();
    }).catch(() => {
      if (apiHistory !== state2) return;
      state2.loading = void 0;
      if (!controller.signal.aborted) state2.failed = true;
    });
  }
  function sourceTurnsFrom(domTurns, apiTurns) {
    if (!apiTurns.length) return domTurns;
    const lookup = /* @__PURE__ */ new Map();
    for (const turn of domTurns) {
      if (turn.id) lookup.set(turn.id, turn);
      if (turn.messageId) lookup.set(turn.messageId, turn);
      if (turn.turnKey) lookup.set(turn.turnKey, turn);
    }
    const byText = /* @__PURE__ */ new Map();
    for (const turn of domTurns) {
      const group = byText.get(turn.text) || [];
      group.push(turn);
      byText.set(turn.text, group);
    }
    const used = /* @__PURE__ */ new Set();
    const takeByText = (text) => {
      const group = byText.get(text);
      if (!group) return void 0;
      const unused = group.findIndex((turn) => !used.has(turn));
      if (unused < 0) return void 0;
      return group.splice(unused, 1)[0];
    };
    const out = apiTurns.map((turn) => {
      const mounted = lookup.get(turn.id) || takeByText(turn.text);
      if (mounted) {
        used.add(mounted);
        return {
          ...turn,
          element: mounted.element,
          ...mounted.turnKey ? { turnKey: mounted.turnKey } : {}
        };
      }
      return turn;
    });
    let lastMatched = -1;
    domTurns.forEach((turn, index) => {
      if (used.has(turn)) lastMatched = index;
    });
    domTurns.forEach((turn, index) => {
      if (used.has(turn) || lastMatched < 0 || index <= lastMatched) return;
      if (out.some((existing) => existing.id === turn.id)) return;
      out.push(turn);
    });
    return out;
  }
  function markerAriaLabel(marker2, index) {
    return `${starred.has(marker2.key) ? "已收藏，" : ""}第 ${index + 1} 条提问：${marker2.summary}`;
  }
  function applyStarToDot(marker2, index) {
    if (!marker2.dot) return;
    const on = starred.has(marker2.key);
    marker2.dot.classList.toggle("starred", on);
    marker2.dot.setAttribute("aria-pressed", on ? "true" : "false");
    marker2.dot.setAttribute("aria-label", markerAriaLabel(marker2, index));
    marker2.dot.setAttribute("aria-keyshortcuts", "S");
  }
  function refreshStarUI() {
    markers.forEach((marker2, index) => applyStarToDot(marker2, index));
    if (tooltipKey) {
      const marker2 = markerForKey(tooltipKey);
      if (marker2 && ui)
        ui.tooltipText.textContent = `${starred.has(marker2.key) ? "★ " : ""}${marker2.summary}`;
    }
  }
  function announce(text) {
    if (!ui) return;
    ui.live.textContent = "";
    window.setTimeout(() => {
      if (ui) ui.live.textContent = text;
    }, 30);
  }
  function toggleStar(key) {
    const index = markers.findIndex((marker22) => marker22.key === key);
    if (index < 0) return;
    const marker2 = markers[index];
    if (starred.has(key)) starred.delete(key);
    else starred.add(key);
    writeStars();
    applyStarToDot(marker2, index);
    if (tooltipKey === key && ui)
      ui.tooltipText.textContent = `${starred.has(key) ? "★ " : ""}${marker2.summary}`;
    announce(
      `${starred.has(key) ? "已收藏" : "已取消收藏"}第 ${index + 1} 条提问`
    );
  }
  function showTooltipForDot(dot) {
    if (!ui) return;
    const key = dot.dataset.timelineKey || "";
    const marker2 = markerForKey(key);
    if (!marker2) return;
    tooltipKey = key;
    ui.tooltipText.textContent = `${starred.has(key) ? "★ " : ""}${marker2.summary}`;
    updateTooltipPosition();
    ui.tooltip.classList.add("visible");
    ui.tooltip.setAttribute("aria-hidden", "false");
  }
  function hideTooltip() {
    tooltipKey = "";
    if (!ui) return;
    ui.tooltip.classList.remove("visible");
    ui.tooltip.setAttribute("aria-hidden", "true");
    ui.tooltipText.textContent = "";
  }
  function updateTooltipPosition() {
    if (!ui || !tooltipKey) return;
    const marker2 = markerForKey(tooltipKey);
    if (!marker2) return;
    const visibleTop = marker2.y - ui.track.scrollTop;
    const trackHeight = ui.track.clientHeight || ui.timeline.clientHeight || 0;
    if (trackHeight > 0 && (visibleTop < -2 || visibleTop > trackHeight + 2)) {
      hideTooltip();
      return;
    }
    ui.tooltip.style.setProperty("--tl-tip-y", `${Math.round(visibleTop)}px`);
  }
  function scrollMetrics(element) {
    const parent = scrollParent(element);
    if (parent) {
      const rect = parent.getBoundingClientRect();
      const height2 = rect.height;
      const scrollHeight2 = parent.scrollHeight;
      const maxScroll2 = Math.max(0, scrollHeight2 - height2);
      const reverse = window.getComputedStyle(parent).flexDirection === "column-reverse";
      const logicalScroll = reverse ? clamp(parent.scrollTop + maxScroll2, 0, maxScroll2) : clamp(parent.scrollTop, 0, maxScroll2);
      return {
        top: rect.top,
        height: height2,
        scrollTop: parent.scrollTop,
        scrollHeight: scrollHeight2,
        maxScroll: maxScroll2,
        logicalScroll,
        reverse
      };
    }
    const scrolling = doc$1.scrollingElement || doc$1.documentElement;
    const height = window.innerHeight || doc$1.documentElement.getBoundingClientRect().height || 768;
    const scrollHeight = scrolling.scrollHeight || doc$1.documentElement.scrollHeight || doc$1.body?.scrollHeight || 0;
    const maxScroll = Math.max(0, scrollHeight - height);
    const scrollTop = window.scrollY || scrolling.scrollTop || doc$1.documentElement.scrollTop || doc$1.body?.scrollTop || 0;
    return {
      top: 0,
      height,
      scrollTop,
      scrollHeight,
      maxScroll,
      logicalScroll: clamp(scrollTop, 0, maxScroll),
      reverse: false
    };
  }
  function scrollParent(element) {
    let parent = element.parentElement;
    while (parent && parent !== doc$1.documentElement) {
      const style2 = window.getComputedStyle(parent);
      if (/(auto|scroll|overlay)/i.test(style2.overflowY) && parent.scrollHeight > parent.clientHeight + 1) {
        return parent;
      }
      parent = parent.parentElement;
    }
    return null;
  }
  function positionTrackToConversation() {
    if (!ui || !markers.length) return;
    const trackHeight = ui.track.clientHeight || ui.timeline.clientHeight || 0;
    const maxScroll = Math.max(0, contentHeight - trackHeight);
    if (!maxScroll) {
      if (ui.track.scrollTop !== 0) ui.track.scrollTop = 0;
      return;
    }
    const allMounted = markers.every((marker2) => marker2.element?.isConnected);
    let ratio = 0;
    if (allMounted) {
      const anchor = markers.find(
        (marker2) => marker2.element?.isConnected
      )?.element;
      if (anchor) {
        const metrics = scrollMetrics(anchor);
        ratio = metrics.maxScroll ? clamp(metrics.logicalScroll / metrics.maxScroll, 0, 1) : 0;
      }
    } else {
      const index = activeIndex >= 0 ? activeIndex : 0;
      ratio = markers.length > 1 ? clamp(index / (markers.length - 1), 0, 1) : 0;
    }
    const target = Math.round(ratio * maxScroll);
    if (Math.abs(ui.track.scrollTop - target) > 1) ui.track.scrollTop = target;
  }
  function setActiveIndex(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    markers.forEach((marker2, i) => {
      if (!marker2.dot) return;
      const active = i === activeIndex;
      marker2.dot.classList.toggle("active", active);
      if (active) marker2.dot.setAttribute("aria-current", "true");
      else marker2.dot.removeAttribute("aria-current");
    });
  }
  function updateActiveFromScroll() {
    if (!markers.length) return;
    const live = [];
    markers.forEach((marker2, index) => {
      if (marker2.element?.isConnected)
        live.push({ marker: marker2, index, element: marker2.element });
    });
    if (!live.length) return;
    const metrics = scrollMetrics(live[0].element);
    const scrollable = metrics.maxScroll > 2;
    if (scrollable && metrics.logicalScroll <= 1) {
      setActiveIndex(live[0].index);
      positionTrackToConversation();
      return;
    }
    if (scrollable && metrics.logicalScroll >= metrics.maxScroll - 2) {
      setActiveIndex(markers.length - 1);
      positionTrackToConversation();
      return;
    }
    const reference = metrics.top + metrics.height * 0.55;
    const tops = live.map((item) => item.element.getBoundingClientRect().top);
    const local = activeTimelineMarker(tops, reference);
    setActiveIndex(live[Math.max(0, local)]?.index ?? live[0].index);
    positionTrackToConversation();
  }
  function updateGeometry() {
    if (!ui || !markers.length) return;
    const railHeight = ui.timeline.clientHeight || ui.track.clientHeight || Math.max(160, (window.innerHeight || 768) - 232);
    const count = markers.length;
    const allMounted = markers.every(
      (marker2) => marker2.element?.isConnected === true
    );
    let bases = markers.map((_, index) => {
      if (count === 1) return 0.5;
      return index / (count - 1);
    });
    if (allMounted) {
      const rects = markers.map(
        (marker2) => marker2.element.getBoundingClientRect()
      );
      const firstTop = rects[0]?.top ?? 0;
      const lastTop = rects[count - 1]?.top ?? 0;
      const span = lastTop - firstTop;
      if (span > 0)
        bases = markers.map(
          (_, index) => clamp((rects[index].top - firstTop) / span, 0, 1)
        );
    }
    const layout = timelineLayout(bases, railHeight, PADDING, MIN_GAP);
    contentHeight = layout.contentHeight;
    ui.content.style.height = `${contentHeight}px`;
    markers.forEach((marker2, index) => {
      marker2.y = layout.positions[index];
      if (marker2.dot)
        marker2.dot.style.top = `${Math.round(marker2.y * 100) / 100}px`;
    });
    positionTrackToConversation();
    updateTooltipPosition();
  }
  function buildDots() {
    if (!ui) return;
    ui.content.replaceChildren();
    const fragment = doc$1.createDocumentFragment();
    markers.forEach((marker2, index) => {
      const dot = doc$1.createElement("button");
      dot.type = "button";
      dot.className = "timeline-dot";
      dot.dataset.timelineKey = marker2.key;
      dot.setAttribute("aria-describedby", `${TOOLTIP_ID} ${HELP_ID}`);
      applyStarToDot({ ...marker2, dot }, index);
      marker2.dot = dot;
      fragment.append(dot);
    });
    ui.content.append(fragment);
    activeIndex = -1;
  }
  function clearMarkers() {
    markers = [];
    markersSignature = "";
    conversationId = "";
    activeIndex = -1;
    contentHeight = 0;
    navigationToken++;
    apiHistory?.loading?.abort();
    apiHistory = null;
    hideTooltip();
    if (ui) {
      ui.content.replaceChildren();
      ui.content.style.height = "";
    }
  }
  function applyVisibility() {
    if (!ui) return false;
    const wasHidden = ui.timeline.hidden;
    const show = !suppressed && route() && markers.length > 0;
    ui.timeline.hidden = !show;
    if (!show) hideTooltip();
    return wasHidden && show;
  }
  function scrollToMarker(element) {
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof element.scrollIntoView === "function") {
      element.scrollIntoView({
        behavior: reduce ? "auto" : "smooth",
        block: "center",
        inline: "nearest"
      });
    }
  }
  function scrollToRatio(index, count) {
    const anchor = markers.find((marker2) => marker2.element?.isConnected)?.element;
    const metrics = anchor ? scrollMetrics(anchor) : null;
    if (!metrics || !metrics.maxScroll) return;
    const ratio = count > 1 ? clamp(index / (count - 1), 0, 1) : 0;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior = reduce ? "auto" : "smooth";
    const parent = anchor ? scrollParent(anchor) : null;
    const logical = ratio * metrics.maxScroll;
    if (parent) {
      const top = metrics.reverse ? logical - metrics.maxScroll : logical;
      try {
        parent.scrollTo({ top, behavior });
      } catch {
        parent.scrollTop = top;
      }
    } else if (typeof window.scrollTo === "function") {
      try {
        window.scrollTo({ top: logical, behavior });
      } catch {
      }
    }
  }
  function targetElement(targetId, targetText = "") {
    const turns = timelineTurns();
    const found = turns.find(
      (turn) => turn.id === targetId || turn.messageId === targetId || turn.turnKey === targetId
    ) || (targetText ? turns.find((turn) => turn.text === targetText) : void 0);
    return found?.element ?? null;
  }
  function cleanupMessageParam(targetId, originalPath) {
    if (location.pathname !== originalPath) return;
    try {
      const u = new URL(location.href);
      if (u.searchParams.get(MESSAGE_PARAM) !== targetId) return;
      u.searchParams.delete(MESSAGE_PARAM);
      history.replaceState(
        history.state,
        "",
        u.pathname + (u.search || "") + u.hash
      );
    } catch {
    }
  }
  function waitForTarget(targetId, targetText, token, originalPath, timeoutMs) {
    return new Promise((resolve) => {
      const started = Date.now();
      let sightings = 0;
      const check = () => {
        if (token !== navigationToken || location.pathname !== originalPath) {
          resolve(null);
          return;
        }
        const found = targetElement(targetId, targetText);
        if (found) {
          sightings++;
          if (sightings >= 2) {
            resolve(found);
            return;
          }
        } else {
          sightings = 0;
        }
        if (Date.now() - started >= timeoutMs) {
          resolve(null);
          return;
        }
        window.setTimeout(check, 120);
      };
      window.setTimeout(check, 120);
    });
  }
  function finishTarget(found, token, targetId, targetText, originalPath) {
    if (token !== navigationToken) return;
    cleanupMessageParam(targetId, originalPath);
    window.setTimeout(() => {
      if (token !== navigationToken) return;
      const live = targetElement(targetId, targetText) || (found.isConnected ? found : null);
      if (live) scrollToMarker(live);
    }, 160);
  }
  function jumpToMarker(index) {
    const marker2 = markers[index];
    if (!marker2) return;
    const token = ++navigationToken;
    const targetId = marker2.messageId || marker2.turnKey || "";
    const targetText = marker2.text;
    const originalPath = location.pathname;
    if (marker2.element?.isConnected) {
      scrollToMarker(marker2.element);
      return;
    }
    setActiveIndex(index);
    const canRoute = /^[a-f0-9-]{16,}$/i.test(targetId) && /\/c\/[a-z0-9-]+/i.test(originalPath);
    if (!canRoute) {
      scrollToRatio(index, markers.length);
      return;
    }
    try {
      const u = new URL(location.href);
      u.searchParams.set(MESSAGE_PARAM, targetId);
      history.replaceState(null, "", u.pathname + u.search + u.hash);
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    } catch {
      scrollToRatio(index, markers.length);
      return;
    }
    void waitForTarget(targetId, targetText, token, originalPath, 7e3).then(
      (found) => {
        if (token !== navigationToken) return;
        cleanupMessageParam(targetId, originalPath);
        if (found) {
          finishTarget(found, token, targetId, targetText, originalPath);
          return;
        }
        scrollToRatio(index, markers.length);
        window.setTimeout(() => {
          if (token !== navigationToken) return;
          const live = targetElement(targetId, targetText);
          if (live) scrollToMarker(live);
        }, 450);
      }
    );
  }
  function cancelPress() {
    if (pressTimer !== null) {
      window.clearTimeout(pressTimer);
      pressTimer = null;
    }
    if (press) {
      press.dot.classList.remove("holding");
      press = null;
    }
  }
  function onPointerDown(event) {
    const pointer = event;
    const dot = closestDot(event.target);
    if (!dot || !ui) return;
    if (dot.closest(".timeline-track") === null) return;
    if (typeof pointer.button === "number" && pointer.button !== 0) return;
    const key = dot.dataset.timelineKey || "";
    if (!markerForKey(key)) return;
    cancelPress();
    const point = normalizeEventPoint(event);
    press = { dot, key, ...point };
    dot.classList.add("holding");
    pressTimer = window.setTimeout(() => {
      pressTimer = null;
      if (!press || press.dot !== dot) return;
      const own2 = press;
      press = null;
      dot.classList.remove("holding");
      suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
      toggleStar(own2.key);
    }, LONG_PRESS_MS);
  }
  function onPointerMove(event) {
    if (!press) return;
    const point = normalizeEventPoint(event);
    const dx = point.x - press.x;
    const dy = point.y - press.y;
    if (dx * dx + dy * dy > PRESS_TOLERANCE * PRESS_TOLERANCE) cancelPress();
  }
  function bindTimelineEvents(timeline, track) {
    const onClick = (event) => {
      const dot = closestDot(event.target);
      if (!dot) return;
      if (Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const marker2 = markerForKey(dot.dataset.timelineKey || "");
      if (marker2) jumpToMarker(markers.indexOf(marker2));
    };
    const onKeyDown = (event) => {
      const keyEvent = event;
      const dot = closestDot(event.target);
      if (!dot) return;
      const marker2 = markerForKey(dot.dataset.timelineKey || "");
      if (!marker2) return;
      const key = keyEvent.key || "";
      if (key.toLowerCase() === "s" && !keyEvent.ctrlKey && !keyEvent.metaKey && !keyEvent.altKey) {
        keyEvent.preventDefault();
        toggleStar(marker2.key);
        return;
      }
      let nextIndex = null;
      const current = markers.indexOf(marker2);
      if (key === "ArrowDown")
        nextIndex = Math.min(markers.length - 1, current + 1);
      else if (key === "ArrowUp") nextIndex = Math.max(0, current - 1);
      else if (key === "Home") nextIndex = 0;
      else if (key === "End") nextIndex = markers.length - 1;
      if (nextIndex === null) return;
      keyEvent.preventDefault();
      const next = markers[nextIndex];
      next.dot?.focus({ preventScroll: true });
      jumpToMarker(nextIndex);
    };
    const onContextMenu = (event) => {
      if (closestDot(event.target)) event.preventDefault();
    };
    const onMouseOver = (event) => {
      const dot = closestDot(event.target);
      if (dot) showTooltipForDot(dot);
    };
    const onMouseOut = (event) => {
      const dot = closestDot(event.target);
      const to = closestDot(event.relatedTarget);
      if (dot && dot !== to) hideTooltip();
    };
    const onFocusIn = (event) => {
      const dot = closestDot(event.target);
      if (dot) showTooltipForDot(dot);
    };
    const onFocusOut = (event) => {
      const dot = closestDot(event.target);
      if (dot) hideTooltip();
    };
    const onTrackScroll = () => {
      if (!ui) return;
      updateTooltipPosition();
    };
    timeline.addEventListener("click", onClick);
    timeline.addEventListener("keydown", onKeyDown);
    timeline.addEventListener("pointerdown", onPointerDown);
    timeline.addEventListener("contextmenu", onContextMenu);
    timeline.addEventListener("mouseover", onMouseOver);
    timeline.addEventListener("mouseout", onMouseOut);
    timeline.addEventListener("focusin", onFocusIn);
    timeline.addEventListener("focusout", onFocusOut);
    track.addEventListener("scroll", onTrackScroll, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", cancelPress, { passive: true });
    window.addEventListener("pointercancel", cancelPress, { passive: true });
    const onScroll = (event) => {
      if (!ui) return;
      if (event.target === ui.track) {
        updateTooltipPosition();
        return;
      }
      scheduleUpdate("scroll");
    };
    const onResize = () => scheduleUpdate("geometry");
    const onStorage = (event) => {
      if (!ui || !conversationId) return;
      if (event.key === starStorageKey(conversationId)) {
        starred = parseStarIds(event.newValue);
        refreshStarUI();
      } else if (event.key === null) {
        starred = readStars();
        refreshStarUI();
      }
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("storage", onStorage);
    window.visualViewport?.addEventListener("resize", onResize);
    let resizeObserver = null;
    if (typeof ResizeObserver === "function") {
      try {
        resizeObserver = new ResizeObserver(() => scheduleUpdate("geometry"));
        resizeObserver.observe(timeline);
      } catch {
        resizeObserver = null;
      }
    }
    let themeObserver = null;
    if (typeof MutationObserver === "function") {
      themeObserver = new MutationObserver(() => refreshTheme());
      themeObserver.observe(doc$1.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "style"]
      });
      if (doc$1.body)
        themeObserver.observe(doc$1.body, {
          attributes: true,
          attributeFilter: ["class", "data-theme", "style"]
        });
    }
    const colorScheme = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const onColorScheme = () => refreshTheme();
    colorScheme?.addEventListener?.("change", onColorScheme);
    return () => {
      cancelPress();
      cancelScheduledFrame();
      timeline.removeEventListener("click", onClick);
      timeline.removeEventListener("keydown", onKeyDown);
      timeline.removeEventListener("pointerdown", onPointerDown);
      timeline.removeEventListener("contextmenu", onContextMenu);
      timeline.removeEventListener("mouseover", onMouseOver);
      timeline.removeEventListener("mouseout", onMouseOut);
      timeline.removeEventListener("focusin", onFocusIn);
      timeline.removeEventListener("focusout", onFocusOut);
      track.removeEventListener("scroll", onTrackScroll);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", cancelPress);
      window.removeEventListener("pointercancel", cancelPress);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("storage", onStorage);
      window.visualViewport?.removeEventListener("resize", onResize);
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      colorScheme?.removeEventListener?.("change", onColorScheme);
    };
  }
  function cleanupPreviousTimeline() {
    const slot = currentCleanupSlot();
    const previous = slot[CLEANUP_KEY];
    if (typeof previous === "function") {
      try {
        previous();
      } catch {
      }
    }
    slot[CLEANUP_KEY] = void 0;
  }
  function teardownTimeline() {
    cleanupGlobal?.();
    cleanupGlobal = null;
    currentCleanupSlot()[CLEANUP_KEY] = void 0;
    ui?.timeline.remove();
    ui = null;
    markers = [];
    markersSignature = "";
    conversationId = "";
    starred = /* @__PURE__ */ new Set();
    activeIndex = -1;
    contentHeight = 0;
    navigationToken++;
    apiHistory?.loading?.abort();
    apiHistory = null;
    hideTooltip();
    cancelPress();
    cancelScheduledFrame();
  }
  function mountTimeline(root2) {
    if (ui && ui.root === root2) return;
    if (ui) teardownTimeline();
    cleanupPreviousTimeline();
    const style2 = doc$1.createElement("style");
    style2.dataset.localChatTimeline = "";
    style2.textContent = timelineSheet;
    root2.append(style2);
    const timeline = doc$1.createElement("div");
    timeline.className = "timeline-bar";
    timeline.dataset.localChatTimeline = "bar";
    timeline.setAttribute("role", "navigation");
    timeline.setAttribute("aria-label", "对话时间轴");
    timeline.hidden = true;
    const track = doc$1.createElement("div");
    track.className = "timeline-track";
    const content = doc$1.createElement("div");
    content.className = "timeline-track-content";
    track.append(content);
    const tooltip = doc$1.createElement("div");
    tooltip.className = "timeline-tooltip";
    tooltip.id = TOOLTIP_ID;
    tooltip.setAttribute("role", "tooltip");
    tooltip.setAttribute("aria-hidden", "true");
    const tooltipText = doc$1.createElement("div");
    tooltipText.className = "timeline-tooltip-text";
    tooltip.append(tooltipText);
    const help = doc$1.createElement("div");
    help.className = "timeline-sr";
    help.id = HELP_ID;
    help.textContent = "点击圆点跳转到对应的提问。长按圆点或按 S 键收藏，按方向键切换提问，Home 和 End 跳到首尾。";
    timeline.setAttribute("aria-describedby", HELP_ID);
    const live = doc$1.createElement("div");
    live.className = "timeline-sr";
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");
    timeline.append(track, tooltip, help, live);
    root2.append(timeline);
    ui = { root: root2, timeline, track, content, tooltip, tooltipText, live };
    cleanupGlobal = bindTimelineEvents(timeline, track);
    currentCleanupSlot()[CLEANUP_KEY] = cleanupGlobal;
    syncTimeline();
  }
  function setTimelineSuppressed(value) {
    if (suppressed === value) return;
    suppressed = value;
    if (!ui) return;
    if (value) {
      cancelPress();
      cancelScheduledFrame();
      applyVisibility();
    } else {
      syncTimeline();
    }
  }
  function syncTimeline() {
    if (!ui || !ui.timeline.isConnected) return;
    if (suppressed) return;
    if (!route()) {
      if (markers.length || markersSignature) clearMarkers();
      applyVisibility();
      return;
    }
    syncApiHistory();
    const domTurns = timelineTurns();
    const apiTurns = apiUserTurns();
    const turns = sourceTurnsFrom(domTurns, apiTurns);
    if (!turns.length) {
      if (markers.length || markersSignature) clearMarkers();
      applyVisibility();
      return;
    }
    const keys = markerKeys(turns);
    const nextConversationId = conversationIdFromPath(location.pathname);
    const nextSignature = nextConversationId + "" + turns.map((turn, i) => `${keys[i]}${turn.text}`).join("");
    if (nextSignature !== markersSignature) {
      markersSignature = nextSignature;
      conversationId = nextConversationId;
      starred = readStars();
      markers = turns.map((turn, index) => ({
        key: keys[index],
        text: turn.text,
        summary: summarizeTimelineText(turn.text),
        element: turn.element?.isConnected ? turn.element : void 0,
        ...turn.messageId ? { messageId: turn.messageId } : {},
        ...turn.turnKey ? { turnKey: turn.turnKey } : {},
        y: 0
      }));
      buildDots();
      refreshTheme();
      applyVisibility();
      updateGeometry();
      updateActiveFromScroll();
      return;
    }
    let elementsChanged = false;
    markers.forEach((marker2, index) => {
      const turn = turns[index];
      if (!turn) return;
      const linked = turn.element?.isConnected ? turn.element : void 0;
      if (marker2.element !== linked) {
        marker2.element = linked;
        elementsChanged = true;
      }
      marker2.messageId = turn.messageId;
      marker2.turnKey = turn.turnKey;
    });
    refreshTheme();
    const becameVisible = applyVisibility();
    if (becameVisible) {
      updateGeometry();
      updateActiveFromScroll();
    } else if (elementsChanged) {
      updateGeometry();
      updateActiveFromScroll();
    }
  }
  const el = (tag, text = "", className = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  };
  function button(text, click, className = "btn btn-secondary btn-sm", glyph) {
    const node = el("button", text, className);
    node.type = "button";
    if (glyph) node.prepend(icon(glyph));
    node.addEventListener("click", click);
    return node;
  }
  const formats = [
    { value: "MD", label: "Markdown", hint: "继续编辑整理", glyph: "file-text" },
    { value: "HTML", label: "HTML", hint: "保留排版样式", glyph: "file-code" },
    {
      value: "PNG",
      label: "PNG 长图",
      hint: "分享长图，较慢",
      glyph: "file-png"
    },
    { value: "PDF", label: "PDF", hint: "打印预览中另存", glyph: "file-pdf" }
  ];
  function spinner() {
    const node = el("span", "", "spinner");
    node.setAttribute("aria-hidden", "true");
    return node;
  }
  function notice(tone, title, description, actions = []) {
    const node = el("div", "", `notice notice--${tone}`);
    const body = el("div", "", "notice-body");
    node.setAttribute(
      "role",
      tone === "error" || tone === "warn" ? "alert" : "status"
    );
    node.append(
      tone === "loading" ? spinner() : icon(
        tone === "success" ? "check-circle" : tone === "info" ? "info" : "warning-circle"
      ),
      body
    );
    body.append(
      el("div", title, "notice-title"),
      el("div", description, "notice-desc")
    );
    if (actions.length) {
      const row = el("div", "", "notice-actions");
      row.append(...actions);
      body.append(row);
    }
    return node;
  }
  function createView(close, onMode, onFormat) {
    const back = el("div", "", "back");
    const pane = el("section", "", "pane dialog");
    pane.setAttribute("role", "dialog");
    pane.setAttribute("aria-modal", "true");
    pane.setAttribute("aria-labelledby", "export-title");
    pane.setAttribute("aria-describedby", "export-session");
    pane.id = "export-dialog";
    pane.tabIndex = -1;
    back.append(pane);
    const head = el("header", "", "dialog-head");
    const copy = el("div", "", "head-copy");
    const eyebrow = el("div", "本地生成 · 内容不会上传", "eyebrow");
    eyebrow.prepend(icon("shield-check"));
    const title = el("h2", "导出当前会话");
    title.id = "export-title";
    const session = el("p", "", "session-title");
    session.id = "export-session";
    const sessionName = el("span", "", "session-name");
    session.append(el("span", "会话", "session-label"), sessionName);
    copy.append(eyebrow, title, session);
    const closeButton = button("", close, "icon-btn", "x");
    closeButton.setAttribute("aria-label", "关闭导出窗口");
    closeButton.dataset.focusKey = "close";
    head.append(copy, closeButton);
    const body = el("div", "", "dialog-body");
    const workspace = el("div", "", "workspace");
    const main = el("div", "", "main");
    const scope2 = el("fieldset", "", "scope-fieldset");
    scope2.append(el("legend", "导出范围", "sr-only"));
    const segmented = el("div", "", "segmented");
    const modes = /* @__PURE__ */ new Map();
    const choices = [
      ["whole", "整段会话", "stack"],
      ["select", "选择问答", "list-checks"],
      ["answers", "仅选回答", "chat-dots"]
    ];
    for (const [value, text, glyph] of choices) {
      const label = el("label", "", "seg");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "scope";
      radio.value = value;
      radio.dataset.focusKey = `scope-${value}`;
      radio.setAttribute("aria-describedby", "export-scope-hint");
      radio.addEventListener("change", () => {
        if (radio.checked) onMode(value);
      });
      const caption = el("span", text);
      caption.prepend(icon(glyph));
      label.append(radio, caption);
      segmented.append(label);
      modes.set(value, radio);
    }
    const scopeHint = el("p", "", "scope-hint");
    scopeHint.id = "export-scope-hint";
    scope2.append(segmented, scopeHint);
    const historyRegion = el("div", "", "history-region");
    const toolbar = el("div", "", "list-toolbar");
    const toolbarLeft = el("div", "", "toolbar-left");
    const listCount = el("span", "", "list-count");
    toolbarLeft.append(el("span", "会话内容", "list-title"), listCount);
    const toolbarRight = el("div", "", "toolbar-right");
    toolbar.append(toolbarLeft, toolbarRight);
    const list = el("div", "", "list message-scroll");
    list.tabIndex = 0;
    list.setAttribute("role", "region");
    list.setAttribute("aria-label", "可导出的会话内容");
    const messages = el("div", "", "message-list");
    list.append(messages);
    main.append(scope2, historyRegion, toolbar, list);
    const rail = el("aside", "", "rail");
    rail.setAttribute("aria-label", "导出摘要与操作");
    const summary = el("section", "", "summary-card");
    const summaryTop = el("div", "", "summary-top");
    const badge = el("span", "", "badge");
    summaryTop.append(el("span", "导出摘要", "rail-label"), badge);
    const counts = el("div", "", "counts");
    const q = el("span", "0", "count-num");
    const a = el("span", "0", "count-num");
    for (const [number, label] of [
      [q, "个问题"],
      [a, "个回答"]
    ]) {
      const count = el("div", "", "count");
      count.append(number, el("span", label, "count-label"));
      counts.append(count);
    }
    const summaryNote = el("p", "", "summary-note");
    const filenameRow = el("div", "", "filename-row");
    const filenameLabel = el("span", "", "filename-label");
    const filename = el("code", "", "filename-code");
    filenameRow.append(filenameLabel, filename);
    summary.append(summaryTop, counts, summaryNote, filenameRow);
    const formatFieldset = el("fieldset", "", "format-fieldset");
    formatFieldset.append(el("legend", "文件格式", "rail-label"));
    const grid = el("div", "", "format-grid");
    const formatInputs = /* @__PURE__ */ new Map();
    for (const f of formats) {
      const card = el("label", "", "format-card");
      const radio = el("input");
      radio.type = "radio";
      radio.name = "format";
      radio.value = f.value;
      radio.dataset.focusKey = `format-${f.value}`;
      radio.addEventListener("change", () => {
        if (radio.checked) onFormat(f.value);
      });
      const top = el("span", "", "fc-top");
      const mark = el("span", "", "fc-icon");
      mark.append(icon(f.glyph));
      top.append(mark, el("span", f.label, "fc-title"));
      const check = el("span", "", "fc-check");
      check.append(icon("check"));
      card.append(radio, top, el("span", f.hint, "fc-desc"), check);
      grid.append(card);
      formatInputs.set(f.value, radio);
    }
    formatFieldset.append(grid);
    const feedback = el("div", "", "rail-feedback");
    const cta = el("div", "", "cta-area");
    const reason = el("p", "", "cta-reason");
    reason.id = "export-reason";
    const run = button("导出为 MD", () => {
    }, "btn btn-primary btn-lg primary");
    run.dataset.focusKey = "export";
    const secondary = el("div", "", "cta-stack");
    const helper = el("p", "", "cta-helper");
    helper.id = "export-helper";
    run.setAttribute("aria-describedby", `${reason.id} ${helper.id}`);
    cta.append(reason, run, secondary, helper);
    rail.append(summary, formatFieldset, feedback, cta);
    workspace.append(main, rail);
    body.append(workspace);
    const live = el("div", "", "sr-only");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");
    pane.append(head, body, live);
    return {
      back,
      pane,
      closeButton,
      sessionName,
      modes,
      scopeHint,
      historyRegion,
      toolbarRight,
      listCount,
      list,
      messages,
      rail,
      badge,
      q,
      a,
      summaryNote,
      filenameLabel,
      filename,
      formatInputs,
      formatFieldset,
      feedback,
      reason,
      run,
      secondary,
      helper,
      live
    };
  }
  const doc = document;
  let host;
  let root;
  let ctl;
  let activeUrl;
  let closeActive = null;
  let refreshActive = null;
  function mount() {
    if (!host && doc.body) {
      host = el("div");
      host.dataset.localChatExport = "";
      root = host.attachShadow({ mode: "open" });
      root.append(el("style", sheet));
      ctl = button("导出会话", open, "launch launch-fab", "download-simple");
      ctl.setAttribute("aria-haspopup", "dialog");
      ctl.setAttribute("aria-controls", "export-dialog");
      root.append(ctl);
      mountTimeline(root);
      doc.body.append(host);
    }
    if (root) mountTimeline(root);
    if (closeActive && activeUrl !== state()) closeActive();
    else refreshActive?.();
    if (ctl) ctl.hidden = !route();
    syncTimeline();
  }
  function open() {
    if (!route() || closeActive || !root) return;
    const shadow = root;
    const url = state();
    const lifetime = new AbortController();
    let ms = collect();
    let domSnapshot = ms;
    let mode = "whole";
    let selected = /* @__PURE__ */ new Set();
    const expandedMessages = /* @__PURE__ */ new Set();
    let bulkAnswers = false;
    let closed = false;
    let format = "MD";
    let apiRoot = null;
    let uncertain = false;
    let history2 = { kind: "idle" };
    let result = { kind: "idle" };
    let historyTask = null;
    let pending = null;
    let exportTask = null;
    let isStreaming = streaming();
    let pageProblem = "";
    let historyKey = "";
    let feedbackKey = "";
    let announceTimer;
    const prior = doc.activeElement instanceof HTMLElement && doc.activeElement !== host && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement ? doc.activeElement : ctl;
    const background = [...doc.body.children].filter(
      (node) => node instanceof HTMLElement && node !== host
    ).map((node) => ({ node, inert: node.inert }));
    for (const { node } of background) node.inert = true;
    const priorOverflow = doc.body.style.overflow;
    doc.body.style.overflow = "hidden";
    const v = createView(
      close,
      (next) => {
        if (busy()) return;
        mode = next;
        if (mode === "answers") selected = answerSelection(ms, selected);
        resetResult();
        render(true);
        announce2(
          `已切换为${v.modes.get(next)?.parentElement?.textContent || ""}，已选 ${currentScope().questions} 个问题、${currentScope().answers} 个回答。`
        );
      },
      (next) => {
        if (busy()) return;
        format = next;
        resetResult();
        render();
        announce2(`已选择 ${formatLabel(next)} 格式。`);
      }
    );
    shadow.append(v.back);
    activeUrl = url;
    closeActive = close;
    refreshActive = refreshPage;
    setTimelineSuppressed(true);
    const focusKey = (key) => {
      const node = [
        ...v.pane.querySelectorAll("[data-focus-key]")
      ].find(
        (node2) => node2.dataset.focusKey === key && !node2.hasAttribute("disabled") && !node2.closest("[hidden]")
      );
      node?.focus({ preventScroll: true });
    };
    function announce2(text) {
      clearTimeout(announceTimer);
      v.live.textContent = "";
      announceTimer = setTimeout(() => {
        if (!closed) v.live.textContent = text;
      }, 50);
    }
    function busy() {
      return exportTask !== null;
    }
    function resetResult() {
      if (!busy()) result = { kind: "idle" };
    }
    function formatLabel(f = format) {
      return formats.find((item) => item.value === f).label;
    }
    function currentScope() {
      return exportScope({
        messages: ms,
        mode,
        selected,
        bulkAnswers,
        historyApplied: !!apiRoot,
        conversationTitle: sessionTitle(),
        busy: busy(),
        printPreview: format === "PDF"
      });
    }
    function sessionTitle() {
      return conversationTitle() || apiRoot?.root.title || capture?.current()?.root.title || plain(ms.find((m) => m.role === "user")?.content || { text: "" }).replace(/\s+/g, " ").trim();
    }
    function checkPage() {
      throwIfAborted(lifetime.signal);
      if (closed || !route() || state() !== url)
        throw Error("当前会话已切换，请重新打开导出。");
      if (streaming()) throw Error("回答仍在生成。请等待结束后重试。");
      const now = collect();
      try {
        assertVisibleSubset(domSnapshot, now);
      } catch (error) {
        if (domSnapshot.length) pageProblem = errorText(error);
        throw error;
      }
      return now;
    }
    function check() {
      const now = checkPage();
      if (!apiRoot) return;
      try {
        if (capture?.current() !== apiRoot)
          throw Error("会话数据已刷新，请重新打开导出。");
        if (verifyBranch(ms, now) === "uncertain" && !uncertain)
          throw Error("可见消息不足，请重新打开导出。");
      } catch (error) {
        pageProblem = errorText(error);
        throw error;
      }
    }
    function close() {
      if (closed) return;
      closed = true;
      stopHistory();
      exportTask?.abort(new Error("已取消导出。"));
      lifetime.abort();
      clearTimeout(announceTimer);
      doc.removeEventListener("focusin", keepFocus, true);
      for (const { node, inert } of background) node.inert = inert;
      if (doc.body.style.overflow === "hidden")
        doc.body.style.overflow = priorOverflow;
      v.back.remove();
      closeActive = refreshActive = null;
      setTimelineSuppressed(false);
      if (prior?.isConnected) prior.focus();
      else ctl?.focus();
    }
    function keepFocus(event) {
      if (!closed && !event.composedPath().includes(v.pane))
        v.closeButton.focus();
    }
    doc.addEventListener("focusin", keepFocus, true);
    v.pane.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Tab") {
        const nodes = [
          ...v.pane.querySelectorAll("button,input,[tabindex='0']")
        ].filter(
          (node) => !node.hasAttribute("disabled") && node.getClientRects().length && !(node instanceof HTMLInputElement && node.type === "radio" && !node.checked)
        );
        const first = nodes[0], last = nodes.at(-1), active = shadow.activeElement;
        if (event.shiftKey && (active === first || !v.pane.contains(active))) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && (active === last || !v.pane.contains(active))) {
          event.preventDefault();
          first?.focus();
        }
      }
    });
    v.run.addEventListener("click", () => {
      if (result.kind === "success" || result.kind === "print") close();
      else void doExport();
    });
    function contextualButton(text, fn, key, glyph, style2) {
      const node = button(text, fn, style2 || "btn btn-secondary btn-sm", glyph);
      node.dataset.focusKey = key;
      node.disabled = busy();
      return node;
    }
    function renderHistory() {
      const gap = pagemeta(ms).gap;
      const key = JSON.stringify([
        history2,
        isStreaming,
        pageProblem,
        gap,
        busy(),
        uncertain,
        ms.length
      ]);
      if (key === historyKey) return;
      historyKey = key;
      v.historyRegion.replaceChildren();
      if (gap)
        v.historyRegion.append(
          notice(
            "warn",
            "可见轮次编号不连续",
            "页面可能没有展示全部轮次，导出前请核对最早一轮和已选条数。"
          )
        );
      if (pageProblem) {
        v.historyRegion.append(
          notice("warn", "页面内容已变化，请重新读取", pageProblem, [
            contextualButton(
              "重新读取页面",
              rescanPage,
              "rescan",
              "arrow-clockwise"
            )
          ])
        );
      }
      if (isStreaming) {
        v.historyRegion.append(
          notice(
            "warn",
            "回答仍在生成中",
            "请等当前回答生成结束后再导出，避免保存不完整的内容。",
            [
              contextualButton(
                "重新检查",
                () => refreshPage(true),
                "recheck",
                "arrow-clockwise"
              )
            ]
          )
        );
      }
      let card = null;
      switch (history2.kind) {
        case "loading":
          card = notice(
            "loading",
            "正在补充更早的记录…",
            history2.page ? `正在加载第 ${history2.page} 页；完成并核验后更新列表。你可以先勾选，也可以直接导出当前记录。` : "正在等待当前会话请求。你可以先勾选，也可以直接导出当前记录。",
            [
              contextualButton(
                "取消加载",
                () => {
                  stopHistory();
                  history2 = { kind: "cancelled", forExport: false };
                  render();
                },
                "history-cancel",
                void 0,
                "btn btn-ghost btn-sm"
              )
            ]
          );
          break;
        case "failed":
          card = notice("error", "历史加载失败", history2.message, [
            contextualButton(
              "重试加载",
              () => void loadEarlier(),
              "history-retry",
              "arrow-clockwise"
            )
          ]);
          card.querySelector(".notice-body")?.append(
            el(
              "div",
              "不加载历史，也可以继续导出当前网页记录。",
              "notice-hint"
            )
          );
          break;
        case "pending":
          card = notice(
            "warn",
            "无法核实当前分支",
            "可靠消息不足 2 条，无法确认历史记录与当前分支一致。采用后可能替换网页内容，无法匹配的选择不会保留。",
            [
              contextualButton(
                "采用未核实的历史",
                () => {
                  if (pending) applyHistory(pending, true);
                },
                "history-accept",
                void 0,
                "btn btn-amber btn-sm"
              ),
              contextualButton(
                "保留网页记录",
                () => {
                  stopHistory();
                  history2 = { kind: "dismissed" };
                  render();
                },
                "history-reject"
              )
            ]
          );
          card.querySelector(".notice-body")?.append(
            el(
              "div",
              "不采用历史，也可以直接导出当前网页记录。",
              "notice-hint"
            )
          );
          break;
        case "cancelled":
          card = notice(
            "info",
            history2.forExport ? "已停止加载历史" : "已取消加载，保留网页记录",
            history2.forExport ? "本次导出只包含当前已加载的内容，历史记录未补充。" : "当前列表只含网页消息，仍可继续选择或导出。",
            [
              contextualButton(
                "继续加载",
                () => void loadEarlier(),
                "history-retry",
                "arrow-clockwise",
                "btn btn-ghost btn-sm"
              )
            ]
          );
          break;
        case "dismissed":
          card = notice(
            "info",
            "已保留网页记录",
            "未采用历史记录，当前列表只含网页消息。",
            [
              contextualButton(
                "重新加载",
                () => void loadEarlier(),
                "history-retry",
                "arrow-clockwise",
                "btn btn-ghost btn-sm"
              )
            ]
          );
          break;
        case "applied":
          card = notice(
            "success",
            `已采用${uncertain ? "未核实的历史" : "历史记录"} · 共 ${ms.length} 条`,
            uncertain ? "历史与当前分支的一致性未核实，导出将标记为部分记录。" : "历史完整性及分支未独立核实，导出将标记为部分记录。"
          );
          if (history2.lost) {
            const lost = el("div", "", "lost-note");
            lost.append(
              icon("warning-circle"),
              el(
                "span",
                `有 ${history2.lost} 条选择无法可靠匹配，已取消勾选，请重新核对并选择。`
              )
            );
            card.querySelector(".notice-body")?.append(lost);
          }
          break;
      }
      if (card) {
        if (isStreaming || pageProblem) {
          for (const control of card.querySelectorAll("button"))
            control.disabled = true;
        }
        v.historyRegion.append(card);
      }
    }
    function renderToolbar() {
      const count = mode === "whole" ? ms.length : ms.filter((m) => eligible(mode, m)).length;
      v.listCount.textContent = `${mode === "whole" ? "已加载" : "显示"} ${count} 条`;
      v.toolbarRight.replaceChildren();
      if (mode === "whole")
        v.toolbarRight.append(
          el("span", "全部已加载消息都会导出", "toolbar-hint")
        );
      else {
        if (mode === "answers") {
          const all = contextualButton(
            "全选已加载回答",
            () => {
              selected = answerSelection(ms);
              bulkAnswers = true;
              resetResult();
              render(true);
              announceCounts();
            },
            "select-all",
            "list-checks",
            "link-btn"
          );
          const ids = [...answerSelection(ms)];
          all.disabled = busy() || !ids.length || ids.every((id) => selected.has(id));
          v.toolbarRight.append(all);
        } else
          v.toolbarRight.append(el("span", "可逐条或按轮勾选", "toolbar-hint"));
        const clear = contextualButton(
          "清空选择",
          () => {
            selected.clear();
            bulkAnswers = false;
            resetResult();
            render(true);
            announceCounts();
          },
          "clear",
          void 0,
          "link-btn"
        );
        clear.disabled = busy() || !selected.size;
        v.toolbarRight.append(clear);
      }
    }
    function announceCounts() {
      const scope2 = currentScope();
      announce2(
        `已选 ${scope2.questions} 个问题、${scope2.answers} 个回答${scope2.partial ? "，将保存为部分记录" : ""}。`
      );
    }
    function renderList() {
      const y = v.list.scrollTop;
      v.messages.replaceChildren();
      const rounds = [];
      for (let i = 0; i < ms.length; i++) {
        if (ms[i].role === "user" || !rounds.length) rounds.push([]);
        rounds.at(-1).push(i);
      }
      if (!rounds.length) {
        const empty = el("div", "", "empty-state");
        const glyph = el("div", "", "empty-icon");
        glyph.append(icon("file-text"));
        empty.append(
          glyph,
          el("h3", "还没有可导出的消息"),
          el("p", "页面里还没有识别到对话。等页面加载完成后，重新读取一次。"),
          contextualButton(
            "重新读取页面",
            rescanPage,
            "empty-reload",
            "arrow-clockwise"
          )
        );
        v.messages.append(empty);
      }
      function checkbox(checked, text, key, change) {
        const wrap = el("span", "", "check");
        const input = el("input");
        input.type = "checkbox";
        input.checked = checked;
        input.disabled = busy();
        input.dataset.focusKey = key;
        input.setAttribute("aria-label", text);
        input.addEventListener("change", () => {
          if (!busy()) change(input.checked);
        });
        wrap.append(input, el("span", "", "box"));
        return { wrap, input };
      }
      for (const [j, group] of rounds.entries()) {
        const ids = group.filter((i) => eligible(mode, ms[i]));
        if (!ids.length) continue;
        const card = el("section", "", "round");
        card.setAttribute("aria-label", `第 ${j + 1} 轮`);
        const head = el("div", "", "round-head");
        let roundCheck;
        if (mode === "select" && ids.length > 1) {
          const label = el("label");
          const box = checkbox(
            false,
            `选择第 ${j + 1} 轮的全部消息`,
            `round-${j}`,
            (checked) => {
              ids.forEach(
                (i) => checked ? selected.add(i) : selected.delete(i)
              );
              bulkAnswers = false;
              resetResult();
              render(true);
              announceCounts();
            }
          );
          roundCheck = box.input;
          label.append(box.wrap);
          head.append(label);
        }
        head.append(
          el("span", `第 ${j + 1} 轮`, "round-index"),
          el("span", "", "round-rule"),
          el("span", `${ids.length} 条`, "round-count")
        );
        const body = el("div", "", "round-body");
        const syncRound = () => {
          const n = ids.filter((i) => selected.has(i)).length;
          card.classList.toggle("has-selection", mode !== "whole" && n > 0);
          if (roundCheck) {
            roundCheck.checked = n === ids.length;
            roundCheck.indeterminate = n > 0 && n < ids.length;
          }
        };
        for (const i of ids) {
          const message = ms[i];
          const row = el(mode === "whole" ? "div" : "label", "", "row msg-row");
          row.classList.toggle(
            "is-selected",
            mode !== "whole" && selected.has(i)
          );
          if (mode !== "whole") {
            const box = checkbox(
              selected.has(i),
              `第 ${j + 1} 轮${labels[message.role]}`,
              `msg-${i}`,
              (checked) => {
                checked ? selected.add(i) : selected.delete(i);
                bulkAnswers = false;
                row.classList.toggle("is-selected", checked);
                syncRound();
                resetResult();
                render();
                announceCounts();
              }
            );
            row.append(box.wrap);
          }
          const snippet = el(
            "span",
            plain(message.content).replace(/\s+/g, " ").trim() || "[无可预览文本]",
            "snippet"
          );
          snippet.title = snippet.textContent || "";
          snippet.id = `export-message-${i}`;
          row.append(
            el("span", labels[message.role], `role role--${message.role}`),
            snippet
          );
          const item = el("div", "", "message-item");
          item.append(row);
          if ((snippet.textContent || "").length > 72) {
            const expand = button(
              "",
              () => {
                if (expandedMessages.has(message.id))
                  expandedMessages.delete(message.id);
                else expandedMessages.add(message.id);
                syncExpansion();
              },
              "snippet-toggle"
            );
            expand.dataset.focusKey = `preview-${i}`;
            expand.setAttribute("aria-controls", snippet.id);
            expand.disabled = busy();
            const syncExpansion = () => {
              const expanded = expandedMessages.has(message.id);
              snippet.classList.toggle("is-expanded", expanded);
              expand.textContent = expanded ? "收起" : "全文";
              expand.setAttribute(
                "aria-label",
                `${expanded ? "收起" : "展开"}第 ${j + 1} 轮${labels[message.role]}全文`
              );
              expand.setAttribute("aria-expanded", String(expanded));
            };
            syncExpansion();
            item.append(expand);
          }
          body.append(item);
        }
        syncRound();
        card.append(head, body);
        v.messages.append(card);
      }
      v.list.scrollTop = y;
    }
    function renderSummary() {
      const scope2 = currentScope();
      const count = scope2.questions + scope2.answers;
      v.q.textContent = String(scope2.questions);
      v.a.textContent = String(scope2.answers);
      v.sessionName.textContent = scope2.title;
      v.sessionName.title = scope2.title;
      v.badge.className = `badge badge--${!ms.length ? "muted" : scope2.partial ? "partial" : "visible"}`;
      v.badge.replaceChildren(
        icon(
          !ms.length ? "info" : scope2.partial ? "warning-circle" : "shield-check"
        ),
        doc.createTextNode(
          !ms.length ? "无可导出内容" : scope2.partial ? "部分记录" : "当前可见选段"
        )
      );
      v.summaryNote.textContent = !ms.length ? "页面里还没有识别到对话。" : scope2.partial ? bulkAnswers ? "全选只包含点击时已加载的回答，之后加载的历史不会自动追加。" : apiRoot ? "已采用历史记录，历史完整性及分支未独立核实。" : "包含当前已加载的全部消息，历史完整性及分支未独立核实。" : "仅包含当前勾选且网页已展示的内容。";
      v.filenameLabel.textContent = format === "PDF" ? "打印标题预览" : "文件名预览";
      v.filename.textContent = count ? scope2.filename(/* @__PURE__ */ new Date()) + (format === "PDF" ? "" : `.${format.toLowerCase()}`) : "—";
      v.filename.title = (v.filename.textContent || "") + (format === "PDF" ? "；PDF 保存名以浏览器为准。" : "");
    }
    function statusCard(tone, title) {
      const card = el("div", "", `status-card status-card--${tone}`);
      card.setAttribute("role", tone === "error" ? "alert" : "status");
      const head = el("div", "", "status-head");
      head.append(
        tone === "progress" ? spinner() : icon(
          tone === "success" ? "check-circle" : tone === "error" ? "warning-circle" : "printer"
        ),
        el("div", title, "status-title")
      );
      card.append(head);
      return card;
    }
    function renderFeedback() {
      const key = JSON.stringify(result);
      if (key === feedbackKey) return;
      feedbackKey = key;
      v.feedback.replaceChildren();
      if (result.kind === "idle") return;
      if (result.kind === "cancelled") {
        v.feedback.append(
          notice("info", "已取消导出", "没有生成文件，当前选择已保留。")
        );
        return;
      }
      if (result.kind === "preparing" || result.kind === "rendering") {
        const card = statusCard(
          "progress",
          result.kind === "rendering" ? "正在生成 PNG 长图" : "正在准备本地文件…"
        );
        if (result.kind === "rendering") {
          const { current, total } = result;
          card.querySelector(".status-head")?.append(el("span", `第 ${current} / ${total} 段`, "status-step"));
          const progress = el("div", "", "progress");
          progress.setAttribute("role", "progressbar");
          progress.setAttribute("aria-label", "PNG 长图渲染进度");
          progress.setAttribute("aria-valuemin", "0");
          progress.setAttribute("aria-valuemax", String(total));
          const completed = Math.max(0, current - 1);
          progress.setAttribute("aria-valuenow", String(completed));
          progress.setAttribute(
            "aria-valuetext",
            `正在处理第 ${current} 段，共 ${total} 段`
          );
          const fill = el("span");
          fill.style.width = `${Math.round(completed / total * 100)}%`;
          progress.append(fill);
          const meta = el("div", "", "progress-meta");
          meta.append(
            el("span", `${Math.round(completed / total * 100)}% 已完成`),
            el("span", "本地分段渲染")
          );
          card.append(progress, meta);
        }
        card.append(
          el(
            "p",
            format === "PNG" ? "长图在本地分段渲染并拼接，请保持页面打开。" : `${formatLabel()} · 正在生成所选记录。`,
            "status-text"
          )
        );
        if (format === "PNG") {
          const actions = el("div", "", "status-actions");
          const cancel = button("取消导出", cancelExport);
          cancel.dataset.focusKey = "cancel-export";
          actions.append(cancel);
          card.append(actions);
        }
        v.feedback.append(card);
      } else if (result.kind === "failed") {
        const card = statusCard("error", `${formatLabel()} 导出失败`);
        card.append(el("p", result.message, "status-text"));
        const actions = el("div", "", "status-actions");
        if (pageProblem)
          actions.append(
            button("重新读取页面", rescanPage, void 0, "arrow-clockwise")
          );
        else
          for (const next of ["HTML", "PDF"]) {
            if (next === format) continue;
            actions.append(
              button(`改用 ${next}`, () => {
                format = next;
                resetResult();
                render();
                v.run.focus();
              })
            );
          }
        if (actions.childElementCount) card.append(actions);
        v.feedback.append(card);
      } else {
        const { file } = result;
        const isPrint = result.kind === "print";
        const card = statusCard(
          isPrint ? "info" : "success",
          isPrint ? "已打开打印预览" : "已交给浏览器下载"
        );
        card.append(
          el(
            "div",
            `${formatLabel(file.format)} · ${file.count} 条记录 · ${file.partial ? "部分记录" : "当前可见选段"}`,
            "status-sub"
          )
        );
        const chip = el("div", "", "file-chip");
        chip.append(
          icon(formats.find((f) => f.value === file.format).glyph),
          el("span", file.name)
        );
        card.append(chip);
        if (isPrint) {
          const steps = el("ol", "", "print-steps");
          for (const [i, text] of [
            "在浏览器预览中选择「另存为 PDF」",
            "选择保存位置并确认保存"
          ].entries()) {
            const step = el("li");
            step.append(el("b", String(i + 1)), el("span", text));
            steps.append(step);
          }
          card.append(
            steps,
            el(
              "p",
              "关闭预览不代表已保存；脚本无法检测你是否完成了保存。",
              "status-text"
            )
          );
        } else
          card.append(
            el(
              "p",
              "请在浏览器下载列表中查看。" + (file.partial ? "文件名带「-部分」，表示历史完整性及分支未经独立核实。" : ""),
              "status-text"
            )
          );
        v.feedback.append(card);
      }
    }
    function renderActions() {
      const scope2 = currentScope();
      const done = result.kind === "success" || result.kind === "print";
      const processing = busy();
      v.rail.classList.toggle("is-result", processing || done);
      v.rail.classList.toggle("is-error", result.kind === "failed");
      v.formatFieldset.hidden = processing || done || result.kind === "failed";
      for (const [value, input] of v.modes) {
        input.checked = mode === value;
        input.disabled = processing;
      }
      for (const [value, input] of v.formatInputs) {
        input.checked = format === value;
        input.disabled = processing;
        input.parentElement?.classList.toggle("is-selected", input.checked);
      }
      v.scopeHint.textContent = mode === "whole" ? "导出当前已加载的全部问题与回答，将保存为部分记录。" : mode === "select" ? "按轮次或单条勾选；切到「仅选回答」会移除已选问题。" : "只勾选回答；全选只包含点击时已加载的回答。";
      const reason = isStreaming ? "回答仍在生成，结束后再导出。" : pageProblem ? "页面内容已变化，请重新读取后再导出。" : !ms.length ? "没有可导出的消息。" : !(scope2.questions + scope2.answers) ? "至少选择 1 个问题或回答。" : "";
      v.reason.hidden = !reason || done || processing;
      v.reason.replaceChildren(icon("info"), el("span", reason));
      v.reason.classList.toggle("cta-reason--warn", isStreaming || !!pageProblem);
      const caption = done ? "完成" : processing ? format === "PNG" ? "正在生成 PNG 长图…" : "正在准备…" : result.kind === "failed" ? format === "PDF" ? "重试打开打印预览" : `重试导出 ${format}` : format === "PDF" ? "打开 PDF 打印预览" : `导出为 ${format}`;
      v.run.replaceChildren(doc.createTextNode(caption));
      if (!done)
        v.run.prepend(
          processing ? spinner() : icon(format === "PDF" ? "printer" : "download-simple")
        );
      v.run.disabled = !done && (!scope2.prepare || isStreaming || !!pageProblem);
      v.run.setAttribute("aria-busy", String(processing));
      v.closeButton.title = processing ? "关闭将取消当前导出" : "关闭导出窗口";
      v.secondary.replaceChildren();
      if (done) {
        const again = button(
          result.kind === "print" ? "再次打开打印预览" : "再导出一次",
          () => {
            const wasPrint = result.kind === "print";
            result = { kind: "idle" };
            render();
            if (wasPrint) void doExport();
            else {
              v.run.focus();
              announce2("已返回导出设置，当前选择已保留。");
            }
          },
          "btn btn-ghost"
        );
        again.dataset.focusKey = "again";
        v.secondary.append(again);
      }
      v.helper.textContent = processing ? "关闭窗口也会取消导出；取消导出保留当前窗口内的选择。" : done ? "不含附件原件。" : !ms.length ? "不会生成空文件。" : history2.kind === "loading" ? "现在导出会停止加载历史，只保存当前已加载的内容。" : scope2.partial ? "文件名与打印标题会带「-部分」，不含附件原件。" : "只保存当前可见的选段，不含附件原件。";
    }
    function render(list = false) {
      if (closed) return;
      const focused = shadow.activeElement;
      const key = focused instanceof HTMLElement ? focused.dataset.focusKey : void 0;
      if (list) renderList();
      renderHistory();
      renderToolbar();
      renderSummary();
      renderFeedback();
      renderActions();
      if (focused && !focused.isConnected) {
        if (key) focusKey(key);
        if (!v.pane.contains(shadow.activeElement))
          v.modes.get(mode)?.focus({ preventScroll: true });
      }
    }
    function stopHistory() {
      historyTask?.abort();
      historyTask = null;
      pending = null;
    }
    function historyFailed(error) {
      historyTask = null;
      pending = null;
      history2 = { kind: "failed", message: errorText(error) };
      render();
    }
    function applyHistory(candidate, confirmed) {
      if (busy() || closed) return;
      try {
        const next = candidate.apply(selected, confirmed);
        const lost = selected.size - next.selected.size;
        ms = next.records;
        selected = next.selected;
        apiRoot = next.root;
        uncertain = next.uncertain;
        historyTask = null;
        pending = null;
        bulkAnswers = false;
        history2 = { kind: "applied", lost };
        resetResult();
        render(true);
        announce2(
          `已采用历史记录，共 ${ms.length} 条。${lost ? `有 ${lost} 条选择无法匹配，请重新核对。` : ""}`
        );
      } catch (error) {
        historyFailed(error);
      }
    }
    async function loadEarlier() {
      if (busy() || historyTask || !capture || apiRoot || closed || isStreaming || !ms.length || pageProblem)
        return;
      const task = new AbortController();
      historyTask = task;
      history2 = { kind: "loading", page: 0 };
      render();
      try {
        const candidate = await prepareHistory(
          capture,
          location.origin,
          domSnapshot,
          task.signal,
          checkPage,
          (page) => {
            if (historyTask !== task || closed) return;
            history2 = { kind: "loading", page };
            render();
          }
        );
        if (historyTask !== task || closed) return;
        if (candidate.status === "uncertain") {
          pending = candidate;
          history2 = { kind: "pending" };
          render();
        } else applyHistory(candidate, false);
      } catch (error) {
        if (historyTask === task && !closed) historyFailed(error);
      }
    }
    function rescanPage() {
      if (busy() || closed || state() !== url) return;
      stopHistory();
      const next = collect();
      let moved;
      try {
        moved = preserveSelection(ms, next, selected);
      } catch (error) {
        pageProblem = errorText(error);
        render();
        return;
      }
      const lost = selected.size - moved.size;
      ms = domSnapshot = next;
      selected = moved;
      apiRoot = null;
      uncertain = false;
      pageProblem = "";
      isStreaming = streaming();
      history2 = { kind: "idle" };
      result = { kind: "idle" };
      render(true);
      announce2(
        `已重新读取 ${ms.length} 条消息。${lost ? `${lost} 条选择无法可靠匹配，请重新核对。` : ""}`
      );
      void loadEarlier();
    }
    function refreshPage(explicit = false) {
      if (closed) return;
      const next = streaming();
      if (next === isStreaming) {
        if (explicit)
          announce2(next ? "回答仍在生成，请稍候。" : "回答已结束，可以导出。");
        return;
      }
      const wasStreaming = isStreaming;
      isStreaming = next;
      if (next) {
        stopHistory();
        if (history2.kind === "loading" || history2.kind === "pending")
          history2 = { kind: "cancelled", forExport: false };
      } else if (wasStreaming && !busy()) {
        const anchors = domSnapshot.filter((m) => m.stableId);
        try {
          const now = collect();
          if (anchors.length !== domSnapshot.length || !anchors.length)
            throw Error("回答已结束，请重新读取页面后导出。");
          assertApiBranch(now, anchors);
          rescanPage();
          return;
        } catch (error) {
          pageProblem = errorText(error);
        }
      }
      render();
    }
    function cancelExport() {
      const task = exportTask;
      if (!task) return;
      exportTask = null;
      task.abort(new Error("已取消导出。"));
      result = { kind: "cancelled" };
      render(true);
      v.run.focus();
      announce2("已取消导出，当前选择已保留。");
    }
    async function doExport() {
      if (busy() || closed) return;
      isStreaming = streaming();
      const scope2 = currentScope();
      if (!scope2.prepare || isStreaming || pageProblem) {
        render();
        return;
      }
      let task = null;
      try {
        check();
        const f = format;
        const { out, name } = scope2.prepare(/* @__PURE__ */ new Date());
        if (historyTask || pending) {
          const wasLoading = history2.kind === "loading";
          stopHistory();
          history2 = wasLoading ? { kind: "cancelled", forExport: true } : { kind: "dismissed" };
        }
        task = new AbortController();
        exportTask = task;
        const ownTask = task;
        const taskCheck = () => {
          throwIfAborted(ownTask.signal);
          check();
        };
        result = { kind: "preparing" };
        render(true);
        const file = {
          name: name + (f === "PDF" ? "" : `.${f.toLowerCase()}`),
          format: f,
          count: out.ms.length,
          partial: scope2.partial
        };
        if (f === "PDF") {
          print(out, name);
          result = { kind: "print", file };
        } else {
          let blob;
          if (f === "MD")
            blob = new Blob([markdown(out)], {
              type: "text/markdown;charset=utf-8"
            });
          else if (f === "HTML")
            blob = new Blob([htmlFile(out)], { type: "text/html;charset=utf-8" });
          else
            blob = await pngFile(
              out,
              taskCheck,
              ownTask.signal,
              (current, total) => {
                if (exportTask !== ownTask || closed) return;
                result = { kind: "rendering", current, total };
                render();
                announce2(`正在生成 PNG 长图，第 ${current} 段，共 ${total} 段。`);
              }
            );
          if (exportTask !== task || closed) return;
          taskCheck();
          download(blob, file.name);
          result = { kind: "success", file };
        }
        announce2(
          f === "PDF" ? "已打开打印预览，请在浏览器中另存为 PDF。" : "已交给浏览器下载，请在下载列表中查看。"
        );
      } catch (error) {
        if (!closed && (!task || exportTask === task))
          result = { kind: "failed", message: errorText(error) };
      } finally {
        if (!closed && (!task || exportTask === task)) {
          exportTask = null;
          render(true);
          v.run.focus({ preventScroll: true });
        }
      }
    }
    render(true);
    v.modes.get(mode)?.focus();
    void loadEarlier();
  }
  function errorText(error) {
    return error instanceof Error ? error.message : String(error);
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
