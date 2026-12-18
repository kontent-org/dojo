/**
 * `dojo` in a terminal: the exercises, their mini-projects and the lesson on
 * one screen, and the tutor a key away, with what it costs shown before
 * anything is sent.
 *
 * Everything that reads files, runs tests or asks a model comes in as
 * `UiDeps`, so the screen can be tested without cargo or a model.
 */
import { Box, Text, render, useApp, useInput, useWindowSize } from "ink";
import React, { useEffect, useMemo, useState } from "react";
import type { Exercise, Prepared, Result, Run, Sent, Step, StepState, StepStatus, TestFn } from "./dojo";
import { allowed, dollars, priced, spent, spentToday } from "./frugal";
import { CLAUDE_FOR, PLAN, type Task, savedConfig, savedModel, showSpec } from "./models";

export type UiDeps = {
  load: () => Exercise[];
  tests: (ex: Exercise) => TestFn[];
  lesson: (ex: Exercise) => string | null;
  section: (lesson: string, test: string) => string | null;
  stepStates: (steps: Step[], tests: TestFn[], results: Map<string, Result> | null) => StepStatus[];
  /** Every test, or with `only` (cargo) just that mini-project's. */
  runTests: (ex: Exercise, only?: string) => Promise<Run>;
  prepare: (opts: { task: Task; id: string; step?: string; question?: string; run: Run }) => Promise<Prepared>;
  send: (p: Prepared, fresh: boolean) => Promise<Sent>;
  costLine: (p: Prepared, s: Sent) => string;
  warmUp: (ex: Exercise, step: Step) => { rel: string; created: boolean };
  /** Whether a local model answers for free. */
  local: () => Promise<string[]>;
  who: string;
};

// ---------------------------------------------------------------- text

const MARK: Record<StepState, [string, string]> = {
  done: ["✓", "green"],
  failing: ["✗", "red"],
  ready: ["↑", "yellow"],
  todo: ["·", "gray"],
  missing: ["?", "red"],
  unknown: ["?", "yellow"],
};

const WORD: Record<StepState, string> = {
  done: "passes",
  failing: "fails",
  ready: "passes: delete its #[ignore]",
  todo: "to do",
  missing: "no test",
  unknown: "didn't run",
};

/** Lines no wider than `width`, broken at spaces where it can. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  const w = Math.max(10, width);
  for (const raw of text.replace(/\t/g, "  ").split("\n")) {
    let line = raw;
    while (line.length > w) {
      let cut = line.lastIndexOf(" ", w);
      if (cut <= w / 3) cut = w;
      out.push(line.slice(0, cut));
      line = line.slice(cut).replace(/^ /, "");
    }
    out.push(line);
  }
  return out;
}

export type Styled = { text: string; color?: string; bold?: boolean; dim?: boolean; parts?: { text: string; code: boolean }[] };

/** A line's text in plain and code parts, backticks taken out; `open` carries a span across a wrapped line. */
function parts(line: string, open: boolean): { parts: { text: string; code: boolean }[]; open: boolean } {
  const out: { text: string; code: boolean }[] = [];
  let code = open;
  for (const [i, piece] of line.split("`").entries()) {
    if (i > 0) code = !code;
    if (piece) out.push({ text: piece, code });
  }
  return { parts: out, open: code };
}

/**
 * Markdown, lightly: headings and bold lines bold, code blocks in cyan, inline
 * code coloured where it starts and ends on one line, `**` markers taken out.
 */
export function styled(markdown: string, width: number): Styled[] {
  const out: Styled[] = [];
  let code = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      code = !code;
      continue;
    }
    if (code) {
      for (const l of wrap(line, width)) out.push({ text: l, color: "cyan" });
      continue;
    }
    const heading = /^#{1,6}\s/.test(line);
    const strong = /^\s*\*\*[^*]+\*\*:?\s*$/.test(line);
    const text = (heading || strong ? line.replace(/^#+\s/, "").replace(/`/g, "") : line).replace(/\*\*([^*]+)\*\*/g, "$1");
    if (heading || strong) {
      for (const l of wrap(text, width)) out.push(heading ? { text: l, bold: true, color: "magenta" } : { text: l, bold: true });
      continue;
    }
    // A span of inline code only counts if it closes in the paragraph line.
    let open = false;
    const closes = (text.match(/`/g)?.length ?? 0) % 2 === 0;
    for (const l of wrap(text, width)) {
      if (!closes || !l.includes("`") && !open) {
        out.push({ text: l });
        continue;
      }
      const p = parts(l, open);
      open = p.open;
      out.push({ text: p.parts.map((x) => x.text).join(""), parts: p.parts });
    }
  }
  return out;
}

/** A line with its `inline code` in cyan. */
function Line({ l }: { l: Styled }) {
  if (!l.parts) {
    return (
      <Text color={l.color} bold={l.bold} dimColor={l.dim} wrap="truncate">
        {l.text || " "}
      </Text>
    );
  }
  return (
    <Text wrap="truncate">
      {l.parts.map((part, i) => (
        <Text key={i} color={part.code ? "cyan" : undefined}>
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

const short = (model: string) =>
  model
    .replace(/^claude-/, "")
    .replace(/-(\d+)-(\d+)$/, " $1.$2")
    .replace(/^./, (c) => c.toUpperCase());

function modelSummary(localModels: string[]): string {
  const saved = savedModel();
  if (process.env.DOJO_MODEL) return `${process.env.DOJO_MODEL} (DOJO_MODEL)`;
  if (saved) return saved;
  if (localModels.length) return `ollama:${localModels[0]} · free`;
  const claude = `${short(CLAUDE_FOR.hint)} hints · ${short(CLAUDE_FOR.debug)} debug`;
  return Bun.which("claude") ? `Claude plan: ${claude}` : claude;
}

// ---------------------------------------------------------------- the app

type Pane = "exercises" | "steps" | "right" | "tutor";
/** What the upper right pane shows. */
type Top = "lesson" | "output";
/** The tutor's pane, under the lesson: only while a hint, a debug, a review or a question is open. */
type Tutor = { kind: "question"; text: string } | { kind: "confirm"; p: Prepared } | { kind: "answer"; p: Prepared; s: Sent };

const TASK_KEYS: Record<string, Task> = { h: "hint", d: "debug", r: "review" };

export function App({ deps }: { deps: UiDeps }) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const exercises = useMemo(() => deps.load(), [deps]);
  const [exIndex, setExIndex] = useState(() => {
    const mine = exercises.findIndex((e) => e.owner === deps.who && e.state !== "done");
    return Math.max(0, mine >= 0 ? mine : exercises.findIndex((e) => e.state !== "done"));
  });
  const [stepIndex, setStepIndex] = useState<number | null>(null);
  const [pane, setPane] = useState<Pane>("steps");
  const [top, setTop] = useState<Top>("lesson");
  const [tutor, setTutor] = useState<Tutor | null>(null);
  const [scroll, setScroll] = useState(0);
  const [tutorScroll, setTutorScroll] = useState(0);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  // What the last run's output covers, per exercise: one mini-project, or every test.
  const [ranWhat, setRanWhat] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; color?: string } | null>(null);
  const [localModels, setLocal] = useState<string[]>([]);
  const [today, setToday] = useState(() => spentToday());

  useEffect(() => {
    deps.local().then(setLocal, () => {});
  }, [deps]);

  const ex: Exercise | undefined = exercises[exIndex];
  const tests = useMemo(() => (ex ? deps.tests(ex) : []), [deps, ex]);
  const lesson = useMemo(() => (ex ? deps.lesson(ex) : null), [deps, ex]);
  const run = ex ? runs[ex.id] : undefined;
  const states = useMemo(() => {
    if (!ex) return [];
    // Before the tests run: a test no longer ignored counts as passing, as `dojo next` reads it.
    const assumed = new Map(tests.filter((t) => t.ignoreLine === null).map((t) => [t.name, "ok" as Result]));
    return deps.stepStates(ex.steps, tests, run ? run.results : assumed);
  }, [deps, ex, tests, run]);
  const current = stepIndex ?? Math.max(0, states.findIndex((s) => s.state !== "done"));
  const step = states[current];

  // Layout: the exercises only when there is a choice, the steps, then the reading pane.
  const showExercises = exercises.length > 1;
  const exWidth = showExercises ? Math.min(28, Math.max(18, Math.floor(columns * 0.2))) : 0;
  const stepWidth = Math.min(40, Math.max(26, Math.floor(columns * 0.3)));
  const rightWidth = Math.max(20, columns - exWidth - stepWidth);
  const height = Math.max(6, rows - 4);
  // With the tutor open, the lesson keeps the upper part of the right column and the tutor takes the rest.
  const topHeight = tutor ? Math.max(6, Math.floor(height * 0.45)) : height;
  const tutorHeight = height - topHeight;
  // Inside the borders, under each pane's title.
  const inner = height - 3;
  const topInner = topHeight - 3;
  const tutorInner = Math.max(1, tutorHeight - 3);

  const body: Styled[] = useMemo(() => {
    const w = rightWidth - 4;
    if (!ex) return [];
    switch (top) {
      case "lesson": {
        const section = lesson && step ? deps.section(lesson, step.test) : null;
        if (section) return styled(section, w);
        if (lesson && !step) return styled(lesson, w);
        return [{ text: "The lesson has no section for this test. Read the test: it is the specification.", dim: true }];
      }
      case "output": {
        if (!run) return [{ text: "The tests haven't run. t runs them.", dim: true }];
        const text = run.errors ?? run.output.trim();
        return wrap(text.split("\n").slice(-400).join("\n"), w).map((t) => ({ text: t }));
      }
    }
  }, [deps, ex, top, lesson, step, run, rightWidth]);

  const tutorBody: Styled[] = useMemo(() => {
    const w = rightWidth - 4;
    if (!ex || !tutor) return [];
    const right = tutor;
    switch (right.kind) {
      case "question":
        return [
          ...wrap(`Ask about ${step ? `${step.n} · ${step.test}` : ex.title}. The tutor explains; it doesn't write the code.`, w).map((t) => ({ text: t, dim: true })),
          { text: "" },
          ...wrap(`${right.text}█`, w).map((t) => ({ text: t })),
          { text: "" },
          { text: "enter asks · esc cancels", dim: true },
        ];
      case "confirm": {
        const { p } = right;
        const gate = allowed(p.spec, p.estimate.dollars, savedConfig().budget, spentToday());
        const lines: Styled[] = [];
        const add = (text: string, s: Omit<Styled, "text"> = {}) => lines.push(...wrap(text, w).map((t) => ({ text: t, ...s })));
        add(`${p.task[0].toUpperCase()}${p.task.slice(1)}${p.rung ? `, rung ${p.rung} of 3,` : ""} on ${p.step ? `${p.step.n} · ${p.step.test}` : p.ex.title}`, { bold: true });
        add("");
        // Past the budget, that comes first: the pane may be too short to show everything.
        if (!gate.ok && !p.saved) {
          add(gate.why ?? "", { color: "red" });
          add("");
        }
        if (p.saved) {
          add(`A saved answer covers this (${p.saved.at.slice(0, 10)}): free.`, { color: "green" });
          add("");
        }
        add(`Model   ${showSpec(p.spec)}`);
        add(`        ${p.why}`, { dim: true });
        add(`Sends   about ${p.estimate.input.toLocaleString()} tokens; the answer is capped at ${p.budget.maxTokens.toLocaleString()}`);
        add(`Costs   ${PLAN[p.spec.provider] ? priced(p.spec, null) : `${dollars(p.estimate.dollars)}${p.estimate.dollars ? " at most" : ""}`}${p.saved ? " if asked again" : ""}`, {
          color: p.estimate.dollars ? undefined : "green",
        });
        const budget = savedConfig().budget;
        add(`Today   ${spent(today)}${budget !== undefined ? ` of ${spent(budget)}` : ""}`, { dim: true });
        if (p.spec.provider !== "ollama") add(`Your code and the lesson go to ${PLAN[p.spec.provider]?.to ?? p.spec.provider}.`, { dim: true });
        add("");
        add(p.saved ? "enter shows it · f asks again · esc closes" : gate.ok ? "enter asks · esc closes" : "esc closes", { dim: true });
        return lines;
      }
      case "answer": {
        const { p, s } = right;
        const lines = styled(s.text || "(The model gave no answer.)", w);
        lines.push({ text: "" });
        if (s.removed) lines.push(...wrap(`${s.removed} code block(s) on the exercise's own code were taken out.`, w).map((t) => ({ text: t, color: "yellow" })));
        lines.push(...wrap(deps.costLine(p, s), w).map((t) => ({ text: t, dim: true })));
        if (p.task === "hint" && p.rung && p.rung < 3) lines.push({ text: "h for the next hint", dim: true });
        return lines;
      }
    }
  }, [deps, ex, tutor, step, rightWidth, today]);

  const maxScroll = Math.max(0, body.length - topInner);
  const maxTutorScroll = Math.max(0, tutorBody.length - tutorInner);
  useEffect(() => setScroll(0), [top, step?.test, ex?.id]);
  useEffect(() => setTutorScroll(0), [tutor?.kind, tutor && "p" in tutor ? tutor.p : null]);

  /** Opens the tutor's pane under the lesson, or changes what it shows. */
  const open = (next: Tutor) => {
    setTutor(next);
    setPane("tutor");
  };
  const close = () => {
    setTutor(null);
    setPane((p) => (p === "tutor" ? "steps" : p));
  };
  const showTop = (next: Top) => {
    setTop(next);
    setPane("right");
  };

  /**
   * Runs the tests: with `one`, just that mini-project's (cargo), its result merged
   * into what the earlier runs found; without, every test.
   */
  async function runNow(target: Exercise, one?: Step): Promise<Run> {
    const single = one && target.tests.runner === "cargo" ? one : undefined;
    setBusy(single ? `Testing ${single.n} · ${single.test}…` : "Running every test…");
    try {
      const r = await deps.runTests(target, single?.test);
      const prev = runs[target.id];
      const merged: Run = single && !r.errors && r.results && prev?.results ? { ...r, results: new Map([...prev.results, ...r.results]) } : r;
      setRuns((all) => ({ ...all, [target.id]: merged }));
      setRanWhat((all) => ({ ...all, [target.id]: single ? `${single.n} · ${single.test}` : "every test" }));
      const s = deps.stepStates(target.steps, deps.tests(target), merged.results);
      const count = (st: StepState) => s.filter((x) => x.state === st).length;
      const mine = single && s.find((x) => x.test === single.test);
      setNote(
        r.errors
          ? { text: `It doesn't compile, so no test can run${single ? ", this one included" : ""}: o shows where.`, color: "red" }
          : mine
            ? {
                text: `${mine.n} · ${mine.test}: ${WORD[mine.state]}${
                  r.setAside?.length
                    ? ` · ran with ${r.setAside.map((a) => a.name).join(", ")} set aside: it doesn't compile yet · o shows why`
                    : mine.state === "failing"
                      ? " · o shows why"
                      : ""
                }`,
                color: mine.state === "failing" || mine.state === "missing" ? "red" : mine.state === "done" || mine.state === "ready" ? "green" : "yellow",
              }
            : target.tests.runner !== "cargo"
              ? r.ok
                ? { text: "The tests pass.", color: "green" }
                : { text: "The tests fail: o shows the output.", color: "red" }
              : {
                  text: `${count("done")} of ${s.length} pass${count("failing") ? ` · ${count("failing")} fail` : ""}${count("ready") ? ` · ${count("ready")} ready to un-ignore` : ""}`,
                  color: count("failing") ? "yellow" : "green",
                },
      );
      return merged;
    } finally {
      setBusy(null);
    }
  }

  async function ask(task: Task, question?: string) {
    if (!ex) return;
    try {
      // Always the highlighted mini-project: its test runs first if nothing has run yet.
      const on = step;
      const r = run ?? (await runNow(ex, on));
      setBusy("Getting it ready…");
      const p = await deps.prepare({ task, id: ex.id, step: on ? String(on.n) : undefined, question, run: r });
      open({ kind: "confirm", p });
    } catch (e) {
      setNote({ text: (e as Error).message, color: "red" });
    } finally {
      setBusy(null);
    }
  }

  async function sendIt(p: Prepared, fresh: boolean) {
    setBusy(p.saved && !fresh ? "Reading the saved answer…" : `Asking ${showSpec(p.spec)}…`);
    try {
      const s = await deps.send(p, fresh);
      setToday(s.today);
      open({ kind: "answer", p, s });
      setNote(null);
    } catch (e) {
      setNote({ text: (e as Error).message, color: "red" });
    } finally {
      setBusy(null);
    }
  }

  useInput((input, key) => {
    if (busy) return;
    // Typing a question takes every key.
    if (tutor?.kind === "question") {
      if (key.escape) return close();
      if (key.return) return void (tutor.text.trim() && ask("ask", tutor.text.trim()));
      const edit = (f: (t: string) => string) => setTutor((t) => (t?.kind === "question" ? { ...t, text: f(t.text) } : t));
      if (key.backspace || key.delete) return edit((t) => t.slice(0, -1));
      if (input && !key.ctrl && !key.meta) return edit((t) => t + input.replace(/[\r\n]+/g, " "));
      return;
    }
    if (tutor?.kind === "confirm") {
      const { p } = tutor;
      if (key.escape) return close();
      if (key.return) {
        const gate = allowed(p.spec, p.estimate.dollars, savedConfig().budget, spentToday());
        if (p.saved || gate.ok) return void sendIt(p, false);
        return;
      }
      if (input === "f" && p.saved) return void sendIt(p, true);
    }
    if (input === "q") return exit();
    // esc closes what is open, one thing at a time: the tutor, then the test output, then dojo.
    if (key.escape) return tutor ? close() : top === "output" ? showTop("lesson") : exit();
    if (key.tab) {
      const order: Pane[] = [...(showExercises ? (["exercises"] as Pane[]) : []), "steps", "right", ...(tutor ? (["tutor"] as Pane[]) : [])];
      return setPane(order[(order.indexOf(pane) + (key.shift ? order.length - 1 : 1)) % order.length]);
    }
    const down = key.downArrow || input === "j";
    const up = key.upArrow || input === "k";
    if (down || up) {
      const d = down ? 1 : -1;
      if (pane === "exercises") {
        setExIndex((i) => Math.min(exercises.length - 1, Math.max(0, i + d)));
        setStepIndex(null);
        setTop("lesson");
        setTutor(null);
      } else if (pane === "steps") {
        setStepIndex(Math.min(states.length - 1, Math.max(0, current + d)));
        // The tutor's answer was about the mini-project left behind.
        setTutor(null);
      } else if (pane === "tutor") setTutorScroll((s) => Math.min(maxTutorScroll, Math.max(0, s + d)));
      else setScroll((s) => Math.min(maxScroll, Math.max(0, s + d)));
      return;
    }
    // Page through the tutor's answer when it is open and chosen, else the lesson.
    const paging = pane === "tutor" && tutor;
    if (key.pageDown || input === " ")
      return paging ? setTutorScroll((s) => Math.min(maxTutorScroll, s + tutorInner - 1)) : setScroll((s) => Math.min(maxScroll, s + topInner - 1));
    if (key.pageUp) return paging ? setTutorScroll((s) => Math.max(0, s - tutorInner + 1)) : setScroll((s) => Math.max(0, s - topInner + 1));
    if (!ex) return;
    // Every key below acts on the highlighted mini-project: pin it, so a run can't move it.
    if ("thdrap".includes(input) && stepIndex === null && states.length) setStepIndex(current);
    const failed = (e: unknown) => setNote({ text: (e as Error).message, color: "red" });
    if (input === "t") return void runNow(ex, step).catch(failed);
    if (input === "T") return void runNow(ex).catch(failed);
    if (input === "o") return showTop("output");
    if (input === "l") return showTop("lesson");
    if (input === "a") return open({ kind: "question", text: "" });
    if (TASK_KEYS[input]) return void ask(TASK_KEYS[input]);
    if (input === "p" && step) {
      if (ex.tests.runner !== "cargo") return setNote({ text: "Warm-up files are made for Rust exercises.", color: "yellow" });
      const w = deps.warmUp(ex, step);
      return setNote({ text: `${w.created ? "Wrote" : "Open"} ${w.rel} in your editor. Run it: dojo play ${ex.id} ${step.n} --run`, color: "cyan" });
    }
  });

  if (!ex) {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>dojo</Text>
        <Text>No exercises in this repo. `dojo new` starts one.</Text>
      </Box>
    );
  }

  const budget = savedConfig().budget;
  const title = (text: string, on: boolean) => (
    <Text bold={on} color={on ? "magenta" : "gray"} wrap="truncate">
      {` ${text} `}
    </Text>
  );
  const topTitle = top === "lesson" ? "Lesson" : `Test output${ranWhat[ex.id] ? ` · ${ranWhat[ex.id]}` : ""}`;
  const tutorTitle = !tutor
    ? ""
    : tutor.kind === "question"
      ? "Ask the tutor"
      : tutor.kind === "confirm"
        ? "Before it's sent"
        : `${tutor.p.task[0].toUpperCase()}${tutor.p.task.slice(1)}${tutor.p.rung ? ` ${tutor.p.rung} of 3` : ""} · ${tutor.s.fromSaved ? "saved" : short(tutor.p.spec.model)}`;
  const visible = body.slice(scroll, scroll + topInner);
  const tutorVisible = tutorBody.slice(tutorScroll, tutorScroll + tutorInner);
  const keys: [string, string][] =
    tutor?.kind === "question"
      ? [["enter", "ask"], ["esc", "cancel"]]
      : tutor?.kind === "confirm"
        ? [["enter", tutor.p.saved ? "show" : "ask"], ...(tutor.p.saved ? ([["f", "ask again"]] as [string, string][]) : []), ["esc", "close"]]
        : [
            ...(tutor ? ([["esc", "close tutor"]] as [string, string][]) : []),
            ["t", "test this"],
            ["T", "test all"],
            ["h", "hint"],
            ["d", "debug"],
            ["r", "review"],
            ["a", "ask"],
            ["p", "warm-up"],
            ["o", "output"],
            ["tab", "pane"],
            ["q", "quit"],
          ];

  return (
    <Box flexDirection="column" width={columns}>
      <Box justifyContent="space-between" paddingX={1} gap={2} height={1}>
        <Text wrap="truncate">
          <Text bold color="magenta">
            dojo
          </Text>
          <Text>{`  ${ex.title}`}</Text>
          <Text color="gray">{` · ${ex.owner}${ex.state === "active" ? "" : ` · ${ex.state}`}`}</Text>
        </Text>
        <Text color="gray" wrap="truncate">
          {modelSummary(localModels)} · today {spent(today)}
          {budget !== undefined ? ` of ${spent(budget)}` : ""}
        </Text>
      </Box>
      <Box height={height}>
        {showExercises && (
          <Box flexDirection="column" width={exWidth} borderStyle="round" borderColor={pane === "exercises" ? "magenta" : "gray"}>
            {title("Exercises", pane === "exercises")}
            {exercises.slice(Math.max(0, exIndex - (inner - 1)), Math.max(0, exIndex - (inner - 1)) + inner).map((e) => {
              const i = exercises.indexOf(e);
              return (
              <Text key={e.id} inverse={i === exIndex && pane === "exercises"} color={e.state === "done" ? "gray" : undefined} wrap="truncate">
                {`${i === exIndex ? "›" : " "} ${e.id}`}
              </Text>
              );
            })}
          </Box>
        )}
        <Box flexDirection="column" width={stepWidth} borderStyle="round" borderColor={pane === "steps" ? "magenta" : "gray"}>
          {title(run ? "Mini-projects" : "Mini-projects · not run", pane === "steps")}
          {states.length === 0 && (
            <Text color="gray" wrap="wrap">
              {run ? (run.ok ? "The tests pass." : "The tests fail.") : "One set of tests. t runs them."}
            </Text>
          )}
          {states.slice(Math.max(0, current - (inner - 1)), Math.max(0, current - (inner - 1)) + inner).map((s) => {
            const [mark, color] = MARK[s.state];
            const on = s.test === step?.test;
            return (
              <Text key={s.test} inverse={on && pane === "steps"} wrap="truncate">
                <Text color={color}>{mark}</Text>
                <Text bold={on}>{` ${String(s.n).padStart(2)} ${s.test}`}</Text>
                {on && <Text color="gray">{`  ${WORD[s.state]}`}</Text>}
              </Text>
            );
          })}
        </Box>
        <Box flexDirection="column" width={rightWidth}>
          <Box flexDirection="column" height={topHeight} borderStyle="round" borderColor={pane === "right" ? "magenta" : "gray"} paddingX={1}>
            <Box justifyContent="space-between" height={1}>
              <Text wrap="truncate">{title(topTitle, pane === "right")}</Text>
              {maxScroll > 0 && <Text color="gray">{`${Math.round((scroll / maxScroll) * 100)}%`}</Text>}
            </Box>
            {visible.map((l, i) => (
              <Line key={i} l={l} />
            ))}
          </Box>
          {tutor && (
            <Box flexDirection="column" height={tutorHeight} borderStyle="round" borderColor={pane === "tutor" ? "magenta" : "gray"} paddingX={1}>
              <Box justifyContent="space-between" height={1}>
                <Text wrap="truncate">{title(tutorTitle, pane === "tutor")}</Text>
                {maxTutorScroll > 0 && <Text color="gray">{`${Math.round((tutorScroll / maxTutorScroll) * 100)}%`}</Text>}
              </Box>
              {tutorVisible.map((l, i) => (
                <Line key={i} l={l} />
              ))}
            </Box>
          )}
        </Box>
      </Box>
      <Box paddingX={1}>
        {busy ? (
          <Text color="yellow">{busy}</Text>
        ) : note ? (
          <Text color={note.color} wrap="truncate">
            {note.text}
          </Text>
        ) : (
          <Text color="gray">{step ? `${step.n} · ${step.test}: ${WORD[step.state]}` : " "}</Text>
        )}
      </Box>
      <Box paddingX={1} gap={2}>
        {keys.map(([k, what]) => (
          <Text key={k}>
            <Text bold color="magenta">
              {k}
            </Text>
            <Text color="gray">{` ${what}`}</Text>
          </Text>
        ))}
      </Box>
    </Box>
  );
}

/** Opens the TUI and waits until it is closed. */
export async function runUi(deps: UiDeps): Promise<number> {
  const app = render(<App deps={deps} />, { alternateScreen: true, exitOnCtrlC: true });
  await app.waitUntilExit();
  return 0;
}
