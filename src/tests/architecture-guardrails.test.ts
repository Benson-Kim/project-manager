import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveImport, sourceFiles, specifiers } from "./import-graph";

const norm = (p: string) => p.replace(/\\/g, "/");
const NON_TEST = sourceFiles
  .map(norm)
  .filter((f) => !f.includes("/tests/") && !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));

function read(file: string): string {
  return readFileSync(file, "utf8");
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const REGEX_PREV_CHAR = new Set([..."=(,[{:;!&|?~*^%+-"]);
const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "yield",
  "await",
  "typeof",
  "void",
  "delete",
  "in",
  "instanceof",
  "of",
  "else",
]);

/**
 * Character-level scanner finding line numbers of `inFlight(.current)? = false`
 * outside any `finally { ... }` block, ignoring comments, strings, templates,
 * and regex literals while handling single-line `finally { inFlight = false; }`.
 */
export function findIllegalInFlightResets(source: string): number[] {
  const offenders: number[] = [];
  const stack: Array<"finally" | "templateExpr" | "other"> = [];
  let inFinallyDepth = 0;
  let pendingFinally = false;
  let lastWord = "";
  let lastNonWs = "";
  let line = 1;
  let state:
    "code" | "lineComment" | "blockComment" | "singleQuote" | "doubleQuote" | "template" | "regex" =
    "code";
  let regexInClass = false;

  const isIdentStart = (ch: string) => /[A-Za-z_$]/.test(ch);
  const isIdentPart = (ch: string) => /[A-Za-z0-9_$]/.test(ch);

  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1] ?? "";

    if (state === "lineComment") {
      if (ch === "\n") {
        line += 1;
        state = "code";
      }
      i += 1;
      continue;
    }

    if (state === "blockComment") {
      if (ch === "*" && next === "/") {
        i += 2;
        state = "code";
        continue;
      }
      if (ch === "\n") line += 1;
      i += 1;
      continue;
    }

    if (state === "singleQuote" || state === "doubleQuote") {
      if (ch === "\\") {
        if (next === "\n") line += 1;
        i += 2;
        continue;
      }
      if ((state === "singleQuote" && ch === "'") || (state === "doubleQuote" && ch === '"')) {
        state = "code";
        lastNonWs = ch;
        lastWord = "";
      } else if (ch === "\n") {
        line += 1;
        state = "code";
      }
      i += 1;
      continue;
    }

    if (state === "template") {
      if (ch === "\\") {
        if (next === "\n") line += 1;
        i += 2;
        continue;
      }
      if (ch === "$" && next === "{") {
        stack.push("templateExpr");
        state = "code";
        pendingFinally = false;
        lastNonWs = "{";
        lastWord = "";
        i += 2;
        continue;
      }
      if (ch === "`") {
        state = "code";
        lastNonWs = "`";
        lastWord = "";
      } else if (ch === "\n") {
        line += 1;
      }
      i += 1;
      continue;
    }

    if (state === "regex") {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "\n") {
        line += 1;
        state = "code";
        regexInClass = false;
        i += 1;
        continue;
      }
      if (ch === "[") regexInClass = true;
      else if (ch === "]" && regexInClass) regexInClass = false;
      else if (ch === "/" && !regexInClass) {
        state = "code";
        lastNonWs = "/";
        lastWord = "";
      }
      i += 1;
      continue;
    }

    // state === "code"
    if (ch === "/" && next === "/") {
      state = "lineComment";
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      state = "blockComment";
      i += 2;
      continue;
    }
    if (ch === "'") {
      pendingFinally = false;
      state = "singleQuote";
      i += 1;
      continue;
    }
    if (ch === '"') {
      pendingFinally = false;
      state = "doubleQuote";
      i += 1;
      continue;
    }
    if (ch === "`") {
      pendingFinally = false;
      state = "template";
      i += 1;
      continue;
    }
    if (
      ch === "/" &&
      next !== ">" &&
      lastNonWs !== "<" &&
      (lastNonWs === "" || REGEX_PREV_CHAR.has(lastNonWs) || REGEX_PREV_KEYWORDS.has(lastWord))
    ) {
      pendingFinally = false;
      state = "regex";
      regexInClass = false;
      i += 1;
      continue;
    }

    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < source.length && isIdentPart(source[end]!)) end += 1;
      const ident = source.slice(i, end);
      if (ident === "inFlight") {
        const rest = source.slice(end);
        if (/^(?:\.current)?\s*=\s*false(?![A-Za-z0-9_$])/.test(rest) && inFinallyDepth === 0) {
          offenders.push(line);
        }
      }
      pendingFinally = ident === "finally";
      lastWord = ident;
      lastNonWs = ident;
      i = end;
      continue;
    }

    if (ch === "{") {
      if (pendingFinally) {
        stack.push("finally");
        inFinallyDepth += 1;
      } else {
        stack.push("other");
      }
      pendingFinally = false;
      lastNonWs = "{";
      lastWord = "";
      i += 1;
      continue;
    }

    if (ch === "}") {
      pendingFinally = false;
      const top = stack.pop();
      if (top === "finally") {
        inFinallyDepth = Math.max(0, inFinallyDepth - 1);
      } else if (top === "templateExpr") {
        state = "template";
      }
      lastNonWs = "}";
      lastWord = "";
      i += 1;
      continue;
    }

    pendingFinally = false;
    lastNonWs = ch;
    lastWord = "";
    i += 1;
  }

  return offenders;
}

/** Tarjan strongly connected components over a directed module graph. */
function findModuleCycles(edges: Map<string, Set<string>>): string[][] {
  const nodes = new Set<string>(edges.keys());
  for (const targets of edges.values()) {
    for (const t of targets) nodes.add(t);
  }
  const sortedNodes = [...nodes].sort();

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  function strongConnect(v: string) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    const neighbors = [...(edges.get(v) ?? [])].sort();
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) cycles.push(scc.sort());
    }
  }

  for (const node of sortedNodes) {
    if (!indices.has(node)) strongConnect(node);
  }
  return cycles;
}

describe("architecture guardrails", () => {
  it("resolves static import graph edges on the current OS (AUD-ARCH-C1)", () => {
    expect(sourceFiles.length).toBeGreaterThan(0);
    expect(sourceFiles.every((f) => !f.includes("\\"))).toBe(true);
    expect(sourceFiles.some((f) => specifiers(f).length > 0)).toBe(true);
  });

  it("keeps <main> landmarks strictly limited to shell and standalone/print roots (ARCH-14)", () => {
    const allowedMain = [
      "src/app/(app)/layout.tsx",
      "src/app/(print)/error.tsx",
      "src/app/(print)/projects/[id]/governance/reports/[reportId]/print/page.tsx",
      "src/app/global-error.tsx",
      "src/app/login/error.tsx",
      "src/app/login/page.tsx",
      "src/app/not-found.tsx",
      "src/components/shell/app-shell.tsx",
      "src/components/ui/print-page-bar.tsx",
      "src/modules/meetings/components/minutes-print-view.tsx",
      "src/modules/notes/components/notebook-print.tsx",
    ].sort();
    const tsxFiles = NON_TEST.filter((f) => f.endsWith(".tsx"));
    const withMain = tsxFiles
      .filter((f) => /<main[\s>]|role=["']main["']/.test(stripComments(read(f))))
      .sort();
    expect(withMain).toEqual(allowedMain);
  });

  it("never releases an inFlight save lock outside a finally block (ARCH-13)", () => {
    expect(findIllegalInFlightResets("try { work(); } finally { inFlight = false; }")).toEqual([]);
    expect(
      findIllegalInFlightResets(
        'const re = /\\{/; const s = "}"; finally { if (ok) { inFlight.current = false; } }',
      ),
    ).toEqual([]);
    expect(findIllegalInFlightResets("try { a(); } finally { noop(); } inFlight = false;")).toEqual(
      [1],
    );
    expect(findIllegalInFlightResets("const fn = () => { inFlight.current = false; };")).toEqual([
      1,
    ]);

    const offenders: string[] = [];
    for (const file of NON_TEST) {
      const content = read(file);
      const fileLines = content.split("\n");
      for (const line of findIllegalInFlightResets(content)) {
        // Explicit epoch-advance reset in use-serialized-save.ts invalidates prior in-flight epochs cleanly.
        if (file === "src/lib/hooks/use-serialized-save.ts") {
          const context = fileLines.slice(Math.max(0, line - 12), line).join("\n");
          if (
            /const reset = useCallback\b/.test(context) &&
            /epochRef\.current \+= 1/.test(context)
          ) {
            continue;
          }
        }
        offenders.push(`${file}:${line}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("restricts raw @/lib/auth/config imports to auth internals and route/actions (ARCH-19)", () => {
    const allowed = new Set([
      "src/app/api/auth/[...nextauth]/route.ts",
      "src/modules/auth/actions/index.ts",
    ]);
    const offenders = NON_TEST.filter((file) => {
      if (file.startsWith("src/lib/auth/") || allowed.has(file)) return false;
      return specifiers(file).some(
        (spec) => spec === "@/lib/auth/config" || spec.endsWith("/lib/auth/config"),
      );
    });
    expect(offenders).toEqual([]);
  });

  it("forbids src/ production code from importing electron/ (ARCH-20)", () => {
    const offenders = NON_TEST.filter((file) =>
      specifiers(file).some((spec) => /(^|\/)electron(\/|$)/.test(spec)),
    );
    expect(offenders).toEqual([]);
  });

  it("forbids src/lib/ (outside explicit auth bridge files) from importing @/modules/ (ARCH-21)", () => {
    const allowedAuthBridge = new Set(["src/lib/auth/config.ts", "src/lib/auth/session-stamp.ts"]);
    const offenders = NON_TEST.filter((file) => {
      if (!file.startsWith("src/lib/") || allowedAuthBridge.has(file)) return false;
      return specifiers(file).some((spec) => spec.startsWith("@/modules/"));
    });
    expect(offenders).toEqual([]);
  });

  it("routes client polling through useVisibleInterval instead of raw setInterval (ARCH-09)", () => {
    const allowed = new Set([
      "src/modules/auth/components/idle-sign-out.tsx",
      "src/modules/edit-sessions/components/edit-session-controller.ts",
    ]);
    const offenders = NON_TEST.filter((file) => {
      if (allowed.has(file)) return false;
      return /\bsetInterval\s*\(/.test(stripComments(read(file)));
    });
    expect(offenders).toEqual([]);
  });

  it("prevents new z.unknown() regressions in production schemas (ARCH-19)", () => {
    const allowed = [
      "src/lib/transfer/envelope.ts",
      "src/modules/financials/schemas/project-math-state.ts",
      "src/modules/key-deliverables/schemas/key-deliverable.ts",
      "src/modules/notes/schemas/page-layout.ts",
    ].sort();
    const found = NON_TEST.filter((file) =>
      /\bz\.unknown\s*\(/.test(stripComments(read(file))),
    ).sort();
    expect(found).toEqual(allowed);
  });

  it("keeps all src/modules/* free of cross-module dependency cycles (ARCH-21)", () => {
    const moduleEdges = new Map<string, Set<string>>();
    const moduleOf = (file: string) => /^src\/modules\/([^/]+)\//.exec(norm(file))?.[1] ?? null;
    for (const file of NON_TEST) {
      const from = moduleOf(file);
      if (!from) continue;
      for (const spec of specifiers(file)) {
        const resolved = resolveImport(file, spec);
        if (!resolved) continue;
        const to = moduleOf(resolved);
        if (to && to !== from) {
          if (!moduleEdges.has(from)) moduleEdges.set(from, new Set());
          moduleEdges.get(from)!.add(to);
        }
      }
    }
    expect(findModuleCycles(moduleEdges)).toEqual([]);
  });

  it("keeps 'use client' modules off the monolithic @/lib/messages barrel (AUD-ARCH-H7)", () => {
    const offenders = NON_TEST.filter((file) => {
      const content = read(file);
      return /^\s*["']use client["']/.test(content) && specifiers(file).includes("@/lib/messages");
    });
    expect(offenders).toEqual([]);
  });
});
