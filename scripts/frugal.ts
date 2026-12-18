/**
 * Spending as little as possible on models: what a call will cost before it
 * is sent, what it did cost after, a daily budget that refuses a paid call
 * past it, and answers kept so the same question about the same code is free
 * the second time.
 *
 *   ~/.config/dojo/usage.json   what each day cost, for this person
 *   .git/dojo/answers/          answers already paid for, in this clone
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Budget, type ModelSpec, PLAN, type Prompt, type Usage, configDir, flat } from "./models";

/** US dollars per million tokens. Estimates, from Anthropic's list prices; other providers vary, so they show tokens only. */
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };
export const PRICES: Record<string, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
};

/** Free (local) is 0; a price we don't know is null: shown as tokens, not dollars. */
export function priceOf(spec: ModelSpec): Price | null {
  if (spec.provider === "ollama" || spec.provider in PLAN) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return spec.provider === "anthropic" ? (PRICES[spec.model] ?? null) : null;
}

/** No dollars per call: a local model, or the plan the person already pays for (`PLAN`). */
export const isFree = (spec: ModelSpec) => spec.provider === "ollama" || spec.provider in PLAN;

/** What a call costs, in words: dollars, or the plan that pays for it. */
export const priced = (spec: ModelSpec, d: number | null) => {
  const plan = PLAN[spec.provider];
  return plan ? `free: on ${plan.plan}, no API credits` : dollars(d);
};

export function cost(spec: ModelSpec, u: Usage): number | null {
  const p = priceOf(spec);
  if (!p) return null;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6;
}

/** Tokens in a text, roughly: code and prose run about three characters a token on current tokenizers. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

/**
 * What a call should cost: its whole prompt as input, and about half its
 * answer cap as output. Cached input isn't known until it's sent, so this is
 * the cold price, the most it should be.
 */
export function estimate(spec: ModelSpec, prompt: Prompt, budget: Budget): { input: number; output: number; dollars: number | null } {
  const input = estimateTokens(prompt.system) + estimateTokens(flat(prompt));
  const output = Math.round(budget.maxTokens / 2);
  return { input, output, dollars: cost(spec, { input, output, cacheRead: 0, cacheWrite: 0 }) };
}

export const dollars = (d: number | null) =>
  d === null ? "price unknown" : d === 0 ? "free" : d < 0.01 ? `$${d.toFixed(4)}` : `$${d.toFixed(2)}`;

/** An amount spent or allowed: $0.00 rather than "free". */
export const spent = (d: number) => (d === 0 ? "$0.00" : dollars(d));

// ---------------------------------------------------------------- the daily log and budget

export const usageFile = () => join(configDir(), "usage.json");
export type Day = { dollars: number; calls: number; input: number; output: number; cacheRead: number; saved: number };
export type Log = { days: Record<string, Day> };

export const today = () => new Date().toLocaleDateString("en-CA");
const empty = (): Day => ({ dollars: 0, calls: 0, input: 0, output: 0, cacheRead: 0, saved: 0 });

export function readLog(file = usageFile()): Log {
  try {
    const log = JSON.parse(readFileSync(file, "utf8"));
    return log && typeof log.days === "object" ? log : { days: {} };
  } catch {
    return { days: {} };
  }
}

function writeLog(log: Log, file: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(log, null, 2)}\n`);
}

/** Adds a call to today's line. `saved` counts answers that came from the cache instead. */
export function record(entry: { usage?: Usage; dollars?: number | null; saved?: boolean }, file = usageFile(), day = today()): Day {
  const log = readLog(file);
  const d = { ...empty(), ...log.days[day] };
  if (entry.saved) d.saved++;
  else {
    d.calls++;
    d.dollars += entry.dollars ?? 0;
    d.input += (entry.usage?.input ?? 0) + (entry.usage?.cacheWrite ?? 0);
    d.output += entry.usage?.output ?? 0;
    d.cacheRead += entry.usage?.cacheRead ?? 0;
  }
  log.days[day] = d;
  writeLog(log, file);
  return d;
}

export const spentToday = (file = usageFile(), day = today()) => readLog(file).days[day]?.dollars ?? 0;

/**
 * Whether a paid call may go: under the daily budget, counting what it should
 * cost. No budget set means no limit. A free model always may.
 */
export function allowed(spec: ModelSpec, estimated: number | null, budget: number | undefined, spent: number): { ok: boolean; why?: string } {
  if (isFree(spec) || budget === undefined) return { ok: true };
  if (estimated === null) return { ok: true };
  if (spent + estimated <= budget) return { ok: true };
  return {
    ok: false,
    why: `Today's budget is ${dollars(budget)}, ${dollars(spent)} is spent, and this would cost about ${dollars(estimated)}. Ask a local model (\`--model ollama:qwen3:8b\`), raise it (\`dojo model --budget 1\`), or wait until tomorrow.`,
  };
}

// ---------------------------------------------------------------- answers already paid for

/** The same model, prompt and cap give the same key: any change to the code, the step or the question is a new one. */
export function answerKey(spec: ModelSpec, prompt: Prompt, budget: Budget): string {
  return createHash("sha256")
    .update(JSON.stringify([spec.provider, spec.model, prompt.system, prompt.context ?? "", prompt.user, budget.maxTokens]))
    .digest("hex")
    .slice(0, 32);
}

export const answersDir = (gitDir: string) => join(gitDir, "dojo", "answers");

export type Saved = { text: string; model: string; at: string; dollars: number | null };

export function savedAnswer(dir: string, key: string): Saved | null {
  const file = join(dir, `${key}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function saveAnswer(dir: string, key: string, saved: Saved): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${key}.json`), `${JSON.stringify(saved, null, 2)}\n`);
}
