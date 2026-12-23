/**
 * Bounded, declarative expansion for exported Svelte-style SVG templates.
 * No JavaScript evaluation, Function constructor, or access to globals is used.
 */
export class TemplateSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateSyntaxError";
  }
}

const MAX_DEPTH = 32;
const MAX_ITERATIONS = 1024;
const MAX_OUTPUT = 1024 * 1024;
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
type Scope = ReadonlyMap<string, unknown>;
function fail(message: string): never {
  throw new TemplateSyntaxError(message);
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
const own = (value: unknown, key: string): boolean => {
  if (forbidden.has(key) || value == null) return false;
  return typeof value === "string" ||
    typeof value === "number" ||
    Array.isArray(value) ||
    isObject(value)
    ? Object.prototype.hasOwnProperty.call(value, key)
    : false;
};
function property(value: unknown, key: string): unknown {
  if (!own(value, key)) fail("不支持的属性访问");
  const result = (value as Record<string, unknown>)[key];
  if (typeof result === "function") fail("不支持函数调用");
  return result;
}
function textValue(value: unknown): string {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return String(value);
  if (value === null || value === undefined) return "";
  return fail("不支持的模板值");
}
function attrValue(value: unknown): string {
  if (value === null || value === undefined) return fail("不支持的属性值");
  return textValue(value);
}
const escapeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Parse a literal expression. It never resolves identifiers outside scope. */
class LiteralParser {
  i = 0;
  private depth: number;
  constructor(
    private readonly source: string,
    private readonly scope: Scope,
    depth = 0,
  ) {
    if (depth > MAX_DEPTH || source.length > 16384) fail("表达式过于复杂");
    this.depth = depth;
  }
  private nested<T>(work: () => T): T {
    if (this.depth >= MAX_DEPTH) fail("表达式嵌套过深");
    this.depth++;
    try {
      return work();
    } finally {
      this.depth--;
    }
  }
  parse(): unknown {
    const value = this.additive();
    this.space();
    if (this.i !== this.source.length) fail("不支持的表达式");
    return value;
  }
  private space() {
    while (/\s/.test(this.source[this.i] ?? "")) this.i++;
  }
  private take(s: string) {
    this.space();
    if (this.source.startsWith(s, this.i)) {
      this.i += s.length;
      return true;
    }
    return false;
  }
  private expect(s: string) {
    if (!this.take(s)) fail("表达式不完整");
  }
  private additive(): unknown {
    let left = this.multiplicative();
    while (true) {
      const op = this.take("+") ? "+" : this.take("-") ? "-" : "";
      if (!op) return left;
      const right = this.multiplicative();
      if (op === "+" && (typeof left === "string" || typeof right === "string"))
        left = textValue(left) + textValue(right);
      else {
        if (
          typeof left !== "number" ||
          typeof right !== "number" ||
          !Number.isFinite(left) ||
          !Number.isFinite(right)
        )
          fail("运算类型不支持");
        left = op === "+" ? left + right : left - right;
        if (!Number.isFinite(left)) fail("运算结果无效");
      }
    }
  }
  private multiplicative(): unknown {
    let left = this.unary();
    while (true) {
      const op = this.take("*")
        ? "*"
        : this.take("/")
          ? "/"
          : this.take("%")
            ? "%"
            : "";
      if (!op) return left;
      const right = this.unary();
      if (
        typeof left !== "number" ||
        typeof right !== "number" ||
        !Number.isFinite(left) ||
        !Number.isFinite(right)
      )
        fail("运算类型不支持");
      if ((op === "/" || op === "%") && right === 0) fail("无效的除以零");
      left =
        op === "*" ? left * right : op === "/" ? left / right : left % right;
      if (!Number.isFinite(left)) fail("运算结果无效");
    }
  }
  private unary(): unknown {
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
  private member(): unknown {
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
  private primary(): unknown {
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
      const out: unknown[] = [];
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
      const out: Record<string, unknown> = Object.create(null);
      while (!this.take("}")) {
        this.space();
        let key: string;
        const first = this.source[this.i];
        if (first === '"' || first === "'" || first === "`")
          key = this.string();
        else {
          const m = /^[A-Za-z_$][\w$]*|^\d+/.exec(this.source.slice(this.i));
          if (!m) fail("属性键无效");
          this.i += m[0].length;
          key = m[0];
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
    if (c !== undefined && /[0-9.]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(
        this.source.slice(this.i),
      );
      if (!m) fail("数字无效");
      this.i += m[0].length;
      const n = Number(m[0]);
      if (!Number.isFinite(n)) fail("数字无效");
      return n;
    }
    const m = /^[A-Za-z_$][\w$]*/.exec(this.source.slice(this.i));
    if (!m) return fail("不支持的表达式");
    this.i += m[0].length;
    if (m[0] === "true") return true;
    if (m[0] === "false") return false;
    if (m[0] === "null") return null;
    if (m[0] === "undefined") return undefined;
    if (!this.scope.has(m[0])) fail("未知模板变量");
    return this.scope.get(m[0]);
  }
  private string(): string {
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
          let depth = 1,
            start = this.i;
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
              this.depth + 1,
            ).parse(),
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
  private skipString(quote: string) {
    while (this.i < this.source.length) {
      const c = this.source[this.i++];
      if (c === "\\") this.i++;
      else if (c === quote) return;
    }
    fail("字符串未结束");
  }
  private escape(): string {
    const c = this.source[this.i++] ?? "";
    const map: Record<string, string> = {
      n: "\n",
      r: "\r",
      t: "\t",
      b: "\b",
      f: "\f",
      v: "\v",
      "0": "\0",
    };
    if (c in map) return map[c];
    if (c === "u" || c === "x") {
      const length = c === "u" ? 4 : 2,
        hex = this.source.slice(this.i, this.i + length);
      if (!new RegExp(`^[0-9a-fA-F]{${length}}$`).test(hex)) fail("无效转义");
      this.i += length;
      return String.fromCodePoint(parseInt(hex, 16));
    }
    return c;
  }
}

/** Locate the matching close brace, respecting quoted literals and nested objects. */
function braceEnd(s: string, start: number): number {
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
function tagEnd(s: string, start: number): number {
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
function scopeFor(vars: Scope, names: string[], values: unknown[]): Scope {
  const next = new Map(vars);
  names.forEach((name, i) => {
    if (forbidden.has(name)) fail("不支持的变量名");
    next.set(name, values[i]);
  });
  return next;
}
function evalExpr(expr: string, scope: Scope) {
  return new LiteralParser(expr, scope).parse();
}

function legacyExpression(value: string, scope: Scope): string | null {
  const trimmed = value.trim();
  if (!scope.size || !/^[A-Za-z_$][\w$]*(?:\s*[+\-*/]|[.[])/.test(trimmed))
    return null;
  try {
    return attrValue(evalExpr(trimmed, scope));
  } catch {
    return null;
  }
}

function interpolateString(value: string, scope: Scope, quote: string): string {
  // Inside quoted SVG attributes, support both `{expr}` and legacy `${expr}`.
  let out = "";
  for (let i = 0; i < value.length; ) {
    if (value[i] === "$" && value[i + 1] === "{") {
      i++;
      continue;
    }
    if (value[i] === "{") {
      const end = braceEnd(value, i);
      const text = attrValue(evalExpr(value.slice(i + 1, end), scope));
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

function expandTag(raw: string, scope: Scope): string {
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
      if (value.includes("{")) value = interpolateString(value, scope, c);
      else {
        const legacy = legacyExpression(value, scope);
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
      const value = attrValue(evalExpr(raw.slice(i + 1, stop), scope));
      if (value.includes('"') && value.includes("'")) fail("属性值引号冲突");
      const delim = value.includes('"') ? "'" : '"';
      const before = /^(.*?)(\s+)([A-Za-z_:][\w:.-]*)(\s*)=\s*$/.exec(out);
      if (!before) fail("不支持的属性表达式");
      out =
        before[1] +
        before[2] +
        before[3] +
        before[4] +
        "=" +
        delim +
        value +
        delim;
      i = stop + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out + raw.slice(end);
}

interface Bounds {
  bodyStart: number;
  bodyEnd: number;
  closeEnd: number;
}
function eachBounds(s: string, start: number): Bounds {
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
      if (
        /^<\s*(?:style|script)\b/i.test(s.slice(i)) &&
        !/\/\s*>$/.test(s.slice(i, end + 1))
      ) {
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
          closeEnd: i + closing[0].length,
        };
      i += closing[0].length;
      continue;
    }
    i++;
  }
  return fail("each 块未闭合");
}

interface Context {
  iterations: number;
  chars: number;
}
function range(
  s: string,
  scope: Scope,
  context: Context,
  depth: number,
): string {
  if (depth > MAX_DEPTH) fail("模板嵌套过深");
  let out = "";
  const add = (v: string) => {
    context.chars += v.length;
    if (context.chars > MAX_OUTPUT) fail("模板输出过大");
    out += v;
  };
  for (let i = 0; i < s.length; ) {
    if (s.startsWith("{#each", i)) {
      const headerEnd = braceEnd(s, i);
      const header = s
        .slice(i + 6, headerEnd)
        .match(
          /^([\s\S]*?)\s+as\s+([A-Za-z_$][\w$]*)(?:\s*,\s*([A-Za-z_$][\w$]*))?\s*$/,
        );
      if (!header) fail("不支持的解构或 each 语法");
      const list = evalExpr(header[1], scope);
      if (!Array.isArray(list)) fail("each 需要数组");
      if (
        list.length > MAX_ITERATIONS ||
        context.iterations + list.length > MAX_ITERATIONS
      )
        fail("循环次数过多");
      const bounds = eachBounds(s, headerEnd + 1);
      const body = s.slice(bounds.bodyStart, bounds.bodyEnd);
      const names = header[3] ? [header[2], header[3]] : [header[2]];
      for (let j = 0; j < list.length; j++) {
        context.iterations++;
        add(
          range(body, scopeFor(scope, names, [list[j], j]), context, depth + 1),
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
          s.slice(end + 1),
        );
        if (!closing) fail("原始文本块未结束");
        const stop = end + 1 + closing.index + closing[0].length;
        add(s.slice(i, stop));
        i = stop;
        continue;
      }
      add(expandTag(tag, scope));
      i = end + 1;
      continue;
    }
    if (s[i] === "{") {
      const end = braceEnd(s, i);
      add(escapeText(textValue(evalExpr(s.slice(i + 1, end), scope))));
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

/** Only expands templates containing an each block; static markup is untouched. */
export function expandStaticTemplates(raw: string): string {
  if (!raw.includes("{#each")) return raw;
  return range(raw, new Map(), { iterations: 0, chars: 0 }, 0);
}
