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
