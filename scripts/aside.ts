/**
 * Testing one mini-project while other code doesn't compile yet.
 *
 * Rust builds the whole crate before it runs any test, so one unfinished
 * function stops every test. To run the one asked for, dojo copies the
 * workspace into `.git/dojo/aside/<exercise>/`, which builds in its own target
 * folder (never the person's: their build would reuse what was built here), and in the copy replaces the
 * body of each function that doesn't compile with `todo!()`: the test runs,
 * and fails only if it calls what was set aside. The person's files are never
 * changed. Only reserved files and the exercise's test file are touched in the
 * copy, never the test that was asked for.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize, relative } from "node:path";

/** What a set-aside body becomes. */
export const ASIDE = `todo!("dojo set this aside: it doesn't compile yet")`;

export type Span = { file: string; line: number };
export type FnBody = { name: string; line: number; open: number; close: number };
export type SetAside = { name: string; file: string; line: number };

/** Where each compiler error points (`--> path:line:col`), warnings left out. */
export function errorSpans(output: string): Span[] {
  const spans: Span[] = [];
  let inError = false;
  for (const l of output.split("\n")) {
    if (/^error(\[E\d+\])?:/.test(l)) inError = !/^error: (could not compile|aborting due to)/.test(l);
    else if (/^(warning|note|help)(\[\w+\])?:/.test(l)) inError = false;
    const m = inError && l.match(/^\s*--> (.+?):(\d+):\d+\s*$/);
    if (m) {
      spans.push({ file: m[1], line: Number(m[2]) });
      inError = false;
    }
  }
  return spans;
}

/**
 * Every `fn` with a body in Rust source: its name, the line of `fn`, and the
 * offsets of the body's `{` and `}`. Comments, strings and char literals are
 * skipped, so a brace in them doesn't count.
 */
export function fnBodies(src: string): FnBody[] {
  type Tok = { c: string; at: number } | { fn: string; at: number };
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < src.length && depth) {
        if (src[i] === "/" && src[i + 1] === "*") (depth++, (i += 2));
        else if (src[i] === "*" && src[i + 1] === "/") (depth--, (i += 2));
        else i++;
      }
    } else if ((c === "r" || (c === "b" && next === "r")) && /^b?r#*"/.test(src.slice(i, i + 12)) && !/\w/.test(src[i - 1] ?? "")) {
      const m = src.slice(i).match(/^b?r(#*)"/)!;
      const end = src.indexOf(`"${m[1]}`, i + m[0].length);
      i = end < 0 ? src.length : end + 1 + m[1].length;
    } else if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "'") {
      // A char literal ('x', '\n', '\u{1F600}'), or a lifetime / label ('a), which has no closing quote.
      const lit = src.slice(i).match(/^'(\\u\{[0-9a-fA-F]+\}|\\.|[^\\'])'/);
      i += lit ? lit[0].length : 1;
    } else if ("()[]{};".includes(c)) {
      toks.push({ c, at: i });
      i++;
    } else if (/[A-Za-z_]/.test(c)) {
      const w = src.slice(i).match(/^\w+/)![0];
      if (w === "fn" && !/\w/.test(src[i - 1] ?? "")) {
        const name = src.slice(i + 2).match(/^\s+(\w+)/);
        if (name) toks.push({ fn: name[1], at: i });
      }
      i += w.length;
    } else i++;
  }

  const close = new Map<number, number>();
  const stack: number[] = [];
  for (const t of toks) {
    if (!("c" in t)) continue;
    if (t.c === "{") stack.push(t.at);
    else if (t.c === "}" && stack.length) close.set(stack.pop()!, t.at);
  }

  const lineOf = (at: number) => src.slice(0, at).split("\n").length;
  const out: FnBody[] = [];
  toks.forEach((t, k) => {
    if (!("fn" in t)) return;
    // The body is the first `{` outside the signature's brackets; a `;` first means there is none.
    let depth = 0;
    for (const u of toks.slice(k + 1)) {
      if (!("c" in u)) continue;
      if (u.c === "(" || u.c === "[") depth++;
      else if (u.c === ")" || u.c === "]") depth--;
      else if (depth === 0 && u.c === ";") return;
      else if (depth === 0 && u.c === "{") {
        const end = close.get(u.at);
        if (end !== undefined) out.push({ name: t.fn, line: lineOf(t.at), open: u.at, close: end });
        return;
      }
    }
  });
  return out;
}

/**
 * Replaces the body of the innermost `fn` around each line with `ASIDE`,
 * keeping the line count, so the lines the compiler and the panics name stay
 * the person's. Bodies already set aside, and functions named in `keep`, are
 * left alone. Returns the new source and what was set aside (none: no progress).
 */
export function setAsideIn(src: string, lines: number[], keep: string[] = []): { src: string; names: { name: string; line: number }[] } {
  const fns = fnBodies(src);
  const lineOf = (at: number) => src.slice(0, at).split("\n").length;
  const chosen = new Map<number, FnBody>();
  for (const line of lines) {
    const around = fns
      .filter((f) => f.line <= line && lineOf(f.close) >= line)
      .sort((a, b) => b.open - a.open)[0];
    if (!around || keep.includes(around.name)) continue;
    if (src.slice(around.open + 1, around.close).trim() === ASIDE) continue;
    chosen.set(around.open, around);
  }
  // Nested choices: the outer one wins, it covers the inner.
  const picked = [...chosen.values()].filter((f) => ![...chosen.values()].some((g) => g !== f && g.open < f.open && g.close > f.close));
  let out = src;
  for (const f of picked.sort((a, b) => b.open - a.open)) {
    const body = out.slice(f.open + 1, f.close);
    const newlines = (body.match(/\n/g) ?? []).length;
    const indent = (out.slice(out.lastIndexOf("\n", f.open) + 1).match(/^\s*/) ?? [""])[0];
    const inner = newlines ? `\n${indent}    ${ASIDE}${newlines > 1 ? `${"\n".repeat(newlines - 1)}${indent}` : " "}` : ` ${ASIDE} `;
    out = out.slice(0, f.open + 1) + inner + out.slice(f.close);
  }
  return { src: out, names: picked.map((f) => ({ name: f.name, line: f.line })).sort((a, b) => a.line - b.line) };
}

/** A span's file as a repo path: the compiler names it from the directory cargo ran in. */
export function repoFile(span: Span, cwdRel: string, runDir: string): string {
  const p = isAbsolute(span.file) ? relative(runDir, span.file) : span.file;
  return normalize(join(cwdRel, p)).split("\\").join("/");
}

/**
 * Mirrors the files git sees under `dir` (tracked, and new but not ignored)
 * into `to`, copying only what changed and keeping each file's time, so
 * cargo rebuilds no more than it must. Files gone from the repo go from the copy.
 * `own` are the files the caller writes itself, by content (`writeIfChanged`):
 * a file restored with its old time could leave cargo on a stale build.
 */
export function mirror(rootDir: string, dir: string, to: string, own: Set<string> = new Set()): void {
  const r = spawnSync("git", ["ls-files", "-z", "-c", "-o", "--exclude-standard", "--", dir], { cwd: rootDir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr}`);
  const files = new Set(r.stdout.split("\0").filter(Boolean));
  for (const rel of files) {
    if (own.has(rel)) continue;
    const src = join(rootDir, rel);
    if (!existsSync(src)) continue;
    const s = statSync(src);
    if (!s.isFile()) continue;
    const dst = join(to, rel);
    if (existsSync(dst)) {
      const d = statSync(dst);
      if (d.size === s.size && d.mtimeMs === s.mtimeMs) continue;
    }
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    utimesSync(dst, s.atime, s.mtime);
  }
  const walk = (abs: string, rel: string) => {
    if (!existsSync(abs)) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r2 = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name !== "target") walk(join(abs, e.name), r2);
      } else if (!files.has(r2) && !own.has(r2)) rmSync(join(abs, e.name), { force: true });
    }
  };
  walk(join(to, dir === "." ? "" : dir), dir === "." ? "" : dir);
}

/** Writes a file in the copy only when it differs, so an unchanged file keeps its time. */
export function writeIfChanged(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
