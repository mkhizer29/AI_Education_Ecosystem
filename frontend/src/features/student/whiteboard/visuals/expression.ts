/**
 * Safe parser/evaluator for single-variable maths expressions such as `x^2 - 4`, `a x^2 + b`,
 * `2sin(3x)` or `sqrt(x+1)/x`. It builds a small syntax tree and evaluates it directly —
 * no `eval`, no `Function`, no access to JavaScript — so input typed by a student or sent by
 * the AI can only ever compute a number.
 *
 * Supported: numbers, `x`, single-letter parameters (a, b, c, k, m, ...), + - * / ^, brackets,
 * |abs| bars, implicit multiplication (`2x`, `3(x+1)`, `ax`), functions sin cos tan asin acos
 * atan sqrt abs ln log exp, constants pi and e. A leading `y =` or `f(x) =` is ignored.
 */

type Node =
  | { t: "num"; v: number }
  | { t: "var"; name: string }
  | { t: "neg"; a: Node }
  | { t: "bin"; op: "+" | "-" | "*" | "/" | "^"; a: Node; b: Node }
  | { t: "fn"; name: FnName; a: Node };

const FUNCTIONS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
} as const;
type FnName = keyof typeof FUNCTIONS;
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isKnownName = (w: string) => hasOwn(FUNCTIONS, w) || hasOwn(CONSTANTS, w);

export const MAX_EXPRESSION_LENGTH = 200;
const MAX_DEPTH = 40;

export class ExpressionError extends Error {}

export type CompiledExpression = {
  /** The cleaned expression text. */
  source: string;
  /** Parameter names used besides x, sorted (e.g. ["a", "b"]). */
  parameters: string[];
  evaluate: (x: number, params?: Readonly<Record<string, number>>) => number;
};

type Token =
  | { k: "num"; v: number }
  | { k: "id"; v: string }
  | { k: "op"; v: "+" | "-" | "*" | "/" | "^" | "(" | ")" | "|" };

function normalise(input: string): string {
  return input
    .replace(/[−–]/g, "-")
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/")
    .replace(/\*\*/g, "^")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/π/g, "pi")
    .trim()
    .replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, "");
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)/.exec(src.slice(i));
      if (!m) throw new ExpressionError(`Unexpected "${ch}"`);
      tokens.push({ k: "num", v: Number(m[0]) });
      i += m[0].length;
    } else if (/[a-zA-Z]/.test(ch)) {
      const word = /^[a-zA-Z]+/.exec(src.slice(i))![0].toLowerCase();
      i += word.length;
      // Own-property checks only: `in` would also match Object.prototype names like "constructor".
      if (isKnownName(word)) tokens.push({ k: "id", v: word });
      else if (word.length === 1) tokens.push({ k: "id", v: word });
      else if (word.length === 2) {
        // "ax" means a times x (two single-letter names written together)
        for (const letter of word) tokens.push({ k: "id", v: letter });
      } else throw new ExpressionError(`Unknown name "${word}"`);
    } else if ("+-*/^()|".includes(ch)) {
      tokens.push({ k: "op", v: ch as "+" });
      i++;
    } else {
      throw new ExpressionError(`Unexpected "${ch}"`);
    }
  }
  return tokens;
}

class Parser {
  private pos = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    if (this.tokens.length === 0) throw new ExpressionError("Type an expression, e.g. x^2 - 4");
    const node = this.expr();
    if (this.pos < this.tokens.length) throw new ExpressionError("Unexpected text at the end");
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }
  private isOp(v: string): boolean {
    const t = this.peek();
    return t?.k === "op" && t.v === v;
  }
  private enter() {
    if (++this.depth > MAX_DEPTH) throw new ExpressionError("Expression is too deeply nested");
  }

  private expr(): Node {
    this.enter();
    let node = this.term();
    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.tokens[this.pos++] as { v: "+" | "-" }).v;
      node = { t: "bin", op, a: node, b: this.term() };
    }
    this.depth--;
    return node;
  }

  private startsFactor(): boolean {
    const t = this.peek();
    return !!t && (t.k === "num" || t.k === "id" || (t.k === "op" && (t.v === "(" || t.v === "|")));
  }

  private term(): Node {
    let node = this.unary();
    for (;;) {
      if (this.isOp("*") || this.isOp("/")) {
        const op = (this.tokens[this.pos++] as { v: "*" | "/" }).v;
        node = { t: "bin", op, a: node, b: this.unary() };
      } else if (this.startsFactor() && !this.isOp("|")) {
        node = { t: "bin", op: "*", a: node, b: this.power() }; // implicit multiplication
      } else {
        return node;
      }
    }
  }

  private unary(): Node {
    if (this.isOp("-")) {
      this.pos++;
      return { t: "neg", a: this.unary() };
    }
    if (this.isOp("+")) {
      this.pos++;
      return this.unary();
    }
    return this.power();
  }

  private power(): Node {
    const base = this.primary();
    if (this.isOp("^")) {
      this.pos++;
      return { t: "bin", op: "^", a: base, b: this.unary() }; // right-associative
    }
    return base;
  }

  private primary(): Node {
    this.enter();
    const t = this.tokens[this.pos++];
    let node: Node;
    if (!t) throw new ExpressionError("The expression ends too early");
    if (t.k === "num") node = { t: "num", v: t.v };
    else if (t.k === "id") {
      if (hasOwn(FUNCTIONS, t.v)) {
        if (!this.isOp("(")) throw new ExpressionError(`Write ${t.v}( ... ) with brackets`);
        this.pos++;
        const arg = this.expr();
        if (!this.isOp(")")) throw new ExpressionError("Missing )");
        this.pos++;
        node = { t: "fn", name: t.v as FnName, a: arg };
      } else if (hasOwn(CONSTANTS, t.v)) node = { t: "num", v: CONSTANTS[t.v] };
      else if (t.v === "y") throw new ExpressionError("Write the right-hand side only, e.g. x^2 - 4");
      else node = { t: "var", name: t.v };
    } else if (t.v === "(") {
      node = this.expr();
      if (!this.isOp(")")) throw new ExpressionError("Missing )");
      this.pos++;
    } else if (t.v === "|") {
      node = { t: "fn", name: "abs", a: this.expr() };
      if (!this.isOp("|")) throw new ExpressionError("Missing closing |");
      this.pos++;
    } else {
      throw new ExpressionError(`Unexpected "${t.v}"`);
    }
    this.depth--;
    return node;
  }
}

function collect(node: Node, out: Set<string>) {
  switch (node.t) {
    case "var":
      if (node.name !== "x") out.add(node.name);
      break;
    case "neg":
    case "fn":
      collect(node.a, out);
      break;
    case "bin":
      collect(node.a, out);
      collect(node.b, out);
      break;
  }
}

function evaluateNode(node: Node, x: number, params: Readonly<Record<string, number>>): number {
  switch (node.t) {
    case "num":
      return node.v;
    case "var":
      return node.name === "x" ? x : (params[node.name] ?? NaN);
    case "neg":
      return -evaluateNode(node.a, x, params);
    case "fn":
      return FUNCTIONS[node.name](evaluateNode(node.a, x, params));
    case "bin": {
      const a = evaluateNode(node.a, x, params);
      const b = evaluateNode(node.b, x, params);
      switch (node.op) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        case "/":
          return a / b;
        case "^":
          return Math.pow(a, b);
      }
    }
  }
}

/** Parse an expression; throws `ExpressionError` with a student-friendly message. */
export function compileExpression(input: string): CompiledExpression {
  if (input.length > MAX_EXPRESSION_LENGTH) throw new ExpressionError("Expression is too long");
  const source = normalise(input);
  const tree = new Parser(tokenize(source)).parse();
  const params = new Set<string>();
  collect(tree, params);
  return {
    source,
    parameters: [...params].sort(),
    evaluate: (x, p = {}) => evaluateNode(tree, x, p),
  };
}

/** Like `compileExpression` but returns the error message instead of throwing. */
export function tryCompile(input: string): { ok: true; expr: CompiledExpression } | { ok: false; error: string } {
  try {
    return { ok: true, expr: compileExpression(input) };
  } catch (err) {
    return { ok: false, error: err instanceof ExpressionError ? err.message : "Couldn't read that expression" };
  }
}
