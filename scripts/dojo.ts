#!/usr/bin/env bun
/**
 * Dojo: code that a person writes themselves to learn it, with agents as guides.
 * The why and the workflow are in this repo's README.md (kontent-org/dojo).
 *
 * An exercise reserves files for one person. While it is active, agents guide,
 * debug and write tests, and a hook stops them from writing the reserved code.
 *
 *   dojo                                 in a terminal, the TUI (dojo ui); piped, the list
 *   dojo ui                              exercises, mini-projects, the lesson and the tutor on one screen
 *   dojo list                            the exercises, whose they are, how far along
 *   dojo tasks [id] [--mine] [--run]     what is left to finish, by person (--json for scripts)
 *   dojo status [id]                     run the tests: done, next, and why the next one fails
 *   dojo next [id]                       the next mini-project, from the lesson
 *   dojo play [id] [step] [--run]        a warm-up file in sandbox/, or compile and run it
 *   dojo new <id> ...                    reserve code for a person (after scaffolding it)
 *   dojo unlock <id> --reason ...        let agents write it (a person runs this, never an agent)
 *   dojo lock <id>                       reserve it again
 *   dojo done <id>                       every test passes: release the files
 *
 *   dojo hint [id] [step] [words]        a hint from any model, one rung at a time
 *   dojo debug|review|ask [id] [words]   the same tutor, for a failure, a review, a question
 *   dojo model [provider:model] [--budget 0.50]  which model to ask, and a daily budget in dollars
 *   dojo usage                           what asking models cost, today and this month
 *
 *   dojo setup [--check]                 set up your agents, for every repo: Claude Code, Codex, Gemini CLI,
 *                                        Copilot, OpenCode, Cursor. The installer runs it again on upgrade
 *   dojo version                         this copy's version, and where it runs from
 *   dojo init [--dir tools/dojo]         (optional) pin dojo inside a repo instead: submodule, hooks, script
 *   dojo sync [--check]                  in a repo set up by init: rewrite its agent copies
 *
 * This is the CLI of the dojo plugin: its skills run it, and its hooks call
 * `brief --hook` at session start and `guard` before each tool call
 * (hooks/hooks.json for Claude Code; `init` writes them for Codex, Gemini CLI
 * and Copilot). Both exit 0 on their
 * own failures, so a broken hook never blocks anyone's session; `guard` exits
 * 2 only to refuse a write to reserved code.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { sync } from "./agents";
import { ASIDE, type SetAside, errorSpans, mirror, repoFile, setAsideIn, writeIfChanged } from "./aside";
import { DEFAULT_DIR, init, submoduleUrl } from "./init";
import { claudeSetup, dojoDirFor, dojoHome, markSetup, setupFiles } from "./setup";
import {
  CLAUDE_FOR,
  type Deps,
  type ModelSpec,
  NO_USAGE,
  PLAN,
  TASK_BUDGET,
  type Usage,
  chooseModel,
  complete,
  ollamaModels,
  parseSpec,
  saveConfig,
  saveModel,
  savedConfig,
  savedModel,
  showSpec,
} from "./models";
import {
  type Saved,
  allowed,
  answerKey,
  answersDir,
  cost,
  dollars,
  estimate,
  priced,
  readLog,
  record,
  spent,
  saveAnswer,
  savedAnswer,
  spentToday,
  today as todayDate,
} from "./frugal";
import {
  type Task,
  buildPrompt,
  declaredNames,
  functionSource,
  nextRung,
  readRungs,
  redact,
  rungsFile,
  writeRungs,
} from "./tutor";

/** The plugin's folder: its skills are the tutor's rules, for agents and for `dojo ask`. */
export const PLUGIN_DIR = join(import.meta.dir, "..");

/** This copy's version, from its package.json: releases are tagged `v<version>`. */
export const VERSION: string = JSON.parse(readFileSync(join(PLUGIN_DIR, "package.json"), "utf8")).version;

export const EXERCISES_DIR = "docs/learning/exercises";
export const SANDBOX_DIR = "sandbox/playground";

export type State = "active" | "unlocked" | "done";
export type Step = { n: number; test: string };
export type Exercise = {
  id: string;
  title: string;
  owner: string;
  state: State;
  lesson?: string;
  /** Files only the owner writes while the exercise is active. */
  reserved: string[];
  tests: {
    /** `cargo` reads each test's result; `command` only knows pass or fail. */
    runner: "cargo" | "command";
    file: string;
    /** Folder to run in, from the repo root. */
    cwd?: string;
    run: string[];
  };
  steps: Step[];
  history: { date: string; by: string; event: string; reason?: string }[];
};

// ---------------------------------------------------------------- reading tests

export type TestFn = { name: string; line: number; ignoreLine: number | null };

/** The `#[test]` functions in a Rust file, in order, and the line of each one's `#[ignore]`, if any. */
export function rustTests(source: string): TestFn[] {
  const out: TestFn[] = [];
  let attrs: { text: string; line: number }[] = [];
  source.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith("#[")) {
      attrs.push({ text: line, line: i + 1 });
      return;
    }
    if (!line || line.startsWith("//")) return;
    const fn = /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/.exec(line);
    if (fn && attrs.some((a) => /^#\[(?:\w+::)*test\b/.test(a.text))) {
      const ignore = attrs.find((a) => /^#\[ignore\b/.test(a.text));
      out.push({ name: fn[1], line: i + 1, ignoreLine: ignore?.line ?? null });
    }
    attrs = [];
  });
  return out;
}

export type Result = "ok" | "failed" | "ignored";

/** Each test's result from `cargo test` output, by its name without the module path. */
export function cargoResults(output: string): Map<string, Result> {
  const out = new Map<string, Result>();
  for (const m of output.matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)/gm)) {
    const name = m[1].split("::").pop() ?? m[1];
    out.set(name, m[2] === "ok" ? "ok" : m[2] === "FAILED" ? "failed" : "ignored");
  }
  return out;
}

/** What a failing test printed: its panic message and the line it failed at. */
export function cargoFailure(output: string, name: string): string {
  const start = new RegExp(`^---- (?:\\S+::)?${name} stdout ----$`, "m").exec(output);
  if (!start) return "";
  const rest = output.slice(start.index + start[0].length);
  const end = rest.search(/^(---- \S+ stdout ----|failures:|successes:)$/m);
  return (end >= 0 ? rest.slice(0, end) : rest)
    .split("\n")
    .filter((l) => !l.startsWith("note: run with `RUST_BACKTRACE"))
    .join("\n")
    .trim();
}

/** The first compiler errors, if the code doesn't compile. */
export function compileErrors(output: string): string | null {
  if (!/error: could not compile/.test(output)) return null;
  const lines = output.split("\n");
  const first = lines.findIndex((l) => /^error(\[E\d+\])?:/.test(l));
  if (first < 0) return null;
  const out: string[] = [];
  for (const l of lines.slice(first)) {
    if (/^error: could not compile/.test(l) || out.length >= 40) break;
    out.push(l);
  }
  return out.join("\n").trim();
}

const PLACEHOLDER = /\btodo!\s*\(|\bunimplemented!\s*\(|\braise NotImplementedError\b/g;
const COMMENT = /^\s*(\/\/|#(?!\[))/;

/** Counts the placeholders left for the person: `todo!()`, `unimplemented!()`, `raise NotImplementedError`. */
export const placeholders = (source: string) =>
  source
    .split("\n")
    .filter((l) => !COMMENT.test(l))
    .join("\n")
    .match(PLACEHOLDER)?.length ?? 0;

/** The lines that still hold a placeholder, once each. */
export const placeholderLines = (source: string) =>
  source.split("\n").flatMap((l, i) => (!COMMENT.test(l) && l.match(PLACEHOLDER) ? [i + 1] : []));

// ---------------------------------------------------------------- steps

export type StepState = "done" | "failing" | "ready" | "todo" | "missing" | "unknown";
export type StepStatus = Step & { state: StepState; test_fn?: TestFn };

/**
 * Where each mini-project stands. A test still `#[ignore]`d is to do; if it
 * already passes, it is ready: delete its ignore line. Without results (the
 * code doesn't compile), an un-ignored test is unknown.
 */
export function stepStates(steps: Step[], tests: TestFn[], results: Map<string, Result> | null): StepStatus[] {
  return steps.map((step) => {
    const fn = tests.find((t) => t.name === step.test);
    if (!fn) return { ...step, state: "missing" };
    const r = results?.get(step.test);
    let state: StepState;
    if (fn.ignoreLine !== null) state = r === "ok" ? "ready" : "todo";
    else if (!results || r === undefined) state = "unknown";
    else state = r === "ok" ? "done" : "failing";
    return { ...step, state, test_fn: fn };
  });
}

/** The mini-projects as the lesson numbers them (`### 3 · \`name\``), or the tests in file order. */
export function stepsFrom(lesson: string | null, tests: TestFn[]): Step[] {
  const names = new Set(tests.map((t) => t.name));
  const fromLesson: Step[] = [];
  for (const m of (lesson ?? "").matchAll(/^#{2,4}\s+(\d+)\s*[·.:)-]\s*`(\w+)`/gm)) {
    if (names.has(m[2]) && !fromLesson.some((s) => s.test === m[2])) fromLesson.push({ n: Number(m[1]), test: m[2] });
  }
  if (fromLesson.length) {
    // Tests the lesson doesn't cover still count, after the ones it does.
    let n = Math.max(...fromLesson.map((s) => s.n));
    for (const t of tests) if (!fromLesson.some((s) => s.test === t.name)) fromLesson.push({ n: ++n, test: t.name });
    return fromLesson;
  }
  return tests.map((t, i) => ({ n: i + 1, test: t.name }));
}

/** The lesson's section for a test: from its heading to the next heading of the same level or higher. */
export function lessonSection(lesson: string, test: string): string | null {
  const lines = lesson.split("\n");
  const at = lines.findIndex((l) => /^#{2,4}\s/.test(l) && l.includes(`\`${test}\``));
  if (at < 0) return null;
  const level = /^#+/.exec(lines[at])![0].length;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    const h = /^(#+)\s/.exec(lines[i]);
    if (h && h[1].length <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(at, end).join("\n").trim();
}

/** The `**Warm-up:**` paragraph of a lesson section. */
export function warmUp(section: string): string | null {
  const m = /\*\*Warm-up:?\*\*:?\s*([\s\S]*?)(?:\n\s*\n|$)/.exec(section);
  return m ? m[1].trim() : null;
}

// ---------------------------------------------------------------- tasks

export type Todo = StepStatus & { lessonLine?: number };

/** What is left of one exercise: the mini-projects not finished, and where placeholders remain. */
export type Tasks = {
  id: string;
  title: string;
  owner: string;
  state: State;
  lesson?: string;
  testFile: string;
  /** Whether the tests ran. If not, a mini-project counts as finished once its test is un-ignored. */
  checked: boolean;
  total: number;
  left: Todo[];
  /** `file:line` of each placeholder still in the reserved files. */
  placeholders: string[];
  /** For a `command` runner, which only knows pass or fail: whether the tests passed (when they ran). */
  testsPass?: boolean;
};

/**
 * What is left of an exercise. `results` undefined means the tests didn't run;
 * null means they ran but gave no results (it doesn't compile).
 */
export function tasksOf(
  ex: Exercise,
  input: {
    tests: TestFn[];
    results?: Map<string, Result> | null;
    ok?: boolean;
    lesson: string | null;
    sources: Record<string, string | null>;
  },
): Tasks {
  const { tests, lesson, sources } = input;
  const checked = input.results !== undefined || input.ok !== undefined;
  const assumed = new Map(tests.filter((t) => t.ignoreLine === null).map((t) => [t.name, "ok" as Result]));
  const lessonLines = (lesson ?? "").split("\n");
  const left: Todo[] =
    ex.tests.runner === "cargo"
      ? stepStates(ex.steps, tests, input.results === undefined ? assumed : input.results)
          .filter((s) => s.state !== "done")
          .map((s) => {
            const at = lessonLines.findIndex((l) => /^#{2,4}\s/.test(l) && l.includes(`\`${s.test}\``));
            return at < 0 ? s : { ...s, lessonLine: at + 1 };
          })
      : [];
  return {
    id: ex.id,
    title: ex.title,
    owner: ex.owner,
    state: ex.state,
    lesson: ex.lesson,
    testFile: ex.tests.file,
    checked,
    total: ex.tests.runner === "cargo" ? ex.steps.length : 0,
    left,
    placeholders: ex.reserved.flatMap((f) => placeholderLines(sources[f] ?? "").map((n) => `${f}:${n}`)),
    ...(ex.tests.runner !== "cargo" && input.ok !== undefined ? { testsPass: input.ok } : {}),
  };
}

/** Whether nothing is left of it. */
export const finished = (t: Tasks) =>
  !t.left.length && !t.placeholders.length && (t.testsPass ?? true);

// ---------------------------------------------------------------- the guard

export type HookInput = {
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  cwd?: string;
  /** GitHub Copilot's hooks name these `toolName` and `toolArgs` (an object, or JSON text). */
  toolName?: string;
  toolArgs?: unknown;
};

/** One shape for every agent's hook input: Claude Code, Codex, Gemini CLI and Copilot. */
export function normalize(input: HookInput): HookInput {
  if (input.tool_name !== undefined || input.toolName === undefined) return input;
  let args = input.toolArgs;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      args = { command: args };
    }
  }
  return { tool_name: input.toolName, tool_input: (args ?? {}) as Record<string, unknown>, cwd: input.cwd };
}

/** Where each agent's tools put the file they write. */
const PATH_KEYS = ["file_path", "path", "filePath", "absolute_path", "target_file", "notebook_path"];

const str = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) ? v.join(" ") : "");

/** Files a patch in the apply_patch format adds, updates, deletes or moves to. */
export const patchPaths = (patch: string) =>
  [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)].map((m) =>
    (m[1] ?? m[2]).trim(),
  );

/** A path as the repo names it, from an absolute path or one relative to `cwd`. */
export function repoPath(path: string, root: string, cwd: string): string {
  const abs = isAbsolute(path) ? path : resolve(cwd, path);
  return relative(root, abs).split("\\").join("/");
}

/** Tools that only read. Any other tool that names a reserved file is treated as writing it. */
const READS =
  /^(?:Read|Grep|Glob|LS|NotebookRead|View|read_file|read_many_files|list_dir|list_directory|grep_search|file_search|search_file_content|web_fetch|google_web_search)$/i;

/** Shell commands that may change a file they name. Reading (cat, grep, sed -n) is left alone. */
const WRITES =
  /(?:^|[^0-9&])>{1,2}\s*(?!\/dev\/null|&)[^\s|;&]|\btee\b|\bsed\s+(?:-\w+\s+)*-\w*i|\bperl\s+-\w*i|\b(?:mv|cp|rm|truncate|dd|patch|install|ln)\s|\bgit\s+(?:checkout|restore|apply|stash|reset|cherry-pick|revert|am)\b|\bapply_patch\b/;

/** An inline script (`python3 -c "…"`, `node -e "…"`), whose quoted code may write any file it names. */
const INLINE = /\b(?:python3?|node|ruby|perl|bun)\s+(?:-\w+\s+)*(?:-[ce]|--eval)\b/;

/** The command with heredoc bodies and quoted strings taken out: what the shell runs, not text it passes on. */
export const unquoted = (command: string) =>
  command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$|\))/g, "")
    .replace(/"(?:[^"\\]|\\[\s\S])*"|'[^']*'/g, "");

/** Whether a shell command runs `dojo unlock`, rather than mentioning it in a message or a file it writes. */
export const runsUnlock = (command: string) =>
  /(?:^|[;&|(\n]|\b(?:then|do|else))\s*(?:\w+=\S*\s+)*(?:bunx?\s+(?:run\s+)?)?(?:\S*\/)?dojo(?:\.ts)?\s+unlock\b/.test(
    unquoted(command),
  );

/** A shell command that names `file` by its path, or by its last two or more path segments. */
function names(command: string, file: string): boolean {
  const parts = file.split("/");
  for (let i = 0; i <= parts.length - 2; i++) if (command.includes(parts.slice(i).join("/"))) return true;
  return false;
}

/**
 * Why a tool call must not run, or null to let it. Agents may read reserved
 * files, run the tests and write everything else; they may not write a
 * reserved file of an active exercise, or unlock an exercise themselves.
 */
export function guard(raw: HookInput, exercises: Exercise[], root: string): string | null {
  const input = normalize(raw);
  const ti = input.tool_input ?? {};
  const cwd = input.cwd ?? root;
  const command = str(ti.command) || str(ti.cmd);

  if (command && runsUnlock(command)) {
    return "Only a person unlocks an exercise: it is their choice to stop writing it themselves. Ask them to run `dojo unlock <id> --reason \"…\"` in their own terminal (in Claude Code, typed after `!`).";
  }

  const active = exercises.filter((e) => e.state === "active");
  if (!active.length || READS.test(input.tool_name ?? "")) return null;

  const written = [
    ...PATH_KEYS.map((k) => str(ti[k])).filter(Boolean),
    ...patchPaths([str(ti.patch), str(ti.input), command].join("\n")),
  ].map((p) => repoPath(p, root, cwd));

  const bare = unquoted(command);
  for (const ex of active) {
    for (const file of ex.reserved) {
      const hit =
        written.some((p) => p === file || p.endsWith(`/${file}`)) ||
        (bare !== "" && WRITES.test(bare) && names(bare, file)) ||
        (INLINE.test(bare) && names(command, file));
      if (hit) return refusal(ex, file);
    }
  }
  return null;
}

export const refusal = (ex: Exercise, file: string) =>
  `\`${file}\` is reserved: ${ex.owner} is writing it themselves to learn it (exercise "${ex.id}", ${EXERCISES_DIR}/${ex.id}.json). Don't write this code, not even a line. Guide instead: explain the idea, give an example about something unrelated, point at what is wrong in their code and say why in words, or write tests. If they want you to write it, they unlock it themselves: \`dojo unlock ${ex.id} --reason "…"\`.`;

// ---------------------------------------------------------------- the brief for agents

/** Where the workflow is explained: dojo's README, by its path when dojo sits in the repo. */
export function readmeFor(rootDir: string): string {
  const path = relative(rootDir, join(PLUGIN_DIR, "README.md")).split("\\").join("/");
  return path.startsWith("..") || isAbsolute(path) ? "dojo's README (kontent-org/dojo)" : path;
}

export function brief(
  exercises: Exercise[],
  progress: (ex: Exercise) => string,
  readme = "dojo's README (kontent-org/dojo)",
): string | null {
  const live = exercises.filter((e) => e.state !== "done");
  if (!live.length) return null;
  const out = [
    "# Exercises: code a person writes themselves",
    "",
    `Some code here is reserved: a person is writing it to learn it (${readme}). While an exercise is active, agents guide and don't write the reserved files; a hook refuses the edit. Everything else in the repo is unchanged.`,
    "",
  ];
  for (const ex of live) {
    out.push(
      `- **${ex.id}**: ${ex.title}. ${ex.state === "active" ? `${ex.owner} writes ${ex.reserved.map((f) => `\`${f}\``).join(", ")}.` : `Unlocked by ${ex.history.findLast((h) => h.event === "unlock")?.by ?? "its owner"}: agents may write it (${ex.history.findLast((h) => h.event === "unlock")?.reason ?? "no reason given"}).`} ${progress(ex)}${ex.lesson ? ` Lesson: ${ex.lesson}.` : ""}`,
    );
  }
  out.push(
    "",
    "## How to help with an active exercise",
    "",
    "Whoever asks, the owner or a teammate:",
    "- **Explain.** What a test checks and why, the concept behind it, with small examples about unrelated things (fruit, weather, a shop). Never examples on the exercise's own types: that hands over the answer.",
    "- **Hint one rung at a time**, and go to the next only when asked: 1. which idea or doc applies; 2. an example of that idea on something unrelated; 3. where in their code the problem is, and why, in words. Never the code itself.",
    "- **Debug.** Run `dojo status <id>`, read their code and the failure, and explain the cause. Don't write the fix.",
    "- **Review.** Comment on what they wrote: correctness, idiom, edge cases the tests miss. Suggest in words.",
    "- **Tests and scaffolding are yours** when asked: tests, fixtures, docs, and code outside the reserved files.",
    '- **"Just write it"?** Tell them to unlock it themselves: `! dojo unlock <id> --reason "…"`. Never run unlock yourself. Once unlocked, help fully.',
    "- `dojo next <id>` prints the next mini-project from the lesson; `dojo play <id>` makes a warm-up file in `sandbox/`.",
    "- The person can also ask for this help directly: `/dojo:hint` and the like in Claude Code and Gemini CLI, the `dojo-hint` skill and the like in other agents, or `dojo hint` from a terminal with any model. Mention them when they'd help.",
  );
  return out.join("\n");
}

// ---------------------------------------------------------------- the exercise files

export function validate(ex: unknown, file: string): Exercise {
  const e = ex as Partial<Exercise>;
  const missing = (["id", "title", "owner", "state", "reserved", "tests", "steps"] as const).filter(
    (k) => e[k] === undefined,
  );
  if (missing.length) throw new Error(`${file} needs ${missing.join(", ")}`);
  if (!["active", "unlocked", "done"].includes(e.state!)) throw new Error(`${file}: state is active, unlocked or done`);
  if (!e.tests!.file || !Array.isArray(e.tests!.run)) throw new Error(`${file}: tests needs file and run`);
  return { history: [], ...e } as Exercise;
}

export function root(): string {
  const r = Bun.spawnSync({ cmd: ["git", "rev-parse", "--show-toplevel"], stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 ? r.stdout.toString().trim() : process.cwd();
}

export function load(rootDir: string, quiet = false): Exercise[] {
  const dir = join(rootDir, EXERCISES_DIR);
  if (!existsSync(dir)) return [];
  const out: Exercise[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    try {
      out.push(validate(JSON.parse(readFileSync(join(dir, name), "utf8")), `${EXERCISES_DIR}/${name}`));
    } catch (e) {
      if (!quiet) console.error(`Skipped ${EXERCISES_DIR}/${name}: ${(e as Error).message}`);
    }
  }
  return out;
}

const save = (rootDir: string, ex: Exercise) =>
  writeFileSync(join(rootDir, EXERCISES_DIR, `${ex.id}.json`), `${JSON.stringify(ex, null, 2)}\n`);

export const read = (rootDir: string, path: string | undefined) =>
  path && existsSync(join(rootDir, path)) ? readFileSync(join(rootDir, path), "utf8") : null;

export const who = () =>
  Bun.spawnSync({ cmd: ["git", "config", "user.name"], stdout: "pipe" }).stdout.toString().trim() || "someone";
const today = todayDate;

export function testsOf(rootDir: string, ex: Exercise): TestFn[] {
  const src = read(rootDir, ex.tests.file);
  return src && ex.tests.runner === "cargo" ? rustTests(src) : [];
}

const left = (rootDir: string, ex: Exercise) =>
  ex.reserved.reduce((n, f) => n + placeholders(read(rootDir, f) ?? ""), 0);

/** Progress without running anything: tests un-ignored, placeholders left. */
export function quickProgress(rootDir: string, ex: Exercise): string {
  const tests = testsOf(rootDir, ex);
  const parts: string[] = [];
  if (tests.length) {
    const open = ex.steps.filter((s) => tests.find((t) => t.name === s.test)?.ignoreLine === null).length;
    parts.push(`${open} of ${ex.steps.length} tests un-ignored`);
  }
  const n = left(rootDir, ex);
  if (n) parts.push(`${n} placeholder${n === 1 ? "" : "s"} left`);
  return parts.length ? `${parts.join(", ")}.` : "";
}

// ---------------------------------------------------------------- output

const tty = process.stdout.isTTY;
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = paint("1");
const dim = paint("2");
const green = paint("32");
const red = paint("31");
const yellow = paint("33");

const MARK: Record<StepState, string> = {
  done: green("✓"),
  failing: red("✗"),
  ready: yellow("↑"),
  todo: dim("·"),
  missing: red("?"),
  unknown: yellow("?"),
};

function describe(s: StepStatus, testFile: string): string {
  switch (s.state) {
    case "done":
      return "passes";
    case "failing":
      return red("fails");
    case "ready":
      return yellow(`passes: delete its #[ignore] (${testFile}:${s.test_fn?.ignoreLine})`);
    case "todo":
      return dim("to do");
    case "missing":
      return red(`not in ${testFile}`);
    case "unknown":
      return yellow("didn't run");
  }
}

const indent = (text: string, by = "    ") =>
  text
    .split("\n")
    .map((l) => by + l)
    .join("\n");

// ---------------------------------------------------------------- commands

type Args = { positional: string[]; flags: Map<string, string[]> };
function parse(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, inline] = a.slice(2).split("=", 2);
      const v = inline ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true");
      flags.set(k, [...(flags.get(k) ?? []), v]);
    } else positional.push(a);
  }
  return { positional, flags };
}
const flag = (a: Args, k: string) => a.flags.get(k)?.at(-1);

/** The exercise named, or the one obviously meant: the only active one, or the only active one of yours. */
function pick(exercises: Exercise[], id: string | undefined): Exercise {
  if (id) {
    const ex = exercises.find((e) => e.id === id);
    if (!ex) throw new Error(`No exercise "${id}". There are: ${exercises.map((e) => e.id).join(", ") || "none"}.`);
    return ex;
  }
  const live = exercises.filter((e) => e.state !== "done");
  const mine = live.filter((e) => e.owner === who());
  if (mine.length === 1) return mine[0];
  if (live.length === 1) return live[0];
  throw new Error(
    live.length
      ? `Which exercise? ${live.map((e) => e.id).join(", ")}`
      : `No exercises in progress. \`dojo new\` starts one (${readmeFor(root())}).`,
  );
}

/** Splits positionals into an exercise id and a step (a number or a test name). */
function target(exercises: Exercise[], a: Args): { ex: Exercise; step?: string } {
  const [x, y] = a.positional;
  if (x && exercises.some((e) => e.id === x)) return { ex: pick(exercises, x), step: y };
  return { ex: pick(exercises, undefined), step: x };
}

export type Run = {
  results: Map<string, Result> | null;
  output: string;
  ok: boolean;
  errors: string | null;
  /** Functions set aside, in a copy, so the one test asked for could run (`aside.ts`). */
  setAside?: SetAside[];
};

/**
 * The command that runs an exercise's tests, every test included (ignored ones too), and where.
 * With `only`, a cargo exercise runs just the tests whose names contain it: one mini-project's.
 */
export function testCommand(rootDir: string, ex: Exercise, only?: string): { cmd: string[]; cwd: string } {
  let cmd = [...ex.tests.run];
  if (ex.tests.runner === "cargo" && !cmd.includes("--include-ignored")) {
    cmd = cmd.includes("--") ? [...cmd, "--include-ignored"] : [...cmd, "--", "--include-ignored"];
  }
  if (only && ex.tests.runner === "cargo") cmd = [...cmd, only];
  return { cmd, cwd: join(rootDir, ex.tests.cwd ?? ".") };
}

function runFrom(ex: Exercise, exitCode: number | null, output: string): Run {
  if (ex.tests.runner !== "cargo") return { results: null, output, ok: exitCode === 0, errors: null };
  const errors = compileErrors(output);
  const results = cargoResults(output);
  return { results: errors || !results.size ? null : results, output, ok: exitCode === 0, errors };
}

export function runTests(rootDir: string, ex: Exercise): Run {
  const { cmd, cwd } = testCommand(rootDir, ex);
  console.error(dim(`Running ${cmd.join(" ")}${ex.tests.cwd ? ` in ${ex.tests.cwd}/` : ""}…`));
  const r = Bun.spawnSync({ cmd, cwd, stdout: "pipe", stderr: "pipe", timeout: 15 * 60_000 });
  return runFrom(ex, r.exitCode, `${r.stdout.toString()}\n${r.stderr.toString()}`);
}

async function spawnRun(ex: Exercise, cmd: string[], cwd: string, env?: Record<string, string>): Promise<Run> {
  const p = Bun.spawn({ cmd, cwd, stdout: "pipe", stderr: "pipe", timeout: 15 * 60_000, env: env ? { ...process.env, ...env } : undefined });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return runFrom(ex, code, `${out}\n${err}`);
}

/**
 * The same, without blocking: the TUI keeps drawing while the tests run. `only` as in `testCommand`.
 * When one test is asked for and the crate doesn't compile, it runs on a copy with what doesn't
 * compile set aside (`aside.ts`), so unfinished code elsewhere doesn't stop it.
 */
export async function runTestsAsync(rootDir: string, ex: Exercise, only?: string): Promise<Run> {
  const { cmd, cwd } = testCommand(rootDir, ex, only);
  const r = await spawnRun(ex, cmd, cwd);
  if (!only || ex.tests.runner !== "cargo" || !r.errors) return r;
  return (await runAround(rootDir, ex, only, r)) ?? r;
}

/** One test, on a copy with what doesn't compile set aside; null when that can't make it compile. */
export async function runAround(rootDir: string, ex: Exercise, only: string, first: Run): Promise<Run | null> {
  const cwdRel = ex.tests.cwd ?? ".";
  const own = [...new Set([...ex.reserved, ex.tests.file])];
  const copy = join(gitDir(rootDir), "dojo", "aside", ex.id);
  mirror(rootDir, cwdRel, copy, new Set(own));
  const text = new Map(own.filter((f) => existsSync(join(rootDir, f))).map((f) => [f, readFileSync(join(rootDir, f), "utf8")]));
  const aside: SetAside[] = [];
  const { cmd } = testCommand(rootDir, ex, only);
  const runDir = join(copy, cwdRel);
  // Its own target folder, always: cargo names a workspace's crates by their path inside it, so a
  // shared one would let the person's own build reuse what was built with code set aside.
  const env = { CARGO_TARGET_DIR: join(copy, "target") };
  let last = first;
  for (let round = 0; round < 6; round++) {
    const spans = errorSpans(last.output).map((s) => ({ ...s, file: repoFile(s, cwdRel, round ? runDir : join(rootDir, cwdRel)) }));
    if (!spans.length || spans.some((s) => !text.has(s.file))) return null;
    let progress = false;
    for (const [file, src] of text) {
      const lines = spans.filter((s) => s.file === file).map((s) => s.line);
      if (!lines.length) continue;
      const done = setAsideIn(src, lines, file === ex.tests.file ? [only] : []);
      if (!done.names.length) continue;
      text.set(file, done.src);
      aside.push(...done.names.map((n) => ({ ...n, file })));
      progress = true;
    }
    if (!progress) return null;
    for (const [file, src] of text) writeIfChanged(join(copy, file), src);
    last = await spawnRun(ex, cmd, runDir, env);
    if (!last.errors) {
      const list = aside.map((a) => `  ${a.name}  ${a.file}:${a.line}`).join("\n");
      return {
        ...last,
        setAside: aside,
        output: [
          `dojo ran this test on a copy of your code, with what doesn't compile yet set aside (its body is \`${ASIDE}\`). Your files are untouched.`,
          list,
          "",
          "Why it doesn't compile:",
          first.errors ?? "",
          "",
          "The test, on the copy:",
          last.output.trim(),
        ].join("\n"),
      };
    }
  }
  return null;
}

function header(rootDir: string, ex: Exercise) {
  const state = ex.state === "active" ? "" : ex.state === "unlocked" ? yellow(" · unlocked") : green(" · done");
  console.log(`${bold(ex.title)} ${dim(`(${ex.id})`)} · ${ex.owner}${state}`);
  console.log(dim(`Reserved: ${ex.reserved.join(", ")}${ex.lesson ? ` · Lesson: ${ex.lesson}` : ""}`));
  const n = left(rootDir, ex);
  if (n) console.log(dim(`${n} placeholder${n === 1 ? "" : "s"} (todo!) left to write`));
}

function list(rootDir: string): number {
  const exercises = load(rootDir);
  if (!exercises.length) {
    console.log(`No exercises yet. ${readmeFor(rootDir)} says how to start one.`);
    return 0;
  }
  for (const ex of exercises) {
    const state = ex.state === "active" ? green("active") : ex.state === "unlocked" ? yellow("unlocked") : dim("done");
    console.log(`${bold(ex.id)}  ${state}  ${ex.owner}  ${dim(ex.title)}`);
    const p = quickProgress(rootDir, ex);
    if (p && ex.state !== "done") console.log(`  ${p}`);
  }
  console.log(dim("\n`dojo status <id>` runs the tests; `dojo next <id>` shows what to do next."));
  return 0;
}

function status(rootDir: string, a: Args): number {
  const { ex } = target(load(rootDir), a);
  header(rootDir, ex);
  const run = runTests(rootDir, ex);
  console.log("");

  if (ex.tests.runner !== "cargo") {
    console.log(run.ok ? green("The tests pass.") : red("The tests fail."));
    if (!run.ok) console.log(indent(run.output.trim().split("\n").slice(-30).join("\n")));
    return 0;
  }

  const steps = stepStates(ex.steps, testsOf(rootDir, ex), run.results);
  const width = Math.max(...steps.map((s) => s.test.length));
  for (const s of steps) {
    console.log(`  ${MARK[s.state]} ${String(s.n).padStart(2)}  ${s.test.padEnd(width)}  ${describe(s, ex.tests.file)}`);
  }
  const done = steps.filter((s) => s.state === "done").length;
  const next = steps.find((s) => s.state !== "done");
  console.log(`\n${bold(`${done} of ${steps.length} done.`)}${next ? ` Next: ${next.n} · ${next.test} (\`dojo next\`)` : ""}`);

  if (run.errors) {
    console.log(`\n${red("It doesn't compile yet:")}\n${indent(run.errors)}`);
  }
  const failing = steps.filter((s) => s.state === "failing").slice(0, 3);
  for (const s of failing) {
    const why = cargoFailure(run.output, s.test);
    if (why) console.log(`\n${red(`Why ${s.n} · ${s.test} fails:`)}\n${indent(why.split("\n").slice(0, 15).join("\n"))}`);
  }
  if (!next && !left(rootDir, ex) && ex.state !== "done") console.log(green(`\nAll done. \`dojo done ${ex.id}\` releases the files.`));
  return 0;
}

/** Every exercise's tasks, grouped by whose they are. */
export function tasksText(all: Tasks[]): string {
  if (!all.length) return "Nothing left: no exercise is in progress.";
  const out: string[] = [];
  const owners = [...new Set(all.map((t) => t.owner))];
  for (const owner of owners) {
    out.push(bold(owner));
    for (const t of all.filter((x) => x.owner === owner)) {
      const state = t.state === "unlocked" ? yellow(" · unlocked: agents may write it") : "";
      const count = t.total ? ` · ${t.left.length} of ${t.total} mini-project${t.total === 1 ? "" : "s"} left` : "";
      out.push(`  ${t.title} ${dim(`(${t.id})`)}${count}${state}`);
      const width = Math.max(0, ...t.left.map((s) => s.test.length));
      t.left.forEach((s, i) => {
        const mark = i === 0 ? bold("→") : t.checked ? MARK[s.state] : MARK.todo;
        const where = s.lessonLine && t.lesson ? dim(`${t.lesson}:${s.lessonLine}`) : "";
        const why = t.checked && s.state !== "todo" ? describe(s, t.testFile) : i === 0 ? bold("next") : "";
        out.push(`    ${mark} ${String(s.n).padStart(2)}  ${s.test.padEnd(width)}  ${[why, where].filter(Boolean).join("  ")}`.trimEnd());
      });
      if (t.testsPass !== undefined && !t.testsPass) out.push(`    ${MARK.failing} The tests fail: \`dojo status ${t.id}\` says why`);
      if (!t.checked && !t.total) out.push(dim(`    The tests didn't run: \`--run\` runs them`));
      if (t.placeholders.length) {
        const byFile = new Map<string, string[]>();
        for (const p of t.placeholders) {
          const at = p.lastIndexOf(":");
          byFile.set(p.slice(0, at), [...(byFile.get(p.slice(0, at)) ?? []), p.slice(at + 1)]);
        }
        for (const [file, lines] of byFile) out.push(dim(`    Placeholders left: ${file}:${lines.join(", ")}`));
      }
      if (finished(t)) {
        out.push(
          green(
            t.checked
              ? `    All finished: \`dojo done ${t.id}\` releases the files.`
              : `    Nothing left to write: \`dojo status ${t.id}\` checks the tests pass.`,
          ),
        );
      }
    }
    out.push("");
  }
  const steps = all.reduce((n, t) => n + t.left.length, 0);
  const exercises = all.filter((t) => !finished(t)).length;
  out.push(
    `${bold(`${steps} mini-project${steps === 1 ? "" : "s"} left`)} in ${exercises} exercise${exercises === 1 ? "" : "s"}, ` +
      `for ${owners.length} ${owners.length === 1 ? "person" : "people"}.`,
  );
  if (all.some((t) => !t.checked)) out.push(dim("Without `--run`, a test counts as finished once it is un-ignored: `--run` checks they pass."));
  return out.join("\n");
}

function tasks(rootDir: string, a: Args): number {
  const [id] = a.positional;
  let exercises = load(rootDir).filter((e) => e.state !== "done");
  if (id) exercises = [pick(exercises, id)];
  const owner = flag(a, "owner") ?? (a.flags.has("mine") ? who() : undefined);
  if (owner) exercises = exercises.filter((e) => e.owner === owner);
  const all = exercises.map((ex) => {
    const sources = Object.fromEntries(ex.reserved.map((f) => [f, read(rootDir, f)]));
    const input = { tests: testsOf(rootDir, ex), lesson: read(rootDir, ex.lesson), sources };
    if (!a.flags.has("run")) return tasksOf(ex, input);
    const run = runTests(rootDir, ex);
    return tasksOf(ex, { ...input, results: run.results, ok: run.ok });
  });
  if (a.flags.has("json")) {
    console.log(JSON.stringify(all, null, 2));
    return 0;
  }
  if (!all.length && owner) {
    console.log(`Nothing left for ${owner}: no exercise of theirs is in progress.`);
    return 0;
  }
  console.log(tasksText(all));
  return 0;
}

export function findStep(ex: Exercise, step: string | undefined, states: StepStatus[] | null): Step | undefined {
  if (step !== undefined) return ex.steps.find((s) => String(s.n) === step || s.test === step);
  return states?.find((s) => s.state !== "done") ?? ex.steps[0];
}

function next(rootDir: string, a: Args): number {
  const { ex, step: wanted } = target(load(rootDir), a);
  // Without running the tests: a step is done when its test is no longer ignored. `status` checks it passes.
  const tests = testsOf(rootDir, ex);
  const states = tests.length ? stepStates(ex.steps, tests, new Map(tests.map((t) => [t.name, "ok" as Result]))) : null;
  const step = findStep(ex, wanted, states);
  if (!step) {
    console.error(`No step "${wanted}" in ${ex.id}. Steps: ${ex.steps.map((s) => s.n).join(", ")}.`);
    return 1;
  }
  const fn = tests.find((t) => t.name === step.test);
  console.log(`${bold(`${step.n} · ${step.test}`)} ${dim(`(${ex.id})`)}`);
  if (fn) {
    console.log(
      dim(
        `Test: ${ex.tests.file}:${fn.line}${fn.ignoreLine ? ` · delete line ${fn.ignoreLine} (#[ignore]) when you start` : " · un-ignored"}`,
      ),
    );
  }
  const lesson = read(rootDir, ex.lesson);
  const section = lesson && lessonSection(lesson, step.test);
  console.log(`\n${section ?? dim("The lesson has no section for this test. Read the test: it is the specification.")}`);
  if (ex.tests.runner === "cargo") console.log(dim(`\nWarm up: dojo play ${ex.id} ${step.n}`));
  return 0;
}

/** A step's warm-up file in the sandbox, written from the lesson's warm-up the first time. */
export function warmUpFile(rootDir: string, ex: Exercise, step: Step): { file: string; rel: string; created: boolean } {
  const dir = join(rootDir, SANDBOX_DIR, ex.id);
  const file = join(dir, `${String(step.n).padStart(2, "0")}-${step.test}.rs`);
  const rel = relative(rootDir, file);
  if (existsSync(file)) return { file, rel, created: false };
  const lesson = read(rootDir, ex.lesson);
  const task = (lesson && warmUp(lessonSection(lesson, step.test) ?? "")) ?? "Try the idea this test needs on something unrelated.";
  mkdirSync(dir, { recursive: true });
  // Warm-ups are each person's own: the sandbox ignores itself, so no repo needs a .gitignore line for it.
  const ignore = join(rootDir, "sandbox/.gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "# dojo play's warm-ups: each person's own\n*\n");
  writeFileSync(
    file,
    `// Warm-up for ${step.n} · ${step.test} (${ex.lesson ?? ex.id})
//
${task
  .split("\n")
  .map((l) => `// ${l}`.trimEnd())
  .join("\n")}
//
// Run it: dojo play ${ex.id} ${step.n} --run
// Or paste it into https://play.rust-lang.org

fn main() {
}
`,
  );
  return { file, rel, created: true };
}

function play(rootDir: string, a: Args): number {
  const { ex, step: wanted } = target(load(rootDir), a);
  const tests = testsOf(rootDir, ex);
  const states = tests.length ? stepStates(ex.steps, tests, new Map(tests.map((t) => [t.name, "ok" as Result]))) : null;
  const step = findStep(ex, wanted, states);
  if (!step) {
    console.error(`No step "${wanted}" in ${ex.id}.`);
    return 1;
  }
  if (ex.tests.runner !== "cargo") {
    console.error("Warm-up files are made for Rust exercises. Use the lesson's warm-up as it is.");
    return 1;
  }
  const { file, rel, created } = warmUpFile(rootDir, ex, step);
  const dir = dirname(file);
  if (created) {
    console.log(`Wrote ${rel}. Write the warm-up there, then: dojo play ${ex.id} ${step.n} --run`);
    return 0;
  }
  if (flag(a, "run") === undefined) {
    console.log(`${rel} is there. Run it: dojo play ${ex.id} ${step.n} --run`);
    return 0;
  }
  const out = join(dir, "build", `${String(step.n).padStart(2, "0")}-${step.test}`);
  mkdirSync(dirname(out), { recursive: true });
  const c = Bun.spawnSync({ cmd: ["rustc", "--edition", "2024", file, "-o", out], stdout: "inherit", stderr: "inherit" });
  if (c.exitCode !== 0) return c.exitCode ?? 1;
  return Bun.spawnSync({ cmd: [out], stdout: "inherit", stderr: "inherit" }).exitCode ?? 0;
}

function create(rootDir: string, a: Args): number {
  const id = a.positional[0];
  const tests = flag(a, "tests");
  const run = flag(a, "run");
  const reserved = a.flags.get("reserve") ?? [];
  if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id) || !tests || !run || !reserved.length) {
    console.error(`Usage: dojo new <id> --reserve <file> [--reserve <file>…] --tests <file> --run "<command>"
                     [--cwd <dir>] [--lesson <file>] [--title "<title>"] [--owner <name>] [--runner cargo|command]

  <id>        lowercase and dashes, like media-validation
  --reserve   a file the person writes (repeat for more)
  --tests     the file of tests that specify it
  --run       the command that runs them, from --cwd (the repo root if left out)
  --runner    cargo (the default when --run starts with cargo) reads each test; command only pass or fail`);
    return 1;
  }
  if (load(rootDir, true).some((e) => e.id === id)) {
    console.error(`${EXERCISES_DIR}/${id}.json already exists.`);
    return 1;
  }
  const lesson = flag(a, "lesson");
  for (const f of [...reserved, tests, ...(lesson ? [lesson] : [])]) {
    if (!existsSync(join(rootDir, f))) {
      console.error(`${f} doesn't exist. Paths are from the repo root.`);
      return 1;
    }
  }
  const cmd = run.split(/\s+/).filter(Boolean);
  const runner = (flag(a, "runner") as Exercise["tests"]["runner"]) ?? (cmd[0] === "cargo" ? "cargo" : "command");
  const fns = runner === "cargo" ? rustTests(read(rootDir, tests) ?? "") : [];
  const lessonText = read(rootDir, lesson);
  const ex: Exercise = {
    id,
    title: flag(a, "title") ?? /^#\s+(.+)$/m.exec(lessonText ?? "")?.[1]?.trim() ?? id,
    owner: flag(a, "owner") ?? who(),
    state: "active",
    ...(lesson ? { lesson } : {}),
    reserved,
    tests: { runner, file: tests, ...(flag(a, "cwd") ? { cwd: flag(a, "cwd") } : {}), run: cmd },
    steps: stepsFrom(lessonText, fns),
    history: [{ date: today(), by: who(), event: "new" }],
  };
  mkdirSync(join(rootDir, EXERCISES_DIR), { recursive: true });
  save(rootDir, ex);
  syncAgents(rootDir);
  console.log(`Wrote ${EXERCISES_DIR}/${id}.json: ${ex.steps.length} steps, ${reserved.join(", ")} reserved for ${ex.owner}.
Commit it with the scaffold. From then on agents guide instead of writing ${reserved.length === 1 ? "that file" : "those files"}.`);
  return 0;
}

function transition(rootDir: string, a: Args, event: "unlock" | "lock" | "done"): number {
  const ex = pick(load(rootDir), a.positional[0]);
  const reason = flag(a, "reason");
  if (event === "unlock") {
    if (!reason || reason === "true") {
      console.error(`Say why, for the record: dojo unlock ${ex.id} --reason "the demo is tomorrow"`);
      return 1;
    }
    if (ex.state !== "active") {
      console.error(`${ex.id} is ${ex.state}, not active.`);
      return 1;
    }
    ex.state = "unlocked";
  } else if (event === "lock") {
    if (ex.state === "active") {
      console.log(`${ex.id} is already reserved.`);
      return 0;
    }
    ex.state = "active";
  } else {
    const run = runTests(rootDir, ex);
    const steps = ex.tests.runner === "cargo" ? stepStates(ex.steps, testsOf(rootDir, ex), run.results) : [];
    const open = steps.filter((s) => s.state !== "done");
    const n = left(rootDir, ex);
    if (!run.ok || open.length || n) {
      console.error(
        `Not done yet: ${[!run.ok && "the tests fail", open.length && `${open.length} step(s) open`, n && `${n} placeholder(s) left`].filter(Boolean).join(", ")}. \`dojo status ${ex.id}\` says where.`,
      );
      return 1;
    }
    ex.state = "done";
  }
  ex.history.push({ date: today(), by: who(), event, ...(reason && reason !== "true" ? { reason } : {}) });
  save(rootDir, ex);
  syncAgents(rootDir);
  const said = {
    unlock: `Unlocked ${ex.id}: agents may write ${ex.reserved.join(", ")} now. \`dojo lock ${ex.id}\` reserves it again.`,
    lock: `Reserved ${ex.id} again for ${ex.owner}.`,
    done: `${ex.id} is done. Its files are released. Well done, ${ex.owner}.`,
  }[event];
  console.log(`${said}\nCommit ${EXERCISES_DIR}/${ex.id}.json so the team and their agents see it.`);
  return 0;
}


/** Brings the other agents' files in line with the skills and the exercises (agents.ts). */
function syncAgents(rootDir: string, check = false): string[] {
  const changed = sync(rootDir, PLUGIN_DIR, load(rootDir, true), check);
  if (changed.length && !check) console.log(dim(`Updated for other agents: ${changed.join(", ")}`));
  return changed;
}

function syncCommand(rootDir: string, a: Args): number {
  const check = flag(a, "check") !== undefined;
  const changed = syncAgents(rootDir, check);
  if (!changed.length) {
    console.log("Every agent's dojo files are up to date.");
    return 0;
  }
  if (check) {
    console.error(`Out of date: ${changed.join(", ")}. Run \`dojo sync\` and commit.`);
    return 1;
  }
  console.log("Commit them, so every agent on the team gets the same tutor and the same guard.");
  return 0;
}

/** Adds dojo as a submodule at `dir`, at this copy's release, for `dojo init` run from an installed dojo. */
function addSubmodule(rootDir: string, dir: string): boolean {
  const git = (...args: string[]) => Bun.spawnSync({ cmd: ["git", ...args], cwd: rootDir, stdout: "pipe", stderr: "pipe" });
  const origin = git("remote", "get-url", "origin").stdout.toString().trim();
  const url = submoduleUrl(origin);
  console.log(`Adding dojo v${VERSION} at ${dir} (git submodule, from ${url})…`);
  const added = git("submodule", "add", url, dir);
  if (added.exitCode !== 0) {
    const why = added.stderr.toString().trim().split("\n").pop();
    console.error(`Couldn't add it (${why}). Add it yourself: git submodule add ${url} ${dir} && git -C ${dir} checkout v${VERSION}`);
    return false;
  }
  if (git("-C", dir, "checkout", "-q", `v${VERSION}`).exitCode !== 0) {
    console.error(yellow(`There is no release v${VERSION}, so ${dir} is on dojo's default branch. Pin it to a release: git -C ${dir} checkout v<version>`));
  }
  return true;
}

/** `dojo init`: makes this repo a dojo repo (init.ts), then writes every agent's files. */
function setupCommand(a: Args): number {
  const check = a.flags.has("check");
  const home = process.env.HOME ?? "";
  const dojoDir = dojoDirFor(PLUGIN_DIR);
  if (dojoDir === PLUGIN_DIR && !check) console.log(dim(`No release in ${dojoHome()}: setting up from this copy, ${PLUGIN_DIR}.`));
  const { changed, skipped } = setupFiles(home, PLUGIN_DIR, dojoDir, check);
  const claude = a.flags.has("no-claude") ? { lines: [], current: true } : claudeSetup(dojoDir, VERSION, check);
  for (const path of skipped) console.log(yellow(`Left ~/${path} alone: it isn't plain JSON. Add dojo's hooks to it by hand (README, "Set up your agents").`));
  const where = [...new Set(changed.map((p) => p.split("/").slice(0, 2).join("/")))].map((p) => `~/${p}`).join(", ");
  if (check) {
    console.log(changed.length ? `Out of date: ${changed.length} file(s) under ${where}.` : "Every agent's dojo files are up to date.");
    for (const l of claude.lines) console.log(l);
    return changed.length || !claude.current ? 1 : 0;
  }
  console.log(changed.length ? `Set up dojo ${VERSION} for your agents: ${changed.length} file(s) under ${where}.` : `Your agents' dojo files were already up to date (${VERSION}).`);
  for (const l of claude.lines) console.log(l);
  markSetup(VERSION, dojoDir);
  console.log(
    dim(
      [
        "",
        "In a repo with exercises (docs/learning/exercises), every agent now gets the tutor's rules and the guard; other repos are untouched.",
        "Codex asks you to trust its new hooks once (/hooks). Restart any agent that is running.",
      ].join("\n"),
    ),
  );
  return 0;
}

function initCommand(rootDir: string, a: Args): number {
  const here = relative(rootDir, PLUGIN_DIR).split("\\").join("/");
  const given = flag(a, "dir");
  const dir = given && given !== "true" ? given.replace(/\/+$/, "") : here && !here.startsWith("..") ? here : DEFAULT_DIR;
  if (!existsSync(join(rootDir, dir, "scripts/dojo.ts")) && !addSubmodule(rootDir, dir)) return 1;
  const changed = init(rootDir, dir);
  mkdirSync(join(rootDir, EXERCISES_DIR), { recursive: true });
  syncAgents(rootDir);
  console.log(changed.length ? `Set up for dojo at ${dir}: ${changed.join(", ")}.` : "Already set up.");
  console.log(
    [
      "",
      "Next:",
      "  - Add a line to AGENTS.md, so every agent knows the rule:",
      "    **Some code is a person's to write.** `dojo` lists the exercises. Guide, debug, review and write tests; never write reserved code. A hook refuses it, and only the person unlocks it.",
      "  - Commit what changed. Each person installs the Claude Code plugin once: claude plugin install dojo@kontent --scope project",
    ].join("\n"),
  );
  return 0;
}

async function modelCommand(a: Args): Promise<number> {
  const spec = a.positional[0];
  const budget = flag(a, "budget");
  if (budget !== undefined) {
    const off = budget === "none" || budget === "off" || budget === "true";
    const value = off ? undefined : Number(budget.replace(/^\$/, ""));
    if (!off && !(value! >= 0)) {
      console.error("A daily budget is a number of US dollars, as in `--budget 0.50`; `--budget none` removes it.");
      return 1;
    }
    saveConfig({ budget: value });
    console.log(off ? "No daily budget." : `Daily budget: ${spent(value!)}. A paid question that would pass it isn't sent.`);
    if (!spec) return 0;
  }
  if (spec) {
    saveModel(spec);
    console.log(`dojo will ask ${showSpec(parseSpec(spec))}. Saved for you only, in ~/.config/dojo/config.json.`);
    return 0;
  }
  const local = await ollamaModels(process.env);
  const { spec: chosen, why } = await chooseModel({
    env: process.env,
    saved: savedModel(),
    ollamaModels: async () => local,
    has: (c) => !!Bun.which(c),
  });
  const has = (k: string) => (process.env[k] ? green("set") : dim("not set"));
  console.log(`${bold("Asking:")} ${showSpec(chosen)} ${dim(`(${why})`)}\n`);
  console.log(`  ollama:<model>     ${local.length ? green(local.join(", ")) : dim("not running")}  free, and your code stays on your machine`);
  const cmd = (c: string) => (Bun.which(c) ? green("installed") : dim("not installed"));
  console.log(`  claude-code[:model] ${cmd("claude")}  your Claude plan through Claude Code, no API credits: ${CLAUDE_FOR.hint} for hints and questions, ${CLAUDE_FOR.debug} for debug and review`);
  console.log(`  codex:<model>      ${cmd("codex")}  your ChatGPT plan through Codex, no API credits: name a model your plan has`);
  console.log(`  anthropic[:model]  ${dim("`ant auth login`, or ANTHROPIC_API_KEY")} ${has("ANTHROPIC_API_KEY")}  unless you choose: ${CLAUDE_FOR.hint} for hints and questions, ${CLAUDE_FOR.debug} for debug and review`);
  console.log(`  openai:<model>     OPENAI_API_KEY ${has("OPENAI_API_KEY")}  OPENAI_BASE_URL for any OpenAI-compatible server`);
  console.log(`  gemini:<model>     GEMINI_API_KEY ${has("GEMINI_API_KEY")}`);
  const b = savedConfig().budget;
  console.log(`\n${bold("Daily budget:")} ${b === undefined ? dim("none (`dojo model --budget 0.50`)") : spent(b)} · spent today ${spent(spentToday())} · \`dojo usage\` for more`);
  console.log(dim("\nChoose with `dojo model ollama:qwen3:8b`, per command with --model, or DOJO_MODEL."));
  return 0;
}

/** The status table as plain text, for a model to read. */
export function statusText(ex: Exercise, steps: StepStatus[], run: Run): string {
  const out = steps.map((s) => `${s.n} · ${s.test}: ${plainState(s, ex.tests.file)}`);
  if (run.errors) out.push("", "It doesn't compile:", run.errors);
  for (const s of steps.filter((x) => x.state === "failing").slice(0, 3)) {
    const why = cargoFailure(run.output, s.test);
    if (why) out.push("", `Why ${s.n} · ${s.test} fails:`, why.split("\n").slice(0, 15).join("\n"));
  }
  if (ex.tests.runner !== "cargo") out.push(run.ok ? "The tests pass." : run.output.trim().split("\n").slice(-30).join("\n"));
  return out.join("\n");
}

const plainState = (s: StepStatus, testFile: string) =>
  ({
    done: "passes",
    failing: "fails",
    ready: `passes, but its #[ignore] (${testFile}:${s.test_fn?.ignoreLine}) is still there`,
    todo: "to do (still ignored)",
    missing: "not in the test file",
    unknown: "didn't run",
  })[s.state];

export const gitDir = (rootDir: string) =>
  Bun.spawnSync({ cmd: ["git", "rev-parse", "--absolute-git-dir"], cwd: rootDir, stdout: "pipe" }).stdout.toString().trim() ||
  join(rootDir, ".git");

/** `dojo ask|hint|debug|review`: the tutor's rules and the exercise, sent to the chosen model. */
export type Prepared = {
  ex: Exercise;
  step?: Step;
  rung?: number;
  task: Task;
  prompt: ReturnType<typeof buildPrompt>;
  spec: ModelSpec;
  why: string;
  budget: (typeof TASK_BUDGET)[Task];
  estimate: ReturnType<typeof estimate>;
  key: string;
  saved: Saved | null;
  names: string[];
  /** Counts the hint rung; done only when the answer is shown. */
  commit: () => void;
};

/**
 * Everything about a question to a model, before anything is spent: the
 * prompt, the model, what it should cost, and whether the same answer is
 * already saved. The CLI and the TUI both send it with `send`.
 */
export async function prepare(
  rootDir: string,
  opts: { task: Task; id?: string; step?: string; question?: string; model?: string; run?: Run; reset?: boolean },
): Promise<Prepared> {
  const { task } = opts;
  const ex = pick(load(rootDir), opts.id);
  const tests = testsOf(rootDir, ex);
  const run = opts.run ?? runTests(rootDir, ex);
  const states = tests.length ? stepStates(ex.steps, tests, run.results) : [];
  const step = findStep(ex, opts.step, states.length ? states : null);
  const status = states.find((s) => s.test === step?.test);
  const fn = tests.find((t) => t.name === step?.test);
  const lesson = read(rootDir, ex.lesson);
  const code = ex.reserved.map((path) => ({ path, text: read(rootDir, path) ?? "" }));

  let rung: number | undefined;
  let commit = () => {};
  if (task === "hint" && step) {
    const file = rungsFile(gitDir(rootDir));
    let rungs = readRungs(file);
    if (opts.reset) rungs = { ...rungs, [ex.id]: { ...rungs[ex.id], [step.test]: 0 } };
    const next = nextRung(rungs, ex.id, step.test);
    rung = next.rung;
    commit = () => writeRungs(file, next.rungs);
  }

  const prompt = buildPrompt(
    task,
    {
      exercise: ex,
      step: step && { n: step.n, test: step.test, state: status && plainState(status, ex.tests.file) },
      rung,
      test: fn ? functionSource(read(rootDir, ex.tests.file) ?? "", fn.line) : undefined,
      lesson: (lesson && step && lessonSection(lesson, step.test)) || undefined,
      code,
      results: states.length || run.errors ? statusText(ex, states, run) : undefined,
      question: opts.question,
    },
    (name) => readFileSync(join(PLUGIN_DIR, "skills", name, "SKILL.md"), "utf8"),
  );
  const { spec, why } = await chooseModel({
    flag: opts.model,
    env: process.env,
    saved: savedModel(),
    ollamaModels: () => ollamaModels(process.env),
    task,
    has: (c) => !!Bun.which(c),
  });
  const budget = TASK_BUDGET[task];
  const key = answerKey(spec, prompt, budget);
  return {
    ex,
    step,
    rung,
    task,
    prompt,
    spec,
    why,
    budget,
    estimate: estimate(spec, prompt, budget),
    key,
    saved: savedAnswer(answersDir(gitDir(rootDir)), key),
    names: declaredNames(code.map((c) => c.text).join("\n")),
    commit,
  };
}

export type Sent = { text: string; removed: number; usage: Usage; dollars: number | null; fromSaved: boolean; today: number };

/**
 * Sends a prepared question, as cheaply as it can be answered: a saved answer
 * for the same question on the same code is free; otherwise it checks the
 * daily budget, asks, and keeps the answer and what it cost.
 */
export async function send(rootDir: string, p: Prepared, opts: { fresh?: boolean; deps?: Deps } = {}): Promise<Sent> {
  if (p.saved && !opts.fresh) {
    p.commit();
    const day = record({ saved: true });
    return { ...redact(p.saved.text, p.names), usage: NO_USAGE, dollars: 0, fromSaved: true, today: day.dollars };
  }
  const gate = allowed(p.spec, p.estimate.dollars, savedConfig().budget, spentToday());
  if (!gate.ok) throw new Error(gate.why);
  const answer = await complete(p.spec, p.prompt, opts.deps ?? { env: process.env }, p.budget);
  const paid = cost(p.spec, answer.usage);
  p.commit();
  if (answer.text) {
    saveAnswer(answersDir(gitDir(rootDir)), p.key, { text: answer.text, model: showSpec(p.spec), at: new Date().toISOString(), dollars: paid });
  }
  const day = record({ usage: answer.usage, dollars: paid });
  return { ...redact(answer.text, p.names), usage: answer.usage, dollars: paid, fromSaved: false, today: day.dollars };
}

/** One line on what an answer cost: tokens in (how many from the cache), out, dollars, today's total. */
export function costLine(p: Prepared, s: Sent): string {
  if (s.fromSaved) return `Saved answer from ${p.saved?.at.slice(0, 10)}: free. \`--fresh\` asks again.`;
  const u = s.usage;
  const total = u.input + u.cacheRead + u.cacheWrite;
  const cached = u.cacheRead ? ` (${u.cacheRead.toLocaleString()} from the cache)` : "";
  const budget = savedConfig().budget;
  return `${showSpec(p.spec)} · ${total.toLocaleString()} tokens in${cached} · ${u.output.toLocaleString()} out · ${priced(p.spec, s.dollars)} · today ${spent(s.today)}${budget !== undefined ? ` of ${spent(budget)}` : ""}`;
}

async function tutorCommand(rootDir: string, a: Args, task: Task): Promise<number> {
  const exercises = load(rootDir);
  const pos = [...a.positional];
  const id = pos[0] && exercises.some((e) => e.id === pos[0]) ? pos.shift() : undefined;
  const ex = pick(exercises, id);
  const step = pos[0] && ex.steps.some((s) => String(s.n) === pos[0] || s.test === pos[0]) ? pos.shift() : undefined;
  const p = await prepare(rootDir, {
    task,
    id: ex.id,
    step,
    question: pos.join(" "),
    model: flag(a, "model"),
    reset: flag(a, "reset") !== undefined,
  });
  if (flag(a, "show-prompt") !== undefined) {
    console.log(`${bold("System")} ${dim("(cached)")}\n${p.prompt.system}\n\n${bold("Context")} ${dim("(cached)")}\n${p.prompt.context}\n\n${bold("Message")}\n${p.prompt.user}`);
    return 0;
  }
  const est = `${showSpec(p.spec)} (${p.why}) · about ${p.estimate.input.toLocaleString()} tokens in, up to ${p.budget.maxTokens.toLocaleString()} out · ${PLAN[p.spec.provider] ? priced(p.spec, null) : `${dollars(p.estimate.dollars)} at most`}`;
  if (flag(a, "estimate") !== undefined) {
    console.log(p.saved ? `A saved answer covers this: free. ${dim(`(Else: ${est}.)`)}` : est);
    return 0;
  }
  if (!p.saved || flag(a, "fresh") !== undefined) {
    console.error(dim(`Asking ${est}${p.spec.provider === "ollama" ? "" : `. Your code and the lesson go to ${PLAN[p.spec.provider]?.to ?? p.spec.provider}`}…`));
  }
  const s = await send(rootDir, p, { fresh: flag(a, "fresh") !== undefined });
  console.log(`\n${s.text || dim("(The model gave no answer.)")}`);
  if (s.removed) console.error(yellow(`\n${s.removed} code block(s) on the exercise's own code were taken out of the answer.`));
  console.error(dim(`\n${costLine(p, s)}`));
  if (task === "hint" && p.step && p.rung) {
    console.error(
      dim(`Hint ${p.rung} of 3 for ${p.step.n} · ${p.step.test}.${p.rung < 3 ? " `dojo hint` again for the next." : " `--reset` starts this step's hints over."}`),
    );
  }
  return 0;
}

function usageCommand(a: Args): number {
  const log = readLog();
  const days = Object.entries(log.days).sort(([x], [y]) => y.localeCompare(x));
  const budget = savedConfig().budget;
  const month = today().slice(0, 7);
  const monthly = days.filter(([d]) => d.startsWith(month)).reduce((n, [, d]) => n + d.dollars, 0);
  console.log(`${bold("Today")} ${spent(log.days[today()]?.dollars ?? 0)}${budget !== undefined ? ` of ${spent(budget)} a day` : dim(" (no daily budget: `dojo model --budget 0.50` sets one)")}`);
  console.log(`${bold("This month")} ${spent(monthly)}\n`);
  for (const [day, d] of days.slice(0, Number(flag(a, "days") ?? 7))) {
    console.log(
      `  ${day}  ${spent(d.dollars).padStart(9)}  ${String(d.calls).padStart(3)} call(s)  ${d.saved ? green(`${d.saved} saved answer(s), free`) : ""}  ${dim(`${d.input.toLocaleString()} in, ${d.cacheRead.toLocaleString()} cached, ${d.output.toLocaleString()} out`)}`,
    );
  }
  if (!days.length) console.log(dim("  Nothing asked yet."));
  console.log(dim("\nPrices are estimates from list prices; your provider's bill is the record. Local models (Ollama) are free."));
  return 0;
}

async function hookGuard(): Promise<number> {
  let input: HookInput = {};
  try {
    input = JSON.parse((await Bun.stdin.text()) || "{}");
  } catch {
    return 0;
  }
  const rootDir = input.cwd ? (() => {
    const r = Bun.spawnSync({ cmd: ["git", "rev-parse", "--show-toplevel"], cwd: input.cwd, stdout: "pipe" });
    return r.exitCode === 0 ? r.stdout.toString().trim() : root();
  })() : root();
  const why = guard(input, load(rootDir, true), rootDir);
  if (!why) return 0;
  console.error(why);
  return 2;
}

/** `dojo ui`: the TUI, loaded only when asked for, so every other command starts as fast as before. */
async function uiCommand(rootDir: string): Promise<number> {
  let tui: typeof import("./tui");
  try {
    tui = await import("./tui");
  } catch {
    console.error("The TUI needs dojo's dependencies: run `bun install` in dojo's folder. `dojo list` works without them.");
    return 1;
  }
  return tui.runUi({
    load: () => load(rootDir, true),
    tests: (ex) => testsOf(rootDir, ex),
    lesson: (ex) => read(rootDir, ex.lesson),
    section: lessonSection,
    stepStates,
    runTests: (ex, only) => runTestsAsync(rootDir, ex, only),
    prepare: (opts) => prepare(rootDir, opts),
    send: (p, fresh) => send(rootDir, p, { fresh }),
    costLine,
    warmUp: (ex, step) => warmUpFile(rootDir, ex, step),
    local: () => ollamaModels(process.env),
    who: who(),
  });
}

async function main(argv: string[]): Promise<number> {
  // A bare `dojo` in a terminal opens the TUI; piped or in a script, it lists.
  const interactive = Boolean(process.stdout.isTTY && process.stdin.isTTY) && !process.env.CI;
  const [command = interactive ? "ui" : "list", ...rest] = argv;
  const a = parse(rest);
  const rootDir = root();
  switch (command) {
    case "ui":
      return uiCommand(rootDir);
    case "list":
      return list(rootDir);
    case "status":
      return status(rootDir, a);
    case "next":
      return next(rootDir, a);
    case "tasks":
      return tasks(rootDir, a);
    case "play":
      return play(rootDir, a);
    case "new":
      return create(rootDir, a);
    case "unlock":
    case "lock":
    case "done":
      return transition(rootDir, a, command);
    case "ask":
    case "hint":
    case "debug":
    case "review":
      return tutorCommand(rootDir, a, command);
    case "model":
      return modelCommand(a);
    case "usage":
      return usageCommand(a);
    case "sync":
      return syncCommand(rootDir, a);
    case "setup":
      return setupCommand(a);
    case "init":
      return initCommand(rootDir, a);
    case "version":
    case "--version":
    case "-v":
      console.log(`dojo ${VERSION} (${PLUGIN_DIR})`);
      return 0;
    case "brief": {
      try {
        const text = brief(load(rootDir, true), (ex) => quickProgress(rootDir, ex), readmeFor(rootDir));
        if (!text) return 0;
        // Claude Code, Codex and Gemini CLI read hookSpecificOutput; GitHub Copilot a top-level additionalContext.
        console.log(
          !rest.includes("--hook")
            ? text
            : flag(a, "format") === "copilot"
              ? JSON.stringify({ additionalContext: text })
              : JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } }),
        );
      } catch (e) {
        if (!rest.includes("--hook")) throw e;
      }
      return 0;
    }
    case "guard":
      try {
        return await hookGuard();
      } catch {
        return 0;
      }
    case "help":
    case "--help":
    case "-h":
      console.log(readFileSync(import.meta.path, "utf8").split("*/")[0].replace(/^[\s\S]*?\/\*\*\n/, "").replace(/^ \* ?/gm, ""));
      return 0;
    default:
      console.error(`Unknown command "${command}". Commands: ui, list, tasks, status, next, play, new, unlock, lock, done, hint, debug, review, ask, model, usage, setup, version, init, sync. \`dojo help\` says more.`);
      return 1;
  }
}

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
