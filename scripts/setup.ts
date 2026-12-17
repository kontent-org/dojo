/**
 * `dojo setup`: sets up a person's agents for dojo once, for every repo, from
 * the installed release. A repo then needs nothing of dojo but its exercises
 * (docs/learning/exercises): the hooks act only in a repo that has them.
 *
 *   Claude Code      the dojo plugin, from the installed release as the `kontent` marketplace (user scope)
 *   ~/.agents/skills/dojo-*                 Codex, Gemini CLI and OpenCode: the skills
 *   ~/.copilot/skills/dojo-*                GitHub Copilot CLI: the skills
 *   ~/.gemini/commands/dojo/*.toml          Gemini CLI: /dojo:tasks and the rest
 *   ~/.config/opencode/commands/dojo/*.md   OpenCode: /dojo/tasks and the rest
 *   ~/.cursor/commands/dojo-*.md            Cursor: /dojo-tasks and the rest
 *   ~/.codex/hooks.json                     Codex: the session brief and the guard
 *   ~/.gemini/settings.json                 Gemini CLI: the session brief and the guard
 *   ~/.copilot/hooks/dojo.json              GitHub Copilot CLI: the session brief and the guard
 *   ~/.config/opencode/plugins/dojo.js      OpenCode: the guard
 *
 * It merges into hook files that exist, replacing only dojo's own hooks, so
 * running it again changes nothing. The installer runs it again on upgrade.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { homeLayout, sync } from "./agents";
import { codexHooks, copilotHooks, geminiSettings, homeCommands } from "./init";

type Json = Record<string, any>;

export const dojoHome = () => process.env.DOJO_HOME ?? join(homedir(), ".dojo");

/** The dojo the hooks run: the installed release (`~/.dojo/current`), else this copy, a clone of the repo. */
export function dojoDirFor(pluginDir: string, home = dojoHome()): string {
  const current = join(home, "current");
  return existsSync(join(current, "scripts/dojo.ts")) ? current : pluginDir;
}

/** The hook files, by path from the home folder, with their new text. A file that isn't plain JSON is left alone. */
export function homeHooks(home: string, dojoDir: string): { files: Map<string, string>; skipped: string[] } {
  const commands = homeCommands(dojoDir);
  const files = new Map<string, string>();
  const skipped: string[] = [];
  const show = (value: Json) => `${JSON.stringify(value, null, 2)}\n`;
  const merge = (path: string, change: (current: Json) => Json) => {
    const abs = join(home, path);
    let current: Json = {};
    if (existsSync(abs)) {
      try {
        current = JSON.parse(readFileSync(abs, "utf8"));
      } catch {
        skipped.push(path);
        return;
      }
    }
    files.set(path, show(change(current)));
  };
  merge(".codex/hooks.json", (c) => codexHooks(c, commands));
  merge(".gemini/settings.json", (c) => geminiSettings(c, commands, false));
  files.set(".copilot/hooks/dojo.json", show(copilotHooks(commands)));
  return { files, skipped };
}

/** Writes (or with `check`, compares) every file under the home folder; returns the paths that differ. */
export function setupFiles(home: string, pluginDir: string, dojoDir: string, check = false): { changed: string[]; skipped: string[] } {
  const { files, skipped } = homeHooks(home, dojoDir);
  const changed: string[] = [];
  for (const [path, text] of files) {
    const abs = join(home, path);
    if (existsSync(abs) && readFileSync(abs, "utf8") === text) continue;
    changed.push(path);
    if (!check) {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, text);
    }
  }
  changed.push(...sync(home, pluginDir, [], check, homeLayout(dojoDir)));
  return { changed, skipped };
}

const run = (cmd: string[]) => {
  const r = Bun.spawnSync({ cmd, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
};
const json = (cmd: string[]): Json[] => {
  try {
    return JSON.parse(run(cmd).out || "[]");
  } catch {
    return [];
  }
};
const same = (a: string, b: string) => {
  try {
    return realpathSync(a) === realpathSync(b) || a === b;
  } catch {
    return a === b;
  }
};

/**
 * The `claude plugin` commands that put this dojo in Claude Code: the `kontent`
 * marketplace at the installed release (moved there if it pointed elsewhere,
 * such as a repo's tools/dojo), then dojo@kontent at user scope, installed or updated.
 */
export function claudeSteps(marketplaces: Json[], plugins: Json[], dojoDir: string, version: string): string[][] {
  const steps: string[][] = [];
  const market = marketplaces.find((m) => m.name === "kontent");
  const add = ["claude", "plugin", "marketplace", "add", dojoDir, "--scope", "user"];
  if (!market) steps.push(add);
  else if (market.source !== "directory" || !same(market.path ?? "", dojoDir)) {
    steps.push(["claude", "plugin", "marketplace", "remove", "kontent"], add);
  } else steps.push(["claude", "plugin", "marketplace", "update", "kontent"]);
  const mine = plugins.find((p) => p.id === "dojo@kontent" && p.scope === "user");
  if (!mine) steps.push(["claude", "plugin", "install", "dojo@kontent", "--scope", "user"]);
  else if (mine.version !== version || steps.length > 1) steps.push(["claude", "plugin", "update", "dojo@kontent", "--scope", "user"]);
  return steps;
}

/** Sets up Claude Code, or with `check` says what it would run. Returns lines to show and whether it is up to date. */
export function claudeSetup(dojoDir: string, version: string, check = false): { lines: string[]; current: boolean } {
  if (!Bun.which("claude")) return { lines: ["Claude Code: not installed, skipped."], current: true };
  const steps = claudeSteps(
    json(["claude", "plugin", "marketplace", "list", "--json"]),
    json(["claude", "plugin", "list", "--json"]),
    dojoDir,
    version,
  );
  const changing = steps.filter((s) => s[3] !== "update" || s[2] !== "marketplace");
  if (check) {
    return {
      lines: changing.length ? [`Claude Code: would run ${changing.map((s) => s.join(" ")).join("; ")}`] : [`Claude Code: dojo ${version} is installed.`],
      current: !changing.length,
    };
  }
  const lines: string[] = [];
  for (const step of steps) {
    const r = run(step);
    if (!r.ok) {
      lines.push(`Claude Code: \`${step.join(" ")}\` failed: ${r.err.split("\n").at(-1)}`);
      return { lines, current: false };
    }
  }
  lines.push(
    changing.length
      ? `Claude Code: dojo ${version} installed for every project (claude plugin, user scope). Restart Claude Code to load it.`
      : `Claude Code: dojo ${version} was already installed.`,
  );
  return { lines, current: true };
}

/** Remembers that setup ran, so the installer runs it again on upgrade. */
export function markSetup(version: string, dojoDir: string, home = dojoHome()) {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "setup.json"), `${JSON.stringify({ version, dojoDir, at: new Date().toISOString() }, null, 2)}\n`);
}
