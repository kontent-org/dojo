import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseModel, complete, ollamaModels, parseSpec, saveModel, savedModel, withoutThinking } from "./models";

const PROMPT = { system: "Be a tutor.", user: "Why does it fail?" };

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
    expect(await complete({ provider: "openai", model: "m" }, PROMPT, { env, fetch: f })).toBe("Look at line 3.");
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
      await complete({ provider: "openai", model: "m" }, PROMPT, { env: { OPENAI_BASE_URL: "http://localhost:1234/v1" }, fetch: f }),
    ).toBe("ok");
  });

  test("Gemini: generateContent, the system as systemInstruction, thoughts left out", async () => {
    const { f, calls } = fakeFetch({
      candidates: [{ content: { parts: [{ text: "hidden", thought: true }, { text: "An idea." }] } }],
    });
    expect(await complete({ provider: "gemini", model: "g-1" }, PROMPT, { env: { GEMINI_API_KEY: "k" }, fetch: f })).toBe(
      "An idea.",
    );
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/g-1:generateContent");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    expect(calls[0].json.systemInstruction).toEqual({ parts: [{ text: "Be a tutor." }] });
    await expect(complete({ provider: "gemini", model: "g" }, PROMPT, { env: {} })).rejects.toThrow("GEMINI_API_KEY");
  });

  test("Ollama: /api/chat without streaming, its thinking taken out", async () => {
    const { f, calls } = fakeFetch({ message: { content: "<think>hmm</think>\nTry a match." } });
    expect(await complete({ provider: "ollama", model: "qwen3:8b" }, PROMPT, { env: {}, fetch: f })).toBe("Try a match.");
    expect(calls[0].url).toBe("http://localhost:11434/api/chat");
    expect(calls[0].json).toMatchObject({ model: "qwen3:8b", stream: false });
  });

  test("an error answer says who answered and how", async () => {
    const { f } = fakeFetch({ error: "model not found" }, 404);
    await expect(complete({ provider: "ollama", model: "x" }, PROMPT, { env: {}, fetch: f })).rejects.toThrow(
      "404 from localhost:11434",
    );
  });

  test("Claude: the Messages API with medium effort and server-side fallbacks on current models", async () => {
    const sent: any[] = [];
    const fake = () =>
      ({
        beta: {
          messages: {
            create: async (body: any) => {
              sent.push(body);
              return { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Hi." }] };
            },
          },
        },
      }) as any;
    expect(await complete({ provider: "anthropic", model: "claude-opus-5-5" }, PROMPT, { env: {}, anthropic: fake })).toBe(
      "Hi.",
    );
    expect(sent[0]).toMatchObject({
      model: "claude-opus-5-5",
      system: "Be a tutor.",
      messages: [{ role: "user", content: "Why does it fail?" }],
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    await complete({ provider: "anthropic", model: "claude-haiku-5-5" }, PROMPT, { env: {}, anthropic: fake });
    expect(sent[1].fallbacks).toBeUndefined();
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
