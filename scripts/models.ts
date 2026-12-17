/**
 * The models `dojo ask`, `hint`, `debug` and `review` can talk to: Claude,
 * OpenAI (or any OpenAI-compatible server), Gemini, and local models through
 * Ollama. One prompt in, one answer out; no tools, no state.
 *
 * A model is named `provider:model`, as in `ollama:qwen3:8b`, `anthropic`,
 * `openai:<model>` or `gemini:<model>`. Keys come from the usual environment
 * variables; nothing is stored in the repo.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Provider = "anthropic" | "openai" | "gemini" | "ollama";
export type ModelSpec = { provider: Provider; model: string };
export type Prompt = { system: string; user: string };
export type Env = Record<string, string | undefined>;

/** The default model for a provider, when only the provider is named. */
export const DEFAULT_MODEL: Partial<Record<Provider, string>> = { anthropic: "claude-opus-5-5" };

const ALIASES: Record<string, Provider> = {
  anthropic: "anthropic",
  claude: "anthropic",
  openai: "openai",
  gpt: "openai",
  gemini: "gemini",
  google: "gemini",
  ollama: "ollama",
  local: "ollama",
};

/** `ollama:qwen3:8b` → ollama, `qwen3:8b`. The model keeps every colon after the first. */
export function parseSpec(spec: string): ModelSpec {
  const at = spec.indexOf(":");
  const name = (at < 0 ? spec : spec.slice(0, at)).trim().toLowerCase();
  const provider = ALIASES[name];
  if (!provider) {
    throw new Error(`Unknown provider "${name}". Use anthropic, openai, gemini or ollama, as in ollama:qwen3:8b.`);
  }
  const model = at < 0 ? "" : spec.slice(at + 1).trim();
  if (!model && !DEFAULT_MODEL[provider] && provider !== "ollama") {
    throw new Error(`Name the ${provider} model, as in ${provider}:<model>.`);
  }
  return { provider, model: model || DEFAULT_MODEL[provider] || "" };
}

export const showSpec = (s: ModelSpec) => `${s.provider}:${s.model || "(first installed)"}`;

// ---------------------------------------------------------------- which model

export const CONFIG_FILE = join(homedir(), ".config", "dojo", "config.json");

export function savedModel(file = CONFIG_FILE): string | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")).model;
  } catch {
    return undefined;
  }
}

export function saveModel(spec: string, file = CONFIG_FILE): void {
  parseSpec(spec);
  mkdirSync(dirname(file), { recursive: true });
  const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  writeFileSync(file, `${JSON.stringify({ ...old, model: spec }, null, 2)}\n`);
}

/**
 * The model to use: `--model`, then `DOJO_MODEL`, then the one saved with
 * `dojo model <spec>`, then a local Ollama model if one is running (free, and
 * the code never leaves the machine), then Claude.
 */
export async function chooseModel(opts: {
  flag?: string;
  env: Env;
  saved?: string;
  ollamaModels: () => Promise<string[]>;
}): Promise<{ spec: ModelSpec; why: string }> {
  if (opts.flag) return { spec: parseSpec(opts.flag), why: "--model" };
  if (opts.env.DOJO_MODEL) return { spec: parseSpec(opts.env.DOJO_MODEL), why: "DOJO_MODEL" };
  if (opts.saved) return { spec: parseSpec(opts.saved), why: "saved with `dojo model`" };
  const local = await opts.ollamaModels();
  if (local.length) return { spec: { provider: "ollama", model: local[0] }, why: "Ollama is running" };
  return { spec: { provider: "anthropic", model: DEFAULT_MODEL.anthropic! }, why: "the default" };
}

export const ollamaHost = (env: Env) => (env.OLLAMA_HOST ?? "http://localhost:11434").replace(/\/$/, "");

/** The models Ollama has installed, or none if it isn't running. */
export async function ollamaModels(env: Env, fetcher: typeof fetch = fetch): Promise<string[]> {
  try {
    const host = /^https?:\/\//.test(ollamaHost(env)) ? ollamaHost(env) : `http://${ollamaHost(env)}`;
    const r = await fetcher(`${host}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return [];
    const body = (await r.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- asking

export type Deps = {
  env: Env;
  fetch?: typeof fetch;
  /** Makes the Claude client; tests pass a fake. */
  anthropic?: () => Pick<Anthropic, "beta">;
};

/** Models that take server-side refusal fallbacks and an explicit effort. */
const CLAUDE_FALLBACKS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
const CLAUDE_EFFORT = /^claude-(fable|mythos|opus|sonnet|haiku)-5/;

/** Removes a reasoning model's `<think>…</think>` from its answer. */
export const withoutThinking = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

async function postJson(fetcher: typeof fetch, url: string, headers: Record<string, string>, body: unknown) {
  const r = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

export async function complete(spec: ModelSpec, prompt: Prompt, deps: Deps): Promise<string> {
  const fetcher = deps.fetch ?? fetch;
  const env = deps.env;
  switch (spec.provider) {
    case "anthropic":
      return askClaude(spec.model, prompt, deps.anthropic);

    case "openai": {
      const key = env.OPENAI_API_KEY;
      const base = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
      if (!key && base.includes("api.openai.com")) throw new Error("Set OPENAI_API_KEY to use OpenAI.");
      const body = await postJson(fetcher, `${base}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, {
        model: spec.model,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      });
      return withoutThinking(body.choices?.[0]?.message?.content ?? "");
    }

    case "gemini": {
      const key = env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY;
      if (!key) throw new Error("Set GEMINI_API_KEY to use Gemini.");
      const body = await postJson(
        fetcher,
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(spec.model)}:generateContent`,
        { "x-goog-api-key": key },
        {
          systemInstruction: { parts: [{ text: prompt.system }] },
          contents: [{ role: "user", parts: [{ text: prompt.user }] }],
        },
      );
      const parts: { text?: string; thought?: boolean }[] = body.candidates?.[0]?.content?.parts ?? [];
      return parts
        .filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("")
        .trim();
    }

    case "ollama": {
      const model = spec.model || (await ollamaModels(env, fetcher))[0];
      if (!model) throw new Error("Ollama isn't running, or has no model. `ollama pull qwen3:8b`, then try again.");
      const body = await postJson(fetcher, `${ollamaHost(env)}/api/chat`, {}, {
        model,
        stream: false,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      });
      return withoutThinking(body.message?.content ?? "");
    }
  }
}

/**
 * The SDK, loaded only when Claude is asked: the hooks import this file too,
 * and must run from a checkout whose dependencies were never installed.
 */
async function sdk(): Promise<typeof Anthropic> {
  try {
    return (await import("@anthropic-ai/sdk")).default;
  } catch {
    throw new Error("Asking Claude needs dojo's dependencies: run `bun install` in dojo's folder.");
  }
}

async function askClaude(model: string, prompt: Prompt, make?: () => Pick<Anthropic, "beta">): Promise<string> {
  const Sdk = await sdk();
  const client = make ?? (() => new Sdk());
  try {
    const response = await client().beta.messages.create({
      model,
      max_tokens: 16000,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      ...(CLAUDE_EFFORT.test(model) ? { output_config: { effort: "medium" as const } } : {}),
      ...(CLAUDE_FALLBACKS.test(model)
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
    });
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined to answer${response.stop_details?.category ? ` (${response.stop_details.category})` : ""}.`);
    }
    return response.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("")
      .trim();
  } catch (e) {
    if (e instanceof Sdk.AuthenticationError) {
      throw new Error("Claude needs credentials: `ant auth login` (or set ANTHROPIC_API_KEY).");
    }
    if (e instanceof Sdk.RateLimitError) throw new Error("Claude is rate limited. Try again in a minute.");
    if (e instanceof Sdk.APIError) throw new Error(`Claude: ${e.status ?? ""} ${e.message}`);
    throw e;
  }
}
