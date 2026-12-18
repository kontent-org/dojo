/**
 * The models `dojo ask`, `hint`, `debug` and `review` can talk to: Claude,
 * OpenAI (or any OpenAI-compatible server), Gemini, and local models through
 * Ollama, with API keys; or, on the plan a person already pays for, Claude
 * through Claude Code (`claude-code`) and OpenAI's models through Codex
 * (`codex:<model>`). One prompt in, one answer out; no tools, no state.
 *
 * A model is named `provider:model`, as in `ollama:qwen3:8b`, `anthropic`,
 * `claude-code`, `codex:<model>`, `openai:<model>` or `gemini:<model>`. Keys
 * come from the usual environment variables; nothing is stored in the repo.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

export type Provider = "anthropic" | "claude-code" | "codex" | "openai" | "gemini" | "ollama";

/** Providers reached through an agent's own command, on the person's plan (subscription), not API credits. */
export const PLAN: Partial<Record<Provider, { cmd: string; plan: string; to: string }>> = {
  "claude-code": { cmd: "claude", plan: "your Claude plan", to: "Anthropic, through Claude Code" },
  codex: { cmd: "codex", plan: "your ChatGPT plan", to: "OpenAI, through Codex" },
};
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

const TASK_WORD: Record<Task, string> = { hint: "a hint", ask: "a question", debug: "a debug", review: "a review" };

/** The whole message, for models that take one string. */
export const flat = (p: Prompt) => (p.context ? `${p.context}\n\n${p.user}` : p.user);

/** The default model for a provider, when only the provider is named. */
export const DEFAULT_MODEL: Partial<Record<Provider, string>> = { anthropic: "claude-opus-5-5" };

const ALIASES: Record<string, Provider> = {
  anthropic: "anthropic",
  claude: "anthropic",
  "claude-code": "claude-code",
  cc: "claude-code",
  codex: "codex",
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
    throw new Error(`Unknown provider "${name}". Use claude-code, codex, anthropic, openai, gemini or ollama, as in ollama:qwen3:8b.`);
  }
  const model = at < 0 ? "" : spec.slice(at + 1).trim();
  // Claude Code picks the Claude for the task when none is named (CLAUDE_FOR).
  if (!model && !DEFAULT_MODEL[provider] && provider !== "ollama" && provider !== "claude-code") {
    throw new Error(`Name the ${provider} model, as in ${provider}:<model>.`);
  }
  return { provider, model: model || DEFAULT_MODEL[provider] || "" };
}

export const showSpec = (s: ModelSpec) =>
  `${s.provider}:${s.model || (s.provider === "claude-code" ? "(Claude for the task)" : "(first installed)")}`;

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
 * the code never leaves the machine), then Claude: on the person's Claude plan
 * through Claude Code when it is installed, else through the API.
 */
export async function chooseModel(opts: {
  flag?: string;
  env: Env;
  saved?: string;
  ollamaModels: () => Promise<string[]>;
  /** With a task, the default Claude is the one for that task (CLAUDE_FOR). */
  task?: Task;
  /** Whether a command is installed (`claude`, for Claude Code). */
  has?: (cmd: string) => boolean;
}): Promise<{ spec: ModelSpec; why: string }> {
  const forTask = (s: ModelSpec): ModelSpec => (s.provider === "claude-code" && !s.model ? { ...s, model: CLAUDE_FOR[opts.task ?? "ask"] } : s);
  if (opts.flag) return { spec: forTask(parseSpec(opts.flag)), why: "--model" };
  if (opts.env.DOJO_MODEL) return { spec: forTask(parseSpec(opts.env.DOJO_MODEL)), why: "DOJO_MODEL" };
  if (opts.saved) return { spec: forTask(parseSpec(opts.saved)), why: "saved with `dojo model`" };
  const local = await opts.ollamaModels();
  if (local.length) return { spec: { provider: "ollama", model: local[0] }, why: "Ollama is running: free" };
  if (opts.has?.("claude")) {
    return { spec: forTask({ provider: "claude-code", model: "" }), why: `Claude Code is installed: ${PLAN["claude-code"]!.plan}${opts.task ? `, dojo's Claude for ${TASK_WORD[opts.task]}` : ""}` };
  }
  if (opts.task) return { spec: { provider: "anthropic", model: CLAUDE_FOR[opts.task] }, why: `dojo's Claude for ${TASK_WORD[opts.task]}` };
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

export type Ran = { code: number | null; stdout: string; stderr: string };
export type Deps = {
  env: Env;
  fetch?: typeof fetch;
  /** Runs an agent's command (Claude Code, Codex); tests pass a fake. */
  run?: (cmd: string[], opts: { input: string; cwd: string; env: Env }) => Promise<Ran>;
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

    case "claude-code":
    case "codex":
      return askAgent(spec, prompt, budget, deps);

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
    if (e instanceof Sdk.AuthenticationError || (e instanceof Error && /Could not resolve authentication method/.test(e.message))) {
      throw new Error(
        "Claude's API needs credentials (`ant auth login`, or ANTHROPIC_API_KEY). To use your Claude plan instead: `dojo model claude-code`.",
      );
    }
    if (e instanceof Sdk.RateLimitError) throw new Error("Claude is rate limited. Try again in a minute.");
    if (e instanceof Sdk.APIError) throw new Error(`Claude: ${e.status ?? ""} ${e.message}`);
    throw e;
  }
}

async function runCommand(cmd: string[], opts: { input: string; cwd: string; env: Env }): Promise<Ran> {
  const p = Bun.spawn({ cmd, cwd: opts.cwd, env: opts.env, stdin: new TextEncoder().encode(opts.input), stdout: "pipe", stderr: "pipe", timeout: 10 * 60_000 });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
}

/**
 * One question to an agent's own command, on the plan the person is logged in
 * with: no tools, no settings, no project, in an empty folder, so it can only
 * answer. API keys are left out of its environment, so the plan pays, not
 * API credits.
 */
async function askAgent(spec: ModelSpec, prompt: Prompt, budget: Budget, deps: Deps): Promise<Answer> {
  const plan = PLAN[spec.provider]!;
  const run = deps.run ?? runCommand;
  const env: Env = { ...deps.env };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY"]) delete env[k];
  const dir = mkdtempSync(join(tmpdir(), "dojo-ask-"));
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  try {
    if (spec.provider === "claude-code") {
      // prettier-ignore
      const cmd = [plan.cmd, "-p", "--model", spec.model, "--effort", budget.effort, "--tools", "", "--system-prompt", prompt.system,
        "--output-format", "json", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config"];
      const r = await run(cmd, { input: flat(prompt), cwd: dir, env });
      let out: { result?: string; is_error?: boolean; usage?: Record<string, number> };
      try {
        out = JSON.parse(r.stdout);
      } catch {
        throw new Error(`Claude Code didn't answer${r.stderr.trim() ? `: ${r.stderr.trim().split("\n").at(-1)}` : ""}. Is it logged in? Run \`claude\` once and /login.`);
      }
      if (out.is_error) throw new Error(`Claude Code: ${out.result ?? "it failed"}`);
      const u = out.usage ?? {};
      return {
        text: withoutThinking(out.result ?? ""),
        usage: { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens) },
      };
    }
    // Codex: its answer goes to a file; the effort setting keeps a hint quick.
    const answer = join(dir, "answer.txt");
    // prettier-ignore
    const cmd = [plan.cmd, "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "--color", "never", "-m", spec.model,
      "-c", `model_reasoning_effort="${budget.effort}"`, "-o", answer, "-"];
    const r = await run(cmd, { input: `${prompt.system}\n\n${flat(prompt)}`, cwd: dir, env });
    if (r.code !== 0) {
      const why = r.stderr.split("\n").filter((l) => /error/i.test(l)).at(-1) ?? r.stderr.trim().split("\n").at(-1) ?? "";
      throw new Error(`Codex: ${why.replace(/^ERROR:\s*/, "") || "it failed"}${/login|auth/i.test(why) ? " Run `codex login`." : ""}`);
    }
    let text = "";
    try {
      text = readFileSync(answer, "utf8");
    } catch {}
    return { text: withoutThinking(text), usage: NO_USAGE };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
