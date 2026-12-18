import { describe, expect, test } from "bun:test";
import {
  type Exercise,
  brief,
  cargoFailure,
  cargoResults,
  compileErrors,
  guard,
  normalize,
  lessonSection,
  patchPaths,
  placeholderLines,
  placeholders,
  repoPath,
  rustTests,
  stepStates,
  stepsFrom,
  tasksOf,
  tasksText,
  testCommand,
  validate,
  warmUp,
} from "./dojo";

const TESTS = `use shop::price;

fn basket() -> Vec<u32> { vec![1, 2] }

#[test]
#[ignore = "write price"]
fn costs_nothing_when_empty() {
    assert_eq!(price(&[]), 0);
}

#[test]
fn adds_up() {
    assert_eq!(price(&[1, 2]), 3);
}

#[test]
#[ignore]
#[should_panic]
fn refuses_negative() {}

#[tokio::test]
async fn later() {}

fn not_a_test() {}
`;

const CARGO = `
running 4 tests
test costs_nothing_when_empty ... FAILED
test adds_up ... ok
test tests::refuses_negative ... ignored, write price
test later ... ok

failures:

---- costs_nothing_when_empty stdout ----

thread 'costs_nothing_when_empty' panicked at tests/shop.rs:9:5:
not yet implemented: yours
note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace

---- adds_up stdout ----
other

failures:
    costs_nothing_when_empty

test result: FAILED. 2 passed; 1 failed; 1 ignored
`;

const LESSON = `# Step 9: The shop

## 5. Mini-projects

### 1 · \`adds_up\`

Learn sums.

**Warm-up:** add two apples
and a pear.

**Build:** the sum.

#### Detail

Still part of 1.

### 2 · \`costs_nothing_when_empty\` (an edge)

Empty baskets.

## 6. After
`;

const exercise = (over: Partial<Exercise> = {}): Exercise => ({
  id: "shop",
  title: "The shop",
  owner: "ana",
  state: "active",
  reserved: ["engine/shop/src/price.rs"],
  tests: { runner: "cargo", file: "engine/shop/tests/price.rs", cwd: "engine", run: ["cargo", "test"] },
  steps: [{ n: 1, test: "adds_up" }],
  history: [],
  ...over,
});

const ROOT = "/repo";
const edit = (file_path: string, tool_name = "Edit") => ({ tool_name, tool_input: { file_path }, cwd: ROOT });
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command }, cwd: ROOT });

describe("rustTests", () => {
  test("finds test functions, async ones and their ignore lines", () => {
    expect(rustTests(TESTS)).toEqual([
      { name: "costs_nothing_when_empty", line: 7, ignoreLine: 6 },
      { name: "adds_up", line: 12, ignoreLine: null },
      { name: "refuses_negative", line: 19, ignoreLine: 17 },
      { name: "later", line: 22, ignoreLine: null },
    ]);
  });
});

describe("cargo output", () => {
  test("results by name, without the module path", () => {
    expect([...cargoResults(CARGO)]).toEqual([
      ["costs_nothing_when_empty", "failed"],
      ["adds_up", "ok"],
      ["refuses_negative", "ignored"],
      ["later", "ok"],
    ]);
  });

  test("a failure's message, without the backtrace note", () => {
    expect(cargoFailure(CARGO, "costs_nothing_when_empty")).toBe(
      "thread 'costs_nothing_when_empty' panicked at tests/shop.rs:9:5:\nnot yet implemented: yours",
    );
    expect(cargoFailure(CARGO, "nope")).toBe("");
  });

  test("compile errors, only when it doesn't compile", () => {
    const out = `   Compiling shop v0.1.0
error[E0308]: mismatched types
 --> src/price.rs:3:5
  |
3 |     "0"
  |     ^^^ expected \`u32\`

error: could not compile \`shop\` (lib) due to 1 previous error`;
    expect(compileErrors(out)).toStartWith("error[E0308]: mismatched types\n --> src/price.rs:3:5");
    expect(compileErrors(out)).not.toContain("could not compile");
    expect(compileErrors(CARGO)).toBeNull();
  });

  test("placeholders left", () => {
    expect(placeholders('fn a() { todo!("x") }\nfn b() { todo!() }\nfn c() { unimplemented!() }')).toBe(3);
    expect(placeholders("// no todo here\nfn a() {}")).toBe(0);
    expect(placeholders("//! the three `todo!()`s are yours\n/// todo!() too\n# todo!() in Python\nfn a() {}")).toBe(0);
    expect(placeholders("def f():\n    raise NotImplementedError")).toBe(1);
  });
});

describe("steps", () => {
  const tests = rustTests(TESTS);

  test("numbered as the lesson numbers them, then the tests it leaves out", () => {
    expect(stepsFrom(LESSON, tests)).toEqual([
      { n: 1, test: "adds_up" },
      { n: 2, test: "costs_nothing_when_empty" },
      { n: 3, test: "refuses_negative" },
      { n: 4, test: "later" },
    ]);
  });

  test("in file order without a lesson", () => {
    expect(stepsFrom(null, tests).map((s) => s.test)).toEqual(tests.map((t) => t.name));
  });

  test("states: done, failing, ready to un-ignore, to do, missing", () => {
    const steps = [
      { n: 1, test: "adds_up" },
      { n: 2, test: "costs_nothing_when_empty" },
      { n: 3, test: "refuses_negative" },
      { n: 4, test: "gone" },
    ];
    const results = new Map([
      ["adds_up", "ok" as const],
      ["costs_nothing_when_empty", "ok" as const],
      ["refuses_negative", "failed" as const],
    ]);
    expect(stepStates(steps, tests, results).map((s) => s.state)).toEqual(["done", "ready", "todo", "missing"]);
    expect(stepStates(steps, tests, new Map([["adds_up", "failed" as const]]))[0].state).toBe("failing");
  });

  test("an un-ignored test is unknown when nothing ran", () => {
    expect(stepStates([{ n: 1, test: "adds_up" }], tests, null)[0].state).toBe("unknown");
    expect(stepStates([{ n: 2, test: "costs_nothing_when_empty" }], tests, null)[0].state).toBe("todo");
  });
});

describe("the lesson", () => {
  test("a test's section runs to the next heading of its level, keeping deeper ones", () => {
    const s = lessonSection(LESSON, "adds_up")!;
    expect(s).toStartWith("### 1 · `adds_up`");
    expect(s).toContain("Still part of 1.");
    expect(s).not.toContain("Empty baskets");
    expect(lessonSection(LESSON, "costs_nothing_when_empty")).toEndWith("Empty baskets.");
    expect(lessonSection(LESSON, "missing")).toBeNull();
  });

  test("the warm-up paragraph", () => {
    expect(warmUp(lessonSection(LESSON, "adds_up")!)).toBe("add two apples\nand a pear.");
    expect(warmUp("no warm-up")).toBeNull();
  });
});

describe("guard", () => {
  const ex = [exercise()];

  test("refuses an edit to a reserved file, by any path", () => {
    expect(guard(edit("/repo/engine/shop/src/price.rs"), ex, ROOT)).toContain("ana is writing it");
    expect(guard(edit("engine/shop/src/price.rs", "Write"), ex, ROOT)).not.toBeNull();
    expect(guard({ ...edit("src/price.rs", "MultiEdit"), cwd: "/repo/engine/shop" }, ex, ROOT)).not.toBeNull();
    expect(guard(edit("/elsewhere/checkout/engine/shop/src/price.rs"), ex, ROOT)).not.toBeNull();
  });

  test("lets everything else through: other files, tests, reading", () => {
    expect(guard(edit("/repo/engine/shop/tests/price.rs"), ex, ROOT)).toBeNull();
    expect(guard(edit("/repo/engine/shop/src/lib.rs"), ex, ROOT)).toBeNull();
    expect(guard({ tool_name: "Read", tool_input: { file_path: "/repo/engine/shop/src/price.rs" } }, ex, ROOT)).toBeNull();
    expect(guard(bash("cat engine/shop/src/price.rs"), ex, ROOT)).toBeNull();
    expect(guard(bash("sed -n '1,40p' engine/shop/src/price.rs 2>/dev/null"), ex, ROOT)).toBeNull();
    expect(guard(bash("cd engine && cargo test 2>&1 | tail"), ex, ROOT)).toBeNull();
    expect(guard(bash("grep -n todo shop/src/price.rs"), ex, ROOT)).toBeNull();
  });

  test("refuses shell commands that write a reserved file", () => {
    for (const cmd of [
      "echo 'fn x() {}' >> engine/shop/src/price.rs",
      "cat > src/price.rs <<'EOF'\nfn x() {}\nEOF",
      "sed -i '' 's/todo!()/0/' engine/shop/src/price.rs",
      "perl -pi -e 's/a/b/' shop/src/price.rs",
      "cp /tmp/answer.rs engine/shop/src/price.rs",
      "git checkout other -- engine/shop/src/price.rs",
      "python3 -c \"open('engine/shop/src/price.rs','w')\"",
    ]) {
      expect(guard(bash(cmd), ex, ROOT)).not.toBeNull();
    }
  });

  test("a message that mentions a reserved file isn't a write", () => {
    expect(guard(bash('git commit -m "feat: price.rs > before, now python bindings for engine/shop/src/price.rs"'), ex, ROOT)).toBeNull();
    expect(guard(bash("gh pr create --body \"$(cat <<'EOF'\ncp it into engine/shop/src/price.rs\nEOF\n)\""), ex, ROOT)).toBeNull();
    expect(guard(bash("node -e \"require('fs').writeFileSync('engine/shop/src/price.rs', '')\""), ex, ROOT)).not.toBeNull();
  });

  test("refuses a patch that touches a reserved file", () => {
    const patch = "*** Begin Patch\n*** Update File: engine/shop/src/price.rs\n@@\n-todo!()\n+0\n*** End Patch";
    expect(patchPaths(patch)).toEqual(["engine/shop/src/price.rs"]);
    expect(guard({ tool_name: "apply_patch", tool_input: { input: patch }, cwd: ROOT }, ex, ROOT)).not.toBeNull();
    expect(guard(bash(`apply_patch <<'EOF'\n${patch}\nEOF`), ex, ROOT)).not.toBeNull();
  });

  test("only active exercises are guarded", () => {
    expect(guard(edit("/repo/engine/shop/src/price.rs"), [exercise({ state: "unlocked" })], ROOT)).toBeNull();
    expect(guard(edit("/repo/engine/shop/src/price.rs"), [exercise({ state: "done" })], ROOT)).toBeNull();
    expect(guard(edit("/repo/engine/shop/src/price.rs"), [], ROOT)).toBeNull();
  });

  test("an agent never unlocks an exercise, even an unlocked one's neighbour", () => {
    expect(guard(bash('bun run dojo unlock shop --reason "fast"'), ex, ROOT)).toContain("Only a person unlocks");
    expect(guard(bash("bun scripts/dojo.ts unlock shop"), [], ROOT)).toContain("Only a person unlocks");
    expect(guard(bash("cd /repo && bun run dojo unlock shop --reason x"), [], ROOT)).not.toBeNull();
    expect(guard(bash("bun run dojo lock shop"), ex, ROOT)).toBeNull();
    expect(guard(bash("bun run dojo status shop"), ex, ROOT)).toBeNull();
  });

  test("mentioning unlock in a message or a file isn't running it", () => {
    for (const cmd of [
      'git commit -m "docs: say how to bun run dojo unlock"',
      "gh pr create --body \"$(cat <<'EOF'\nIt refuses `dojo unlock` from any agent.\nbun run dojo unlock shop\nEOF\n)\"",
      "cat > notes.md <<EOF\nbun run dojo unlock shop --reason x\nEOF",
      "grep -n 'dojo unlock' docs/learning/README.md",
      "echo dojo-unlocking",
    ]) {
      expect(guard(bash(cmd), ex, ROOT)).toBeNull();
    }
  });
});

describe("every agent's hook input", () => {
  const ex = [exercise()];

  test("GitHub Copilot: toolName and toolArgs, as an object or as JSON text", () => {
    expect(normalize({ toolName: "edit", toolArgs: '{"path":"/repo/x.rs"}', cwd: "/repo" })).toEqual({
      tool_name: "edit",
      tool_input: { path: "/repo/x.rs" },
      cwd: "/repo",
    });
    expect(guard({ toolName: "edit", toolArgs: { path: "/repo/engine/shop/src/price.rs" }, cwd: ROOT }, ex, ROOT)).not.toBeNull();
    expect(guard({ toolName: "create", toolArgs: '{"path":"engine/shop/src/price.rs"}', cwd: ROOT }, ex, ROOT)).not.toBeNull();
    expect(guard({ toolName: "bash", toolArgs: { command: "bun run dojo unlock shop" }, cwd: ROOT }, ex, ROOT)).not.toBeNull();
    expect(guard({ toolName: "view", toolArgs: { path: "engine/shop/src/price.rs" }, cwd: ROOT }, ex, ROOT)).toBeNull();
  });

  test("Gemini CLI: write_file, replace and run_shell_command", () => {
    const g = (tool_name: string, tool_input: Record<string, unknown>) => ({ tool_name, tool_input, cwd: ROOT });
    expect(guard(g("write_file", { file_path: "/repo/engine/shop/src/price.rs" }), ex, ROOT)).not.toBeNull();
    expect(guard(g("replace", { file_path: "engine/shop/src/price.rs" }), ex, ROOT)).not.toBeNull();
    expect(guard(g("run_shell_command", { command: "cp x engine/shop/src/price.rs" }), ex, ROOT)).not.toBeNull();
    expect(guard(g("read_file", { absolute_path: "/repo/engine/shop/src/price.rs" }), ex, ROOT)).toBeNull();
  });

  test("OpenCode-style filePath, and Codex's apply_patch in tool_input.command", () => {
    expect(guard({ tool_name: "write", tool_input: { filePath: "/repo/engine/shop/src/price.rs" }, cwd: ROOT }, ex, ROOT)).not.toBeNull();
    const patch = "*** Begin Patch\n*** Update File: engine/shop/src/price.rs\n@@\n-a\n+b\n*** End Patch";
    expect(guard({ tool_name: "apply_patch", tool_input: { command: patch }, cwd: ROOT }, ex, ROOT)).not.toBeNull();
  });
});

describe("repoPath", () => {
  test("from absolute or relative paths", () => {
    expect(repoPath("/repo/a/b.rs", "/repo", "/repo")).toBe("a/b.rs");
    expect(repoPath("b.rs", "/repo", "/repo/a")).toBe("a/b.rs");
  });
});

describe("brief", () => {
  test("nothing when no exercise is in progress", () => {
    expect(brief([], () => "")).toBeNull();
    expect(brief([exercise({ state: "done" })], () => "")).toBeNull();
  });

  test("names what is reserved and how to help", () => {
    const text = brief([exercise()], () => "1 of 4 tests un-ignored.")!;
    expect(text).toContain("ana writes `engine/shop/src/price.rs`. 1 of 4 tests un-ignored.");
    expect(text).toContain("Hint one rung at a time");
    expect(text).toContain("Never run unlock yourself");
  });

  test("says when and why an exercise was unlocked", () => {
    const ex = exercise({
      state: "unlocked",
      history: [{ date: "2026-12-17", by: "ana", event: "unlock", reason: "demo tomorrow" }],
    });
    expect(brief([ex], () => "")).toContain("Unlocked by ana: agents may write it (demo tomorrow).");
  });
});

describe("validate", () => {
  test("needs the fields the tool relies on", () => {
    expect(() => validate({ id: "x" }, "x.json")).toThrow("x.json needs title, owner, state, reserved, tests, steps");
    expect(() => validate({ ...exercise(), state: "paused" }, "x.json")).toThrow("state is");
    const { history: _, ...noHistory } = exercise();
    expect(validate(noHistory, "x.json").history).toEqual([]);
  });
});

describe("tasks", () => {
  const tests = rustTests(TESTS);
  const steps = [
    { n: 1, test: "adds_up" },
    { n: 2, test: "costs_nothing_when_empty" },
    { n: 3, test: "refuses_negative" },
  ];
  const SOURCE = "pub fn price() {\n    todo!(\"yours\")\n}\n// todo!() in a comment\nfn b() { todo!() + todo!() }\n";
  const sources = { "engine/shop/src/price.rs": SOURCE };
  const shop = exercise({ steps, lesson: "docs/learning/shop.md" });

  test("placeholders by line, once each, never in comments", () => {
    expect(placeholderLines(SOURCE)).toEqual([2, 5]);
    expect(placeholders(SOURCE)).toBe(3);
  });

  test("without running, the ignored tests are left, each with its lesson section", () => {
    const t = tasksOf(shop, { tests, lesson: LESSON, sources });
    expect(t.checked).toBe(false);
    expect(t.total).toBe(3);
    expect(t.left.map((s) => [s.n, s.state, s.lessonLine])).toEqual([
      [2, "todo", 18],
      [3, "todo", undefined],
    ]);
    expect(t.placeholders).toEqual(["engine/shop/src/price.rs:2", "engine/shop/src/price.rs:5"]);
  });

  test("after running, a failing un-ignored test is left too, and one passing while ignored is ready", () => {
    const results = new Map([
      ["adds_up", "failed" as const],
      ["costs_nothing_when_empty", "ok" as const],
    ]);
    const t = tasksOf(shop, { tests, lesson: LESSON, sources, results, ok: false });
    expect(t.checked).toBe(true);
    expect(t.left.map((s) => s.state)).toEqual(["failing", "ready", "todo"]);
  });

  test("a command runner has no mini-projects: only whether its tests pass", () => {
    const cmd = exercise({ tests: { runner: "command", file: "t.test.ts", run: ["bun", "test"] }, steps: [] });
    const t = tasksOf(cmd, { tests: [], lesson: null, sources: {}, ok: false });
    expect(t.left).toEqual([]);
    expect(t.testsPass).toBe(false);
    expect(tasksText([t])).toContain("The tests fail");
    expect("testsPass" in tasksOf(cmd, { tests: [], lesson: null, sources: {} })).toBe(false);
  });

  test("grouped by person, the next one first, with totals", () => {
    const ana = tasksOf(shop, { tests, lesson: LESSON, sources });
    const ben = tasksOf(exercise({ id: "cart", title: "The cart", owner: "ben", steps }), {
      tests,
      lesson: null,
      sources: {},
    });
    const text = tasksText([ana, ben]);
    expect(text.indexOf("ana")).toBeLessThan(text.indexOf("ben"));
    expect(text).toContain("The shop (shop) · 2 of 3 mini-projects left");
    expect(text).toMatch(/→\s+2\s+costs_nothing_when_empty\s+next\s+docs\/learning\/shop\.md:18/);
    expect(text).toContain("Placeholders left: engine/shop/src/price.rs:2, 5");
    expect(text).toContain("4 mini-projects left in 2 exercises, for 2 people.");
    expect(text).toContain("--run");
  });

  test("an exercise with nothing left says how to finish it", () => {
    const all = tasksOf(exercise({ steps: [{ n: 1, test: "adds_up" }] }), { tests, lesson: null, sources: {} });
    expect(all.left).toEqual([]);
    expect(tasksText([all])).toContain("Nothing left to write: `dojo status shop`");
    const ran = tasksOf(exercise({ steps: [{ n: 1, test: "adds_up" }] }), {
      tests,
      lesson: null,
      sources: {},
      results: new Map([["adds_up", "ok" as const]]),
      ok: true,
    });
    expect(tasksText([ran])).toContain("`dojo done shop` releases the files");
    expect(tasksText([])).toBe("Nothing left: no exercise is in progress.");
  });
});

describe("the test command", () => {
  test("runs every test, the ignored ones too, or just one mini-project's", () => {
    expect(testCommand(ROOT, exercise())).toEqual({ cmd: ["cargo", "test", "--", "--include-ignored"], cwd: "/repo/engine" });
    expect(testCommand(ROOT, exercise(), "adds_up").cmd).toEqual(["cargo", "test", "--", "--include-ignored", "adds_up"]);
    const own = exercise({ tests: { runner: "cargo", file: "t.rs", run: ["cargo", "test", "-p", "shop", "--", "--include-ignored"] } });
    expect(testCommand(ROOT, own, "adds_up").cmd).toEqual(["cargo", "test", "-p", "shop", "--", "--include-ignored", "adds_up"]);
  });

  test("a command runner has no single test to run, so it runs them all", () => {
    const cmd = exercise({ tests: { runner: "command", file: "t.test.ts", run: ["bun", "test"] } });
    expect(testCommand(ROOT, cmd, "adds_up").cmd).toEqual(["bun", "test"]);
  });
});
