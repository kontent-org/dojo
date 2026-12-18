import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "ink-testing-library";
import React from "react";
import type { Exercise, Prepared, Run, Sent } from "./dojo";
import { lessonSection, stepStates } from "./dojo";
import { TASK_BUDGET, saveConfig } from "./models";
import { App, type UiDeps, styled, wrap } from "./tui";

let before: string | undefined;
beforeAll(() => {
  before = process.env.DOJO_CONFIG_DIR;
  process.env.DOJO_CONFIG_DIR = mkdtempSync(join(tmpdir(), "dojo-tui-"));
});
afterAll(() => {
  if (before === undefined) delete process.env.DOJO_CONFIG_DIR;
  else process.env.DOJO_CONFIG_DIR = before;
});

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const ENTER = "\r";
const ESC = "\u001B";

const EX: Exercise = {
  id: "fruit",
  title: "The fruit shop",
  owner: "ana",
  state: "active",
  lesson: "docs/fruit.md",
  reserved: ["src/shop.rs"],
  tests: { runner: "cargo", file: "tests/shop.rs", run: ["cargo", "test"] },
  steps: [
    { n: 1, test: "prices_add_up" },
    { n: 2, test: "an_empty_basket_is_free" },
    { n: 3, test: "discounts_round_down" },
  ],
  history: [],
};
const LESSON = [
  "# The fruit shop",
  "### 1 · `prices_add_up`",
  "Add them.",
  "### 2 · `an_empty_basket_is_free`",
  "**Learn first**",
  "What `Option` is for.",
  "```rust",
  "let x = 1;",
  "```",
  "### 3 · `discounts_round_down`",
  "Round down.",
].join("\n");

const RUN: Run = {
  results: new Map([
    ["prices_add_up", "ok"],
    ["an_empty_basket_is_free", "failed"],
    ["discounts_round_down", "ignored"],
  ]),
  output: "test result: FAILED",
  ok: false,
  errors: null,
};

function prepared(over: Partial<Prepared> = {}): Prepared {
  return {
    ex: EX,
    step: EX.steps[1],
    rung: 1,
    task: "hint",
    prompt: { system: "s", context: "c", user: "u" },
    spec: { provider: "anthropic", model: "claude-haiku-5-5" },
    why: "dojo's Claude for a hint",
    budget: TASK_BUDGET.hint,
    estimate: { input: 4500, output: 750, dollars: 0.0008 },
    key: "k",
    saved: null,
    names: [],
    commit: () => {},
    ...over,
  };
}

function setup(over: Partial<UiDeps> = {}) {
  const calls = { runs: 0, only: [] as (string | undefined)[], prepare: [] as unknown[], send: [] as boolean[] };
  const answer: Sent = { text: "Think about what **nothing** costs.", removed: 0, usage: { input: 300, output: 40, cacheRead: 4000, cacheWrite: 0 }, dollars: 0.0001, fromSaved: false, today: 0.0001 };
  const deps: UiDeps = {
    load: () => [EX],
    tests: () => [
      { name: "prices_add_up", line: 3, ignoreLine: null },
      { name: "an_empty_basket_is_free", line: 8, ignoreLine: null },
      { name: "discounts_round_down", line: 13, ignoreLine: 12 },
    ],
    lesson: () => LESSON,
    section: lessonSection,
    stepStates,
    runTests: async (_ex, only) => {
      calls.runs++;
      calls.only.push(only);
      if (!only || !RUN.results) return RUN;
      return { ...RUN, results: new Map([...RUN.results].filter(([name]) => name.includes(only))) };
    },
    prepare: async (o) => {
      calls.prepare.push(o);
      return prepared({ task: o.task, rung: o.task === "hint" ? 1 : undefined });
    },
    send: async (_p, fresh) => {
      calls.send.push(fresh);
      return answer;
    },
    costLine: () => "anthropic:claude-haiku-5-5 · 4,300 tokens in (4,000 from the cache) · $0.0001",
    warmUp: () => ({ rel: "sandbox/fruit/02-an_empty_basket_is_free.rs", created: true }),
    local: async () => [],
    who: "ana",
    ...over,
  };
  const app = render(<App deps={deps} />);
  return { app, calls, frame: () => app.lastFrame() ?? "" };
}

describe("text", () => {
  test("wrap breaks at spaces, and a long word where it must", () => {
    expect(wrap("one two three four five", 10)).toEqual(["one two", "three four", "five"]);
    expect(wrap("abcdefghijklmnop", 10)).toEqual(["abcdefghij", "klmnop"]);
  });

  test("inline code split by wrapping stays code on both lines", () => {
    const [a, b, c] = styled("call `pub fn reason(self)` here", 16);
    expect(a.parts).toEqual([{ text: "call ", code: false }, { text: "pub fn", code: true }]);
    expect(b.parts).toEqual([{ text: "reason(self)", code: true }]);
    expect(c).toEqual({ text: "here" });
  });

  test("styled: headings bold, bold lines bold without their stars, code blocks cyan", () => {
    const lines = styled("## 2 · `x`\n**Learn first**\nsee `y`\n```\nlet a = 1;\n```", 40);
    expect(lines[0]).toMatchObject({ text: "2 · x", bold: true });
    expect(lines[1]).toMatchObject({ text: "Learn first", bold: true });
    expect(lines[2]).toMatchObject({ text: "see y", parts: [{ text: "see ", code: false }, { text: "y", code: true }] });
    expect(lines[3]).toMatchObject({ text: "let a = 1;", color: "cyan" });
    expect(lines).toHaveLength(4);
  });
});

describe("the TUI", () => {
  test("opens on the first mini-project not done, with its lesson, before anything runs", async () => {
    const { app, frame, calls } = setup();
    await tick();
    expect(frame()).toContain("Mini-projects · not run");
    expect(frame()).toContain("discounts_round_down");
    // Un-ignored tests count as done until they run, so 3 is next.
    expect(frame()).toContain("Round down.");
    expect(calls.runs).toBe(0);
    app.unmount();
  });

  test("T runs every test and the list shows what passed and what failed", async () => {
    const { app, frame, calls } = setup();
    await tick();
    app.stdin.write("T");
    await tick();
    expect(calls.only).toEqual([undefined]);
    expect(frame()).toContain("1 of 3 pass · 1 fail");
    expect(frame()).toContain("✗");
    // Not pinned by T: the highlight follows the first mini-project not done.
    expect(frame()).toContain("Learn first");
    expect(frame()).not.toContain("**Learn first**");
    app.unmount();
  });

  test("t tests only the highlighted mini-project, and the highlight stays where it is", async () => {
    const { app, frame, calls } = setup();
    await tick();
    app.stdin.write("k");
    await tick();
    app.stdin.write("k");
    await tick();
    app.stdin.write("t");
    await tick();
    expect(calls.only).toEqual(["prices_add_up"]);
    expect(frame()).toContain("1 · prices_add_up: passes");
    expect(frame()).toContain("Add them.");
    app.stdin.write("j");
    await tick();
    app.stdin.write("t");
    await tick();
    expect(calls.only).toEqual(["prices_add_up", "an_empty_basket_is_free"]);
    expect(frame()).toContain("2 · an_empty_basket_is_free: fails · o shows why");
    // Both results are kept: 1 still passes.
    expect(frame()).toContain("✓");
    app.stdin.write("o");
    await tick();
    expect(frame()).toContain("Test output · 2 · an_empty_basket_is_free");
    app.unmount();
  });

  test("a test run with code set aside says what was set aside", async () => {
    const { app, frame } = setup({
      runTests: async (_ex, only) => ({
        ...RUN,
        results: new Map([[only ?? "", "ok"]]),
        setAside: [{ name: "reason", file: "src/shop.rs", line: 9 }],
      }),
    });
    await tick();
    app.stdin.write("k");
    await tick();
    app.stdin.write("t");
    await tick();
    expect(frame()).toContain("2 · an_empty_basket_is_free: passes · ran with reason set aside");
    app.unmount();
  });

  test("when it can't compile even so, it says no test can run, this one included", async () => {
    const { app, frame } = setup({ runTests: async () => ({ results: null, output: "error[E0308]", ok: false, errors: "error[E0308]" }) });
    await tick();
    app.stdin.write("t");
    await tick();
    expect(frame()).toContain("It doesn't compile, so no test can run, this one included");
    app.unmount();
  });

  test("a hint shows its model and cost first, and is sent only on enter", async () => {
    const { app, frame, calls } = setup();
    await tick();
    app.stdin.write("k");
    await tick();
    app.stdin.write("h");
    await tick(60);
    // The highlighted mini-project's test runs, and the hint is for it.
    expect(calls.only).toEqual(["an_empty_basket_is_free"]);
    expect(calls.prepare[0]).toMatchObject({ task: "hint", id: "fruit", step: "2" });
    expect(frame()).toContain("Before it's sent");
    expect(frame()).toContain("anthropic:claude-haiku-5-5");
    expect(frame()).toContain("$0.0008 at most");
    expect(calls.send).toEqual([]);
    app.stdin.write(ENTER);
    await tick(60);
    expect(calls.send).toEqual([false]);
    expect(frame()).toContain("Think about what nothing costs.");
    expect(frame()).toContain("(4,000 from the");
    app.stdin.write(ESC);
    await tick();
    expect(frame()).toContain("Lesson");
    app.unmount();
  });

  test("the tutor opens under the lesson, which stays; esc closes it", async () => {
    const { app, frame } = setup();
    await tick();
    app.stdin.write("h");
    await tick(60);
    // Both panes at once: the lesson above, the tutor below.
    expect(frame()).toContain("Lesson");
    expect(frame()).toContain("Round down.");
    expect(frame()).toContain("Before it's sent");
    expect(frame().indexOf("Lesson")).toBeLessThan(frame().indexOf("Before it's sent"));
    app.stdin.write(ENTER);
    await tick(60);
    expect(frame()).toContain("Think about what nothing costs.");
    expect(frame()).toContain("Round down.");
    app.stdin.write(ESC);
    await tick();
    expect(frame()).not.toContain("Think about what nothing costs.");
    expect(frame()).toContain("Round down.");
    app.unmount();
  });

  test("without h, d, r or a there is no tutor pane", async () => {
    const { app, frame } = setup();
    await tick();
    expect(frame()).not.toContain("Before it's sent");
    expect(frame()).not.toContain("Ask the tutor");
    app.unmount();
  });

  test("a saved answer is free to show, and f asks again", async () => {
    const saved = { text: "Old.", model: "anthropic:claude-haiku-5-5", at: "2026-12-18T00:00:00Z", dollars: 0.0003 };
    const { app, frame, calls } = setup({ prepare: async () => prepared({ saved }) });
    await tick();
    app.stdin.write("h");
    await tick(60);
    expect(frame()).toContain("A saved answer covers this");
    app.stdin.write("f");
    await tick(60);
    expect(calls.send).toEqual([true]);
    app.unmount();
  });

  test("past the daily budget, enter sends nothing and says why", async () => {
    saveConfig({ budget: 0 });
    try {
      const { app, frame, calls } = setup({
        prepare: async () => prepared({ spec: { provider: "anthropic", model: "claude-opus-5-5" }, estimate: { input: 9000, output: 3000, dollars: 0.1 } }),
      });
      await tick();
      app.stdin.write("d");
      await tick(60);
      expect(frame()).toContain("budget");
      app.stdin.write(ENTER);
      await tick(60);
      expect(calls.send).toEqual([]);
      app.unmount();
    } finally {
      saveConfig({ budget: undefined });
    }
  });

  test("a asks a typed question", async () => {
    const { app, frame, calls } = setup();
    await tick();
    app.stdin.write("a");
    await tick();
    expect(frame()).toContain("Ask the tutor");
    for (const c of "why?") app.stdin.write(c);
    await tick();
    expect(frame()).toContain("why?█");
    app.stdin.write(ENTER);
    await tick(60);
    expect(calls.prepare[0]).toMatchObject({ task: "ask", question: "why?" });
    app.unmount();
  });

  test("moving through the list shows each mini-project's lesson; p writes its warm-up", async () => {
    const { app, frame } = setup();
    await tick();
    app.stdin.write("k");
    await tick();
    expect(frame()).toContain("What Option is for.");
    app.stdin.write("p");
    await tick();
    expect(frame()).toContain("Wrote sandbox/fruit/02-an_empty_basket_is_free.rs");
    app.unmount();
  });
});
