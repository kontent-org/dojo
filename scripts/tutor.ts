/**
 * Asking a model to tutor, from the CLI: the prompt, built from the same skill
 * files the agents read, and a last check on the answer, so no model hands
 * over the reserved code, whatever its training.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Prompt, Task } from "./models";

export type { Task };

/** A skill's body without its frontmatter. */
export const skillBody = (text: string) => text.replace(/^---\n[\s\S]*?\n---\n/, "").trim();

/**
 * A skill as any agent reads it: `/dojo:hint` becomes the `dojo-hint` skill,
 * `$ARGUMENTS` their request. Used for the CLI's prompts and the copies other
 * agents load (agents.ts).
 */
export const neutral = (body: string) =>
  body
    .replace(/^# \/dojo:([a-z-]+)/m, "# dojo-$1")
    .replace(/`\/dojo:([a-z-]+)`/g, "the `dojo-$1` skill")
    .replace(/\/dojo:([a-z-]+)/g, "the dojo-$1 skill")
    .replace(/the `tutor` skill/g, "the `dojo-tutor` skill")
    .replace(/\$ARGUMENTS/g, "(their request)");

/** The source of a Rust test function, from its `fn` line to its closing brace. */
export function functionSource(source: string, line: number): string {
  const lines = source.split("\n");
  const out: string[] = [];
  let depth = 0;
  let opened = false;
  for (let i = line - 1; i < lines.length; i++) {
    out.push(lines[i]);
    for (const ch of lines[i]) {
      if (ch === "{") {
        depth++;
        opened = true;
      } else if (ch === "}") depth--;
    }
    if (opened && depth <= 0) break;
  }
  return out.join("\n");
}

export const numbered = (text: string) =>
  text
    .split("\n")
    .map((l, i) => `${String(i + 1).padStart(4)}  ${l}`)
    .join("\n");

/**
 * The names a reserved file declares (types, functions, constants, and the
 * types it implements on). An answer's code block that uses one is code on the
 * exercise's own types: the answer, not an example.
 */
export function declaredNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(
    /\b(?:enum|struct|fn|const|static|type|trait|impl|class|def|function|interface)\s+(?:<[^>]*>\s*)?([A-Za-z_]\w{3,})/g,
  )) {
    names.add(m[1]);
  }
  for (const n of ["main", "test", "self", "Self", "None", "Some", "self", "new", "from", "into"]) names.delete(n);
  return [...names];
}

export const REDACTED =
  "[A code block on the exercise's own code was taken out: dojo gives ideas and examples, not the answer. Ask for an example on something else.]";

/**
 * Takes out fenced code blocks that are code on the exercise's own names: one
 * of its types or constants (`Issue`, `MIN_MS`), or two of its functions.
 * A lone `status` or `reason` is an ordinary word, so it alone doesn't count.
 * Inline `code` is kept, so a model can still point at a line.
 */
export function redact(answer: string, names: string[]): { text: string; removed: number } {
  if (!names.length) return { text: answer, removed: 0 };
  const strong = names.filter((n) => /^[A-Z]/.test(n));
  const weak = names.filter((n) => !/^[A-Z]/.test(n));
  const has = (block: string, n: string) => new RegExp(`\\b${n}\\b`).test(block);
  let removed = 0;
  const text = answer.replace(/```[^\n]*\n[\s\S]*?```/g, (block) => {
    const ours = strong.some((n) => has(block, n)) || weak.filter((n) => has(block, n)).length >= 2;
    if (!ours) return block;
    removed++;
    return REDACTED;
  });
  return { text, removed };
}

// ---------------------------------------------------------------- hint rungs

export type Rungs = Record<string, Record<string, number>>;

/** Hints given, per exercise and step, kept in .git so each person has their own. */
export const rungsFile = (gitDir: string) => join(gitDir, "dojo", "hints.json");

export function readRungs(file: string): Rungs {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/** The next rung for a step (1, 2 or 3, then 3 again), and the rungs with it counted. */
export function nextRung(rungs: Rungs, id: string, step: string): { rung: number; rungs: Rungs } {
  const given = rungs[id]?.[step] ?? 0;
  const rung = Math.min(given + 1, 3);
  return { rung, rungs: { ...rungs, [id]: { ...rungs[id], [step]: rung } } };
}

export function writeRungs(file: string, rungs: Rungs): void {
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(rungs, null, 2)}\n`);
}

// ---------------------------------------------------------------- the prompt

export type Context = {
  exercise: { id: string; title: string; owner: string; reserved: string[] };
  step?: { n: number; test: string; state?: string };
  rung?: number;
  test?: string;
  lesson?: string;
  code: { path: string; text: string }[];
  results?: string;
  question?: string;
};

const TASK_SKILL: Record<Task, string | null> = { ask: null, hint: "hint", debug: "debug", review: "review" };

/**
 * The system prompt is the tutor's rules and the task's skill, as the agents
 * read them. The message carries what those skills would have run or read.
 *
 * Ordered to be cached: the system prompt is the same for every hint, and the
 * context (the step, its test and its lesson) for every hint on one step, so
 * Claude reads both from its cache after the first. What changes (the code,
 * the results, the rung, the question) comes last.
 */
export function buildPrompt(task: Task, ctx: Context, skills: (name: string) => string): Prompt {
  const parts = [
    "You are a patient programming tutor. A person is writing the code below themselves, to learn it. You never write that code for them, not even one line of it, in any language: no corrected version, no snippet that would only need pasting. You teach so they can write it.",
    "You cannot run commands or open files. Where the instructions below say to run `dojo …` or to read a file, its output or its text is already in the message, under a heading.",
    "Answer in Markdown, briefly: one idea per answer, then stop. Use small examples about unrelated things (fruit, weather, a shop), and check they would compile.",
    neutral(skillBody(skills("tutor"))),
  ];
  const own = TASK_SKILL[task];
  if (own) parts.push(neutral(skillBody(skills(own))));

  const context = [
    `# Exercise: ${ctx.exercise.title} (${ctx.exercise.id})`,
    `${ctx.exercise.owner} is writing: ${ctx.exercise.reserved.join(", ")}`,
  ];
  if (ctx.step) context.push("", `# Step ${ctx.step.n} · ${ctx.step.test}`);
  if (ctx.test) context.push("", "## The test", "```", ctx.test, "```");
  if (ctx.lesson) context.push("", "## The lesson's section", ctx.lesson);

  const user: string[] = [];
  if (ctx.step?.state) user.push(`This step is: ${ctx.step.state}.`);
  for (const c of ctx.code) user.push("", `## Their code: ${c.path} (with line numbers)`, "```", numbered(c.text), "```");
  if (ctx.results) user.push("", "## `dojo status`", "```", ctx.results, "```");
  if (task === "hint" && ctx.rung) {
    user.push(
      "",
      `This is hint rung ${ctx.rung} for this step: give rung ${ctx.rung} only${ctx.rung === 3 ? ". If they still need more after this one, offer to explain the idea another way, or say they can unlock the exercise" : ""}.`,
    );
  }
  user.push("", "## They ask", ctx.question?.trim() || defaultQuestion(task));
  return { system: parts.join("\n\n"), context: context.join("\n"), user: user.join("\n").trim() };
}

const defaultQuestion = (task: Task) =>
  ({
    ask: "Where am I, and what should I learn next?",
    hint: "I'm stuck on this step. A hint, please.",
    debug: "Why does it fail?",
    review: "Review what I've written.",
  })[task];
