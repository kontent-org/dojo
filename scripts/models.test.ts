import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TASK_BUDGET, chooseModel, complete, ollamaModels, parseSpec, saveConfig, saveModel, savedConfig, savedModel, withoutThinking } from "./models";

const PROMPT = { system: "Be a tutor.", user: "Why does it fail?" };
const text = async (p: Promise<{ text: string }>) => (await p).text;

/** A fetch that records each request and answers with `body`. */
function fakeFetch(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit; json: any }[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init, json: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("parseSpec", () => {
  test("provider and model, keeping the model's own colons", () => {
    expect(parseSpec("ollama:qwen3:8b")).toEqual({ provider: "ollama", model: "qwen3:8b" });
    expect(parseSpec("openai:gpt-x")).toEqual({ provider: "openai", model: "gpt-x" });
    expect(parseSpec("Claude")).toEqual({ provider: "anthropic", model: "claude-opus-5-5" });
    expect(parseSpec("local")).toEqual({ provider: "ollama", model: "" });
  });

  test("a provider without a default needs a model, and unknown providers are refused", () => {
    expect(() => parseSpec("gemini")).toThrow("Name the gemini model");
    expect(() => parseSpec("mistral:large")).toThrow('Unknown provider "mistral"');
  });
});

describe("chooseModel", () => {
  const none = async () => [] as string[];
  test("--model, then DOJO_MODEL, then the saved one, then local Ollama, then Claude", async () => {
    const env = { DOJO_MODEL: "gemini:g" };
    expect((await chooseModel({ flag: "openai:o", env, saved: "ollama:s", ollamaModels: none })).spec.model).toBe("o");
    expect((await chooseModel({ env, saved: "ollama:s", ollamaModels: none })).spec.model).toBe("g");
    expect((await chooseModel({ env: {}, saved: "ollama:s", ollamaModels: none })).spec.model).toBe("s");
    expect((await chooseModel({ env: {}, ollamaModels: async () => ["qwen3:8b"] })).spec).toEqual({
      provider: "ollama",
      model: "qwen3:8b",
    });
    expect((await chooseModel({ env: {}, ollamaModels: none })).spec.provider).toBe("anthropic");
  });

  test("unchosen, Claude is picked per task: the cheapest that does it well", async () => {
    const none = async () => [] as string[];
    expect((await chooseModel({ env: {}, ollamaModels: none, task: "hint" })).spec.model).toBe("claude-haiku-5-5");
    expect((await chooseModel({ env: {}, ollamaModels: none, task: "debug" })).spec.model).toBe("claude-sonnet-5-5");
    expect((await chooseModel({ env: {}, ollamaModels: async () => ["q"], task: "debug" })).spec.provider).toBe("ollama");
    expect((await chooseModel({ env: {}, saved: "claude:claude-opus-5-5", ollamaModels: none, task: "hint" })).spec.model).toBe("claude-opus-5-5");
  });

  test("the budget is kept beside the model, and removed with undefined", () => {
    const file = join(mkdtempSync(join(tmpdir(), "dojo-")), "config.json");
    saveConfig({ model: "ollama:q", budget: 0.5 }, file);
    expect(savedConfig(file)).toEqual({ model: "ollama:q", budget: 0.5 });
    saveConfig({ budget: undefined }, file);
    expect(savedConfig(file)).toEqual({ model: "ollama:q" });
  });

  test("the saved model is each person's own file", () => {
    const file = join(mkdtempSync(join(tmpdir(), "dojo-")), "config.json");
    expect(savedModel(file)).toBeUndefined();
    saveModel("ollama:qwen3:8b", file);
    expect(savedModel(file)).toBe("ollama:qwen3:8b");
    expect(() => saveModel("nope:x", file)).toThrow();
  });
});

describe("complete", () => {
  test("OpenAI: chat completions, the key as a bearer token, any compatible base URL", async () => {
    const { f, calls } = fakeFetch({ choices: [{ message: { content: "Look at line 3." } }] });
    const env = { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://example.test/v1/" };
    expect(await text(complete({ provider: "openai", model: "m" }, PROMPT, { env, fetch: f }))).toBe("Look at line 3.");
    expect(calls[0].url).toBe("https://example.test/v1/chat/completions");
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(calls[0].json.messages).toEqual([
      { role: "system", content: "Be a tutor." },
      { role: "user", content: "Why does it fail?" },
    ]);
  });

  test("OpenAI needs a key only for api.openai.com", async () => {
    await expect(complete({ provider: "openai", model: "m" }, PROMPT, { env: {} })).rejects.toThrow("OPENAI_API_KEY");
    const { f } = fakeFetch({ choices: [{ message: { content: "ok" } }] });
    expect(
      await text(complete({ provider: "openai", model: "m" }, PROMPT, { env: { OPENAI_BASE_URL: "http://localhost:1234/v1" }, fetch: f })),
    ).toBe("ok");
  });

  test("Gemini: generateContent, the system as systemInstruction, thoughts left out", async () => {
    const { f, calls } = fakeFetch({
      candidates: [{ content: { parts: [{ text: "hidden", thought: true }, { text: "An idea." }] } }],
    });
    expect(await text(complete({ provider: "gemini", model: "g-1" }, PROMPT, { env: { GEMINI_API_KEY: "k" }, fetch: f }))).toBe(
      "An idea.",
    );
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/g-1:generateContent");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    expect(calls[0].json.systemInstruction).toEqual({ parts: [{ text: "Be a tutor." }] });
    await expect(complete({ provider: "gemini", model: "g" }, PROMPT, { env: {} })).rejects.toThrow("GEMINI_API_KEY");
  });

  test("Ollama: /api/chat without streaming, its thinking taken out", async () => {
    const { f, calls } = fakeFetch({ message: { content: "<think>hmm</think>\nTry a match." } });
    expect(await text(complete({ provider: "ollama", model: "qwen3:8b" }, PROMPT, { env: {}, fetch: f }))).toBe("Try a match.");
    expect(calls[0].url).toBe("http://localhost:11434/api/chat");
    expect(calls[0].json).toMatchObject({ model: "qwen3:8b", stream: false });
  });

  test("an error answer says who answered and how", async () => {
    const { f } = fakeFetch({ error: "model not found" }, 404);
    await expect(complete({ provider: "ollama", model: "x" }, PROMPT, { env: {}, fetch: f })).rejects.toThrow(
      "404 from localhost:11434",
    );
  });

  test("Claude: rules and context cached, the answer capped, and the task's effort", async () => {
    const sent: any[] = [];
    const fake = () =>
      ({
        beta: {
          messages: {
            create: async (body: any) => {
              sent.push(body);
              return {
                stop_reason: "end_turn",
                content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Hi." }],
                usage: { input_tokens: 40, output_tokens: 12, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 },
              };
            },
          },
        },
      }) as any;
    const withContext = { ...PROMPT, context: "# Step 1" };
    const answer = await complete({ provider: "anthropic", model: "claude-opus-5-5" }, withContext, { env: {}, anthropic: fake }, TASK_BUDGET.debug);
    expect(answer).toEqual({ text: "Hi.", usage: { input: 40, output: 12, cacheRead: 900, cacheWrite: 0 } });
    expect(sent[0]).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: TASK_BUDGET.debug.maxTokens,
      system: [{ type: "text", text: "Be a tutor.", cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "# Step 1", cache_control: { type: "ephemeral" } },
            { type: "text", text: "Why does it fail?" },
          ],
        },
      ],
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    expect(sent[0].thinking).toBeUndefined();
  });

  test("Claude: a hint on Haiku runs at low effort without thinking, and no fallback (Haiku has none)", async () => {
    const sent: any[] = [];
    const fake = () =>
      ({ beta: { messages: { create: async (b: any) => (sent.push(b), { stop_reason: "end_turn", content: [{ type: "text", text: "x" }], usage: {} }) } } }) as any;
    await complete({ provider: "anthropic", model: "claude-haiku-5-5" }, PROMPT, { env: {}, anthropic: fake }, TASK_BUDGET.hint);
    expect(sent[0]).toMatchObject({ max_tokens: TASK_BUDGET.hint.maxTokens, thinking: { type: "disabled" }, output_config: { effort: "low" } });
    expect(sent[0].fallbacks).toBeUndefined();
    await complete({ provider: "anthropic", model: "claude-sonnet-5-5" }, PROMPT, { env: {}, anthropic: fake }, TASK_BUDGET.hint);
    expect(sent[1].thinking).toEqual({ type: "between_tools" });
    await complete({ provider: "anthropic", model: "claude-opus-5-5" }, PROMPT, { env: {}, anthropic: fake }, TASK_BUDGET.hint);
    expect(sent[2].thinking).toBeUndefined();
  });

  test("usage from every provider: OpenAI's cached tokens, Gemini's thoughts, Ollama's counts", async () => {
    const o = fakeFetch({ choices: [{ message: { content: "a" } }], usage: { prompt_tokens: 100, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 60 } } });
    expect((await complete({ provider: "openai", model: "m" }, PROMPT, { env: { OPENAI_API_KEY: "k" }, fetch: o.f })).usage).toEqual({ input: 40, output: 9, cacheRead: 60, cacheWrite: 0 });
    expect(o.calls[0].json.max_completion_tokens).toBe(TASK_BUDGET.ask.maxTokens);
    const g = fakeFetch({ candidates: [{ content: { parts: [{ text: "b" }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5, thoughtsTokenCount: 3 } });
    expect((await complete({ provider: "gemini", model: "g" }, PROMPT, { env: { GEMINI_API_KEY: "k" }, fetch: g.f })).usage).toEqual({ input: 50, output: 8, cacheRead: 0, cacheWrite: 0 });
    const l = fakeFetch({ message: { content: "c" }, prompt_eval_count: 70, eval_count: 7 });
    expect((await complete({ provider: "ollama", model: "q" }, { ...PROMPT, context: "ctx" }, { env: {}, fetch: l.f })).usage).toEqual({ input: 70, output: 7, cacheRead: 0, cacheWrite: 0 });
    expect(l.calls[0].json.messages[1].content).toBe("ctx\n\nWhy does it fail?");
  });

  test("Claude: a refusal is an error, not an empty answer", async () => {
    const fake = () =>
      ({ beta: { messages: { create: async () => ({ stop_reason: "refusal", stop_details: { category: "cyber" }, content: [] }) } } }) as any;
    await expect(complete({ provider: "anthropic", model: "claude-opus-5-5" }, PROMPT, { env: {}, anthropic: fake })).rejects.toThrow(
      "declined to answer (cyber)",
    );
  });
});

describe("ollama", () => {
  test("lists installed models, and none when it isn't running", async () => {
    const { f } = fakeFetch({ models: [{ name: "qwen3:8b" }, { name: "llama3" }] });
    expect(await ollamaModels({}, f)).toEqual(["qwen3:8b", "llama3"]);
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect(await ollamaModels({}, down)).toEqual([]);
  });

  test("thinking tags are taken out wherever they are", () => {
    expect(withoutThinking("<think>a</think>One.<think>b</think> Two.")).toBe("One. Two.");
  });
});

describe("on the person's plan: Claude Code and Codex", () => {
  /** A command runner that records each call and answers with `out`. */
  function fakeRun(out: { code?: number; stdout?: string; stderr?: string }) {
    const calls: { cmd: string[]; input: string; cwd: string; env: Record<string, string | undefined> }[] = [];
    const run = async (cmd: string[], o: { input: string; cwd: string; env: Record<string, string | undefined> }) => {
      calls.push({ cmd, ...o });
      return { code: out.code ?? 0, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
    };
    return { run, calls };
  }
  const env = { ANTHROPIC_API_KEY: "sk-api", OPENAI_API_KEY: "sk-openai", HOME: "/home/ana" };

  test("names: claude-code (or cc) picks the Claude for the task; codex needs a model", async () => {
    expect(parseSpec("claude-code")).toEqual({ provider: "claude-code", model: "" });
    expect(parseSpec("cc:claude-sonnet-5-5")).toEqual({ provider: "claude-code", model: "claude-sonnet-5-5" });
    expect(parseSpec("codex:gpt-x")).toEqual({ provider: "codex", model: "gpt-x" });
    expect(() => parseSpec("codex")).toThrow("Name the codex model");
    const none = async () => [];
    expect((await chooseModel({ env: {}, saved: "claude-code", ollamaModels: none, task: "debug" })).spec).toEqual({
      provider: "claude-code",
      model: "claude-sonnet-5-5",
    });
  });

  test("with Claude Code installed and nothing chosen, the Claude plan is the default; Ollama still comes first", async () => {
    const none = async () => [];
    const chosen = await chooseModel({ env: {}, ollamaModels: none, task: "hint", has: (c) => c === "claude" });
    expect(chosen.spec).toEqual({ provider: "claude-code", model: "claude-haiku-5-5" });
    expect(chosen.why).toContain("your Claude plan");
    expect((await chooseModel({ env: {}, ollamaModels: none, task: "hint", has: () => false })).spec.provider).toBe("anthropic");
    expect((await chooseModel({ env: {}, ollamaModels: async () => ["qwen3:8b"], task: "hint", has: () => true })).spec.provider).toBe("ollama");
  });

  test("Claude Code answers with no tools, no settings, in an empty folder, and without API keys", async () => {
    const { run, calls } = fakeRun({
      stdout: JSON.stringify({ result: "Look at the match.", is_error: false, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 400, cache_creation_input_tokens: 0 } }),
    });
    const a = await complete({ provider: "claude-code", model: "claude-haiku-5-5" }, { ...PROMPT, context: "The step." }, { env, run }, TASK_BUDGET.hint);
    expect(a).toEqual({ text: "Look at the match.", usage: { input: 10, output: 5, cacheRead: 400, cacheWrite: 0 } });
    const [c] = calls;
    expect(c.cmd.slice(0, 4)).toEqual(["claude", "-p", "--model", "claude-haiku-5-5"]);
    expect(c.cmd).toContain("--no-session-persistence");
    expect(c.cmd[c.cmd.indexOf("--tools") + 1]).toBe("");
    expect(c.cmd[c.cmd.indexOf("--setting-sources") + 1]).toBe("");
    expect(c.cmd[c.cmd.indexOf("--system-prompt") + 1]).toBe("Be a tutor.");
    expect(c.cmd[c.cmd.indexOf("--effort") + 1]).toBe("low");
    expect(c.input).toBe("The step.\n\nWhy does it fail?");
    expect(c.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(c.env.HOME).toBe("/home/ana");
    expect(c.cwd).toContain("dojo-ask-");
  });

  test("Claude Code's errors say what to do", async () => {
    const failed = fakeRun({ stdout: JSON.stringify({ is_error: true, result: "Not logged in · Please run /login" }) });
    expect(complete({ provider: "claude-code", model: "m" }, PROMPT, { env, run: failed.run })).rejects.toThrow("Claude Code: Not logged in");
    const garbled = fakeRun({ code: 1, stdout: "", stderr: "boom" });
    expect(complete({ provider: "claude-code", model: "m" }, PROMPT, { env, run: garbled.run })).rejects.toThrow("Is it logged in?");
  });

  test("Codex answers read-only, on the model named, without API keys; its errors come through", async () => {
    const ok = fakeRun({});
    // Codex writes its answer to the -o file: the fake writes it there.
    const run = async (cmd: string[], o: { input: string; cwd: string; env: Record<string, string | undefined> }) => {
      await Bun.write(cmd[cmd.indexOf("-o") + 1], "Read the test again.");
      return ok.run(cmd, o);
    };
    const a = await complete({ provider: "codex", model: "gpt-x" }, PROMPT, { env, run }, TASK_BUDGET.debug);
    expect(a.text).toBe("Read the test again.");
    const [c] = ok.calls;
    expect(c.cmd.slice(0, 2)).toEqual(["codex", "exec"]);
    expect(c.cmd[c.cmd.indexOf("-s") + 1]).toBe("read-only");
    expect(c.cmd[c.cmd.indexOf("-m") + 1]).toBe("gpt-x");
    expect(c.cmd).toContain('model_reasoning_effort="medium"');
    expect(c.input.startsWith("Be a tutor.")).toBe(true);
    expect(c.env.OPENAI_API_KEY).toBeUndefined();

    const bad = fakeRun({ code: 1, stderr: "ERROR: The 'gpt-y' model is not supported when using Codex with a ChatGPT account." });
    expect(complete({ provider: "codex", model: "gpt-y" }, PROMPT, { env, run: bad.run })).rejects.toThrow("Codex: The 'gpt-y' model is not supported");
  });
});
