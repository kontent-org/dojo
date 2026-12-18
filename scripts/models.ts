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
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Provider = "anthropic" | "openai" | "gemini" | "ollama";
export type ModelSpec = { provider: Provider; model: string };
/**
 * `system` is the tutor's rules and `context` the step (its test, its lesson):
 * both stay the same from one hint to the next, so Claude caches them. `user`
 * is what changes: the code, the results, the question.
 */
export type Prompt = { system: string; context?: string; user: string };
export type Env = Record<string, string | undefined>;
export type Task = "ask" | "hint" | "debug" | "review";

/** Tokens a call used. `cacheRead` and `cacheWrite` are part of the input, billed differently. */
export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type Answer = { text: string; usage: Usage };
export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** How much each task may spend: a cap on the answer, and how hard the model thinks. */
export type Budget = { maxTokens: number; effort: "low" | "medium"; think: boolean };
export const TASK_BUDGET: Record<Task, Budget> = {
  hint: { maxTokens: 1500, effort: "low", think: false },
  ask: { maxTokens: 1500, effort: "low", think: false },
  debug: { maxTokens: 6000, effort: "medium", think: true },
  review: { maxTokens: 6000, effort: "medium", think: true },
};

/**
 * Claude for each task when nobody chose a model: a hint or a question goes
 * to the cheapest model that does it well, a failure or a review to one that
 * reasons further. Choosing a model (`dojo model`, --model) pins it for all.
 */
export const CLAUDE_FOR: Record<Task, string> = {
  hint: "claude-haiku-5-5",
  ask: "claude-haiku-5-5",
  debug: "claude-sonnet-5-5",
  review: "claude-sonnet-5-5",
};

/** The whole message, for models that take one string. */
export const flat = (p: Prompt) => (p.context ? `${p.context}\n\n${p.user}` : p.user);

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

/** Each person's own settings; DOJO_CONFIG_DIR moves them (tests do). */
export const configDir = () => process.env.DOJO_CONFIG_DIR ?? join(homedir(), ".config", "dojo");
export const configFile = () => join(configDir(), "config.json");

export type Config = { model?: string; budget?: number };

export function savedConfig(file = configFile()): Config {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

export const savedModel = (file = configFile()) => savedConfig(file).model;

export function saveConfig(patch: Config, file = configFile()): void {
  if (patch.model) parseSpec(patch.model);
  mkdirSync(dirname(file), { recursive: true });
  const next: Config = { ...savedConfig(file), ...patch };
  for (const k of Object.keys(next) as (keyof Config)[]) if (next[k] === undefined) delete next[k];
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

export const saveModel = (spec: string, file = configFile()) => saveConfig({ model: spec }, file);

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
  /** With a task, the default Claude is the one for that task (CLAUDE_FOR). */
  task?: Task;
}): Promise<{ spec: ModelSpec; why: string }> {
  if (opts.flag) return { spec: parseSpec(opts.flag), why: "--model" };
  if (opts.env.DOJO_MODEL) return { spec: parseSpec(opts.env.DOJO_MODEL), why: "DOJO_MODEL" };
  if (opts.saved) return { spec: parseSpec(opts.saved), why: "saved with `dojo model`" };
  const local = await opts.ollamaModels();
  if (local.length) return { spec: { provider: "ollama", model: local[0] }, why: "Ollama is running: free" };
  if (opts.task) return { spec: { provider: "anthropic", model: CLAUDE_FOR[opts.task] }, why: `dojo's Claude for a ${opts.task}` };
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

export async function complete(spec: ModelSpec, prompt: Prompt, deps: Deps, budget: Budget = TASK_BUDGET.ask): Promise<Answer> {
  const fetcher = deps.fetch ?? fetch;
  const env = deps.env;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  switch (spec.provider) {
    case "anthropic":
      return askClaude(spec.model, prompt, budget, deps.anthropic);

    case "openai": {
      const key = env.OPENAI_API_KEY;
      const base = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
      if (!key && base.includes("api.openai.com")) throw new Error("Set OPENAI_API_KEY to use OpenAI.");
      const body = await postJson(fetcher, `${base}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, {
        model: spec.model,
        max_completion_tokens: budget.maxTokens,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: flat(prompt) },
        ],
      });
      const u = body.usage ?? {};
      const cached = n(u.prompt_tokens_details?.cached_tokens);
      return {
        text: withoutThinking(body.choices?.[0]?.message?.content ?? ""),
        usage: { input: n(u.prompt_tokens) - cached, output: n(u.completion_tokens), cacheRead: cached, cacheWrite: 0 },
      };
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
          contents: [{ role: "user", parts: [{ text: flat(prompt) }] }],
          generationConfig: { maxOutputTokens: budget.maxTokens },
        },
      );
      const parts: { text?: string; thought?: boolean }[] = body.candidates?.[0]?.content?.parts ?? [];
      const u = body.usageMetadata ?? {};
      const cached = n(u.cachedContentTokenCount);
      return {
        text: parts
          .filter((p) => !p.thought)
          .map((p) => p.text ?? "")
          .join("")
          .trim(),
        usage: { input: n(u.promptTokenCount) - cached, output: n(u.candidatesTokenCount) + n(u.thoughtsTokenCount), cacheRead: cached, cacheWrite: 0 },
      };
    }

    case "ollama": {
      const model = spec.model || (await ollamaModels(env, fetcher))[0];
      if (!model) throw new Error("Ollama isn't running, or has no model. `ollama pull qwen3:8b`, then try again.");
      const body = await postJson(fetcher, `${ollamaHost(env)}/api/chat`, {}, {
        model,
        stream: false,
        options: { num_predict: budget.maxTokens },
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: flat(prompt) },
        ],
      });
      return {
        text: withoutThinking(body.message?.content ?? ""),
        usage: { input: n(body.prompt_eval_count), output: n(body.eval_count), cacheRead: 0, cacheWrite: 0 },
      };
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

/** The thinking setting that turns thinking off, for the models that allow it. */
function noThinking(model: string) {
  if (/^claude-haiku-5/.test(model)) return { type: "disabled" as const };
  if (/^claude-sonnet-5-5/.test(model)) return { type: "between_tools" as const };
  return undefined;
}

/**
 * One request to Claude, built to cost little: the tutor's rules and the
 * step's context are cached (a later hint on the same step reads them at a
 * tenth of the price or less), the answer is capped, and a hint runs at low
 * effort without extended thinking where the model allows it.
 */
async function askClaude(model: string, prompt: Prompt, budget: Budget, make?: () => Pick<Anthropic, "beta">): Promise<Answer> {
  const Sdk = await sdk();
  const client = make ?? (() => new Sdk());
  const cache = { type: "ephemeral" as const };
  const off = budget.think ? undefined : noThinking(model);
  try {
    const response = await client().beta.messages.create({
      model,
      max_tokens: budget.maxTokens,
      system: [{ type: "text", text: prompt.system, cache_control: cache }],
      messages: [
        {
          role: "user",
          content: [
            ...(prompt.context ? [{ type: "text" as const, text: prompt.context, cache_control: cache }] : []),
            { type: "text" as const, text: prompt.user },
          ],
        },
      ],
      ...(off ? { thinking: off } : {}),
      ...(CLAUDE_EFFORT.test(model) ? { output_config: { effort: budget.effort } } : {}),
      ...(CLAUDE_FALLBACKS.test(model)
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
    });
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined to answer${response.stop_details?.category ? ` (${response.stop_details.category})` : ""}.`);
    }
    const u = response.usage;
    return {
      text: response.content
        .flatMap((b) => (b.type === "text" ? [b.text] : []))
        .join("")
        .trim(),
      usage: {
        input: u.input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
      },
    };
  } catch (e) {
    if (e instanceof Sdk.AuthenticationError) {
      throw new Error("Claude needs credentials: `ant auth login` (or set ANTHROPIC_API_KEY).");
    }
    if (e instanceof Sdk.RateLimitError) throw new Error("Claude is rate limited. Try again in a minute.");
    if (e instanceof Sdk.APIError) throw new Error(`Claude: ${e.status ?? ""} ${e.message}`);
    throw e;
  }
}
