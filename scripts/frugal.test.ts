import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepare, send } from "./dojo";
import { allowed, answerKey, cost, dollars, estimate, readLog, record, saveAnswer, savedAnswer, spentToday } from "./frugal";
import { TASK_BUDGET, saveConfig } from "./models";

const haiku = { provider: "anthropic" as const, model: "claude-haiku-5-5" };
const opus = { provider: "anthropic" as const, model: "claude-opus-5-5" };
const local = { provider: "ollama" as const, model: "qwen3:8b" };
const scratch = () => mkdtempSync(join(tmpdir(), "dojo-frugal-"));

let before: string | undefined;
beforeAll(() => {
  before = process.env.DOJO_CONFIG_DIR;
  process.env.DOJO_CONFIG_DIR = scratch();
});
afterAll(() => {
  if (before === undefined) delete process.env.DOJO_CONFIG_DIR;
  else process.env.DOJO_CONFIG_DIR = before;
});

describe("prices", () => {
  test("a call's cost from its tokens: cache reads are cheap, writes a little dearer", () => {
    const u = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 };
    expect(cost(haiku, u)).toBeCloseTo(0.1);
    expect(cost(opus, { ...u, input: 0, cacheRead: 1_000_000 })).toBeCloseTo(0.2);
    expect(cost(opus, { ...u, input: 0, output: 1_000_000 })).toBeCloseTo(20);
    expect(cost(local, u)).toBe(0);
    expect(cost({ provider: "openai", model: "x" }, u)).toBeNull();
  });

  test("the estimate is the cold price: the whole prompt in, half the cap out", () => {
    const p = { system: "a".repeat(3000), context: "b".repeat(3000), user: "c".repeat(300) };
    const e = estimate(haiku, p, TASK_BUDGET.hint);
    expect(e.input).toBeGreaterThan(2000);
    expect(e.output).toBe(TASK_BUDGET.hint.maxTokens / 2);
    expect(e.dollars).toBeGreaterThan(0);
    expect(e.dollars!).toBeLessThan(0.001);
  });

  test("dollars read well at every size", () => {
    expect(dollars(0)).toBe("free");
    expect(dollars(0.00042)).toBe("$0.0004");
    expect(dollars(1.5)).toBe("$1.50");
    expect(dollars(null)).toBe("price unknown");
  });
});

describe("the daily budget", () => {
  test("a paid call that would pass it isn't sent; a free one always is; none set means no limit", () => {
    expect(allowed(haiku, 0.02, 0.5, 0.4).ok).toBe(true);
    const no = allowed(opus, 0.2, 0.5, 0.4);
    expect(no.ok).toBe(false);
    expect(no.why).toContain("ollama");
    expect(allowed(local, 0, 0, 10).ok).toBe(true);
    expect(allowed(opus, 5, undefined, 100).ok).toBe(true);
  });

  test("each day's line adds up calls and dollars, and counts saved answers apart", () => {
    const file = join(scratch(), "usage.json");
    record({ usage: { input: 100, output: 10, cacheRead: 900, cacheWrite: 0 }, dollars: 0.01 }, file, "2026-12-18");
    record({ usage: { input: 50, output: 5, cacheRead: 0, cacheWrite: 400 }, dollars: 0.02 }, file, "2026-12-18");
    record({ saved: true }, file, "2026-12-18");
    const day = readLog(file).days["2026-12-18"];
    expect(day).toEqual({ dollars: 0.03, calls: 2, input: 550, output: 15, cacheRead: 900, saved: 1 });
    expect(spentToday(file, "2026-12-18")).toBeCloseTo(0.03);
    expect(spentToday(file, "2026-12-19")).toBe(0);
  });
});

describe("saved answers", () => {
  const p = { system: "rules", context: "step 1", user: "my code" };

  test("the same question on the same code is the same key; any change is a new one", () => {
    const k = answerKey(haiku, p, TASK_BUDGET.hint);
    expect(answerKey(haiku, { ...p }, TASK_BUDGET.hint)).toBe(k);
    expect(answerKey(haiku, { ...p, user: "my code, changed" }, TASK_BUDGET.hint)).not.toBe(k);
    expect(answerKey(opus, p, TASK_BUDGET.hint)).not.toBe(k);
  });

  test("kept on disk and read back", () => {
    const dir = scratch();
    expect(savedAnswer(dir, "k")).toBeNull();
    saveAnswer(dir, "k", { text: "An idea.", model: "anthropic:claude-haiku-5-5", at: "2026-12-18T00:00:00Z", dollars: 0.0003 });
    expect(savedAnswer(dir, "k")?.text).toBe("An idea.");
  });
});

describe("asking, end to end", () => {
  /** A repo with one exercise whose tests pass (`true`), so nothing slow runs. */
  function repo(): string {
    const dir = scratch();
    Bun.spawnSync({ cmd: ["git", "init", "-q"], cwd: dir });
    mkdirSync(join(dir, "docs/learning/exercises"), { recursive: true });
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src/core.rs"), "pub fn core() { todo!() }\n");
    writeFileSync(
      join(dir, "docs/learning/exercises/core.json"),
      JSON.stringify({
        id: "core",
        title: "The core",
        owner: "ana",
        state: "active",
        reserved: ["src/core.rs"],
        tests: { runner: "command", file: "tests/core.rs", run: ["true"] },
        steps: [],
      }),
    );
    return dir;
  }
  const claude = (calls: unknown[]) => () =>
    ({
      beta: {
        messages: {
          create: async (body: unknown) => {
            calls.push(body);
            return {
              stop_reason: "end_turn",
              content: [{ type: "text", text: "Think about what an empty basket costs." }],
              usage: { input_tokens: 300, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 1200 },
            };
          },
        },
      },
    }) as any;

  test("the first answer is paid and logged; the same question again is free, without a call", async () => {
    const dir = repo();
    const calls: unknown[] = [];
    const deps = { env: {}, anthropic: claude(calls) };
    const first = await send(dir, await prepare(dir, { task: "ask", question: "where do I start?", model: "claude:claude-haiku-5-5" }), { deps });
    expect(first.fromSaved).toBe(false);
    expect(first.dollars).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);

    const again = await prepare(dir, { task: "ask", question: "where do I start?", model: "claude:claude-haiku-5-5" });
    expect(again.saved?.text).toContain("empty basket");
    const second = await send(dir, again, { deps });
    expect(second).toMatchObject({ fromSaved: true, dollars: 0 });
    expect(calls).toHaveLength(1);

    const fresh = await send(dir, again, { deps, fresh: true });
    expect(fresh.fromSaved).toBe(false);
    expect(calls).toHaveLength(2);
  });

  test("past the daily budget, a paid question is refused before it is sent", async () => {
    const dir = repo();
    const calls: unknown[] = [];
    saveConfig({ budget: 0 });
    try {
      const p = await prepare(dir, { task: "ask", question: "anything new?", model: "claude:claude-opus-5-5" });
      await expect(send(dir, p, { deps: { env: {}, anthropic: claude(calls) } })).rejects.toThrow("budget");
      expect(calls).toHaveLength(0);
    } finally {
      saveConfig({ budget: undefined });
    }
  });
});
