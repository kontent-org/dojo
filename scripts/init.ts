/**
 * `dojo init`: sets up a repo to use dojo, from wherever dojo sits in it
 * (`tools/dojo`, a git submodule, by default). It writes:
 *
 *   package.json             a `dojo` script, so `dojo` works
 *   .claude/settings.json    dojo's folder as the `kontent` plugin marketplace, and `dojo@kontent` on
 *   .codex/hooks.json        Codex: the session brief and the guard
 *   .gemini/settings.json    Gemini CLI: AGENTS.md as context, the brief and the guard
 *   .github/hooks/dojo.json  GitHub Copilot: the brief and the guard
 *   .gitignore               sandbox/, where `dojo play` writes warm-ups
 *
 * It merges into files that exist: it replaces only its own hooks (those that
 * run dojo.ts) and leaves every other key and hook alone, so running it again
 * changes nothing. Then `dojo sync` writes the skills and commands.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DEFAULT_DIR = "tools/dojo";
export const REPO = "kontent-org/dojo";

/**
 * Where a repo fetches dojo's submodule from: relative to its own remote when
 * it is in the same org (so SSH stays SSH and HTTPS stays HTTPS), else by the
 * full URL in the same protocol as its remote.
 */
export function submoduleUrl(origin: string): string {
  const [org] = REPO.split("/");
  if (new RegExp(`github\\.com[:/]${org}/`).test(origin)) return "../dojo.git";
  return /^(git@|ssh:)/.test(origin) ? `git@github.com:${REPO}.git` : `https://github.com/${REPO}.git`;
}

type Json = Record<string, any>;
type Hook = Json;

/** Every hook runs from the repo's root, and lets the call through when dojo or bun is missing. */
const AT_ROOT = 'cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" && ';
export const briefCommand = (dir: string, extra = "") =>
  `${AT_ROOT}[ -f ${dir}/scripts/dojo.ts ] && command -v bun >/dev/null && bun ${dir}/scripts/dojo.ts brief --hook${extra} || true`;
export const guardCommand = (dir: string) =>
  `${AT_ROOT}{ [ ! -f ${dir}/scripts/dojo.ts ] || ! command -v bun >/dev/null || bun ${dir}/scripts/dojo.ts guard; }`;

/** The commands a hook file runs: from a repo's dojo folder, or (`setup`) from the installed one. */
export type Commands = { brief: (extra?: string) => string; guard: string };
const sh = (path: string) => `"${path.replace(/(["\\$`])/g, "\\$1")}"`;

/**
 * For every repo, from a person's home: only in a repo with exercises (so other
 * repos pay nothing but a folder check), and letting the call through when dojo
 * or bun is missing.
 */
export const homeCommands = (dojoDir: string): Commands => {
  const script = sh(`${dojoDir}/scripts/dojo.ts`);
  const here = `${AT_ROOT}[ -d docs/learning/exercises ] && [ -f ${script} ] && command -v bun >/dev/null`;
  return {
    brief: (extra = "") => `${here} && bun ${script} brief --hook${extra} || true`,
    guard: `${AT_ROOT}{ [ ! -d docs/learning/exercises ] || [ ! -f ${script} ] || ! command -v bun >/dev/null || bun ${script} guard; }`,
  };
};

const commands = (d: string | Commands): Commands =>
  typeof d === "string" ? { brief: (extra = "") => briefCommand(d, extra), guard: guardCommand(d) } : d;

const ours = (entry: unknown) => JSON.stringify(entry).includes("scripts/dojo.ts");

/** An event's hook list with dojo's entries replaced by `mine`, the rest kept in order. */
export function withHooks(list: Hook[] | undefined, mine: Hook[]): Hook[] {
  return [...(list ?? []).filter((h) => !ours(h)), ...mine];
}

export function claudeSettings(current: Json, dir: string): Json {
  return {
    ...current,
    extraKnownMarketplaces: {
      ...current.extraKnownMarketplaces,
      kontent: { source: { source: "directory", path: `./${dir}` } },
    },
    enabledPlugins: { ...current.enabledPlugins, "dojo@kontent": true },
  };
}

export function codexHooks(current: Json, dir: string | Commands): Json {
  const c = commands(dir);
  const hooks = current.hooks ?? {};
  return {
    ...current,
    hooks: {
      ...hooks,
      SessionStart: withHooks(hooks.SessionStart, [
        { hooks: [{ type: "command", command: c.brief(), timeout: 15, statusMessage: "Reading the exercises" }] },
      ]),
      PreToolUse: withHooks(hooks.PreToolUse, [
        {
          matcher: "Edit|Write|apply_patch|Bash|shell|exec_command",
          hooks: [{ type: "command", command: c.guard, timeout: 10, statusMessage: "Checking reserved code" }],
        },
      ]),
    },
  };
}

export function geminiSettings(current: Json, dir: string | Commands, context = true): Json {
  const c = commands(dir);
  const hooks = current.hooks ?? {};
  const names: string[] = [current.context?.fileName ?? []].flat();
  return {
    ...current,
    ...(context
      ? { context: { ...current.context, fileName: names.includes("AGENTS.md") ? names : ["AGENTS.md", ...names, "GEMINI.md"].filter((n, i, a) => a.indexOf(n) === i) } }
      : {}),
    hooks: {
      ...hooks,
      SessionStart: withHooks(hooks.SessionStart, [
        { hooks: [{ type: "command", name: "dojo-brief", command: c.brief(), timeout: 15000 }] },
      ]),
      BeforeTool: withHooks(hooks.BeforeTool, [
        {
          matcher: "write_file|replace|edit|run_shell_command",
          hooks: [{ type: "command", name: "dojo-guard", command: c.guard, timeout: 10000 }],
        },
      ]),
    },
  };
}

export const copilotHooks = (dir: string | Commands): Json => {
  const c = commands(dir);
  return {
    version: 1,
    hooks: {
      sessionStart: [{ type: "command", bash: c.brief(" --format copilot"), timeoutSec: 15 }],
      preToolUse: [{ type: "command", bash: c.guard, timeoutSec: 10 }],
    },
  };
};

export function packageJson(current: Json, dir: string): Json {
  return { ...(Object.keys(current).length ? current : { private: true }), scripts: { ...current.scripts, dojo: `bun ${dir}/scripts/dojo.ts` } };
}

export function gitignore(current: string): string {
  if (/^\/?sandbox\/?$/m.test(current)) return current;
  return `${current}${current && !current.endsWith("\n") ? "\n" : ""}\n# dojo play's warm-ups\nsandbox/\n`;
}

/** Every file `init` writes, by path from the repo root, with its new text. */
export function plan(rootDir: string, dir: string): Map<string, string> {
  const read = (path: string) => (existsSync(join(rootDir, path)) ? readFileSync(join(rootDir, path), "utf8") : null);
  const json = (path: string): Json => {
    const text = read(path);
    return text ? JSON.parse(text) : {};
  };
  const show = (value: Json) => `${JSON.stringify(value, null, 2)}\n`;
  return new Map([
    ["package.json", show(packageJson(json("package.json"), dir))],
    [".claude/settings.json", show(claudeSettings(json(".claude/settings.json"), dir))],
    [".codex/hooks.json", show(codexHooks(json(".codex/hooks.json"), dir))],
    [".gemini/settings.json", show(geminiSettings(json(".gemini/settings.json"), dir))],
    [".github/hooks/dojo.json", show(copilotHooks(dir))],
    [".gitignore", gitignore(read(".gitignore") ?? "")],
  ]);
}

/** Writes the plan; returns the paths it changed. */
export function init(rootDir: string, dir: string): string[] {
  const changed: string[] = [];
  for (const [path, text] of plan(rootDir, dir)) {
    const abs = join(rootDir, path);
    if (existsSync(abs) && readFileSync(abs, "utf8") === text) continue;
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
    changed.push(path);
  }
  return changed;
}
