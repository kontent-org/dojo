import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeCommands } from "./init";
import { claudeSteps, dojoDirFor, homeHooks, setupFiles } from "./setup";

const PLUGIN = join(import.meta.dir, "..");
const scratch = () => mkdtempSync(join(tmpdir(), "dojo-setup-"));

/** A repo with one active exercise that reserves src/core.rs. */
function repo(): string {
  const dir = scratch();
  Bun.spawnSync({ cmd: ["git", "init", "-q"], cwd: dir });
  mkdirSync(join(dir, "docs/learning/exercises"), { recursive: true });
  writeFileSync(
    join(dir, "docs/learning/exercises/core.json"),
    JSON.stringify({
      id: "core",
      title: "The core",
      owner: "ana",
      state: "active",
      reserved: ["src/core.rs"],
      tests: { runner: "cargo", file: "tests/core.rs", run: ["cargo", "test"] },
      steps: [],
    }),
  );
  return dir;
}

const sh = (command: string, cwd: string, stdin: string) =>
  Bun.spawnSync({ cmd: ["sh", "-c", command], cwd, stdin: new TextEncoder().encode(stdin), stdout: "pipe", stderr: "pipe" });

const writeCore = (dir: string) => JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(dir, "src/core.rs") }, cwd: dir });

describe("setup's files", () => {
  test("skills, commands and hooks for every agent, under the home folder, pointing at the installed dojo", () => {
    const home = scratch();
    const { changed, skipped } = setupFiles(home, PLUGIN, "/opt/dojo");
    expect(skipped).toEqual([]);
    for (const path of [
      ".agents/skills/dojo-tasks/SKILL.md",
      ".copilot/skills/dojo-tasks/SKILL.md",
      ".gemini/commands/dojo/tasks.toml",
      ".config/opencode/commands/dojo/tasks.md",
      ".cursor/commands/dojo-tasks.md",
      ".config/opencode/plugins/dojo.js",
      ".codex/hooks.json",
      ".gemini/settings.json",
      ".copilot/hooks/dojo.json",
    ]) {
      expect(changed).toContain(path);
      expect(existsSync(join(home, path))).toBe(true);
    }
    expect(readFileSync(join(home, ".gemini/commands/dojo/tasks.toml"), "utf8")).toContain("~/.agents/skills/dojo-tasks/SKILL.md");
    expect(readFileSync(join(home, ".codex/hooks.json"), "utf8")).toContain("/opt/dojo/scripts/dojo.ts");
    expect(readFileSync(join(home, ".config/opencode/plugins/dojo.js"), "utf8")).toContain('"/opt/dojo/scripts/dojo.ts"');
    // Nothing for a repo: no opencode.jsonc, no repo-level folders.
    expect(existsSync(join(home, "opencode.jsonc"))).toBe(false);
    expect(existsSync(join(home, ".github"))).toBe(false);
  });

  test("running it again changes nothing, and --check agrees", () => {
    const home = scratch();
    setupFiles(home, PLUGIN, "/opt/dojo");
    expect(setupFiles(home, PLUGIN, "/opt/dojo").changed).toEqual([]);
    expect(setupFiles(home, PLUGIN, "/opt/dojo", true).changed).toEqual([]);
    expect(setupFiles(home, PLUGIN, "/opt/other", true).changed).toContain(".codex/hooks.json");
  });

  test("keeps the person's own skills, hooks and settings", () => {
    const home = scratch();
    mkdirSync(join(home, ".agents/skills/mine"), { recursive: true });
    writeFileSync(join(home, ".agents/skills/mine/SKILL.md"), "mine");
    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(join(home, ".codex/hooks.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "my-check" }] }] } }));
    mkdirSync(join(home, ".gemini"), { recursive: true });
    writeFileSync(join(home, ".gemini/settings.json"), JSON.stringify({ theme: "dark" }));
    setupFiles(home, PLUGIN, "/opt/dojo");
    expect(readFileSync(join(home, ".agents/skills/mine/SKILL.md"), "utf8")).toBe("mine");
    const codex = JSON.parse(readFileSync(join(home, ".codex/hooks.json"), "utf8"));
    expect(codex.hooks.PreToolUse.map((h: any) => h.hooks[0].command)).toEqual(["my-check", homeCommands("/opt/dojo").guard]);
    const gemini = JSON.parse(readFileSync(join(home, ".gemini/settings.json"), "utf8"));
    expect(gemini.theme).toBe("dark");
    expect(gemini.context).toBeUndefined();
    expect(gemini.hooks.BeforeTool).toHaveLength(1);
  });

  test("a hook file that isn't plain JSON is left alone and reported", () => {
    const home = scratch();
    mkdirSync(join(home, ".gemini"), { recursive: true });
    writeFileSync(join(home, ".gemini/settings.json"), "{ // mine\n}");
    const { skipped } = homeHooks(home, "/opt/dojo");
    expect(skipped).toEqual([".gemini/settings.json"]);
    setupFiles(home, PLUGIN, "/opt/dojo");
    expect(readFileSync(join(home, ".gemini/settings.json"), "utf8")).toBe("{ // mine\n}");
  });

  test("the hooks run the installed release when there is one, else this copy", () => {
    const home = scratch();
    expect(dojoDirFor(PLUGIN, home)).toBe(PLUGIN);
    mkdirSync(join(home, "current/scripts"), { recursive: true });
    writeFileSync(join(home, "current/scripts/dojo.ts"), "");
    expect(dojoDirFor(PLUGIN, home)).toBe(join(home, "current"));
  });
});

describe("the hooks, run for real", () => {
  const c = homeCommands(PLUGIN);

  test("in a repo with exercises, the guard refuses a write to reserved code", () => {
    const dir = repo();
    const r = sh(c.guard, dir, writeCore(dir));
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain("src/core.rs");
    expect(sh(c.guard, dir, JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(dir, "README.md") }, cwd: dir })).exitCode).toBe(0);
    expect(sh(c.brief(), dir, "").stdout.toString()).toContain("hookSpecificOutput");
  });

  test("in any other repo, they let everything through and say nothing", () => {
    const dir = scratch();
    Bun.spawnSync({ cmd: ["git", "init", "-q"], cwd: dir });
    expect(sh(c.guard, dir, writeCore(dir)).exitCode).toBe(0);
    const brief = sh(c.brief(), dir, "");
    expect(brief.exitCode).toBe(0);
    expect(brief.stdout.toString()).toBe("");
  });

  test("without dojo where the hooks point, they let everything through", () => {
    const dir = repo();
    const gone = homeCommands("/nowhere/dojo");
    expect(sh(gone.guard, dir, writeCore(dir)).exitCode).toBe(0);
    expect(sh(gone.brief(), dir, "").exitCode).toBe(0);
  });

  test("OpenCode's plugin refuses a write to reserved code, and lets the rest through", async () => {
    const home = scratch();
    setupFiles(home, PLUGIN, PLUGIN);
    const { DojoGuard } = await import(join(home, ".config/opencode/plugins/dojo.js"));
    const dir = repo();
    const hooks = await DojoGuard({ directory: dir, worktree: dir });
    const before = hooks["tool.execute.before"];
    await expect(before({ tool: "write" }, { args: { filePath: join(dir, "src/core.rs") } })).rejects.toThrow("src/core.rs");
    await expect(before({ tool: "write" }, { args: { filePath: join(dir, "notes.md") } })).resolves.toBeUndefined();
    const other = scratch();
    await expect((await DojoGuard({ directory: other }))["tool.execute.before"]({ tool: "write" }, { args: { filePath: join(other, "src/core.rs") } })).resolves.toBeUndefined();
  });
});

describe("Claude Code", () => {
  const market = (path: string) => ({ name: "kontent", source: "directory", path });
  const plugin = (scope: string, version = "0.5.0") => ({ id: "dojo@kontent", scope, version });

  test("first time: adds the release as the marketplace, installs for every project", () => {
    expect(claudeSteps([], [], "/home/a/.dojo/current", "0.5.0")).toEqual([
      ["claude", "plugin", "marketplace", "add", "/home/a/.dojo/current", "--scope", "user"],
      ["claude", "plugin", "install", "dojo@kontent", "--scope", "user"],
    ]);
  });

  test("moves the marketplace off a repo's tools/dojo, and installs at user scope beside a project install", () => {
    const steps = claudeSteps([market("/repo/tools/dojo")], [plugin("project", "0.4.0")], "/home/a/.dojo/current", "0.5.0");
    expect(steps.map((s) => s.slice(2, 4).join(" "))).toEqual(["marketplace remove", "marketplace add", "install dojo@kontent"]);
  });

  test("already there: refreshes the marketplace, and updates the plugin only when its version is behind", () => {
    const here = "/home/a/.dojo/current";
    expect(claudeSteps([market(here)], [plugin("user")], here, "0.5.0")).toEqual([["claude", "plugin", "marketplace", "update", "kontent"]]);
    expect(claudeSteps([market(here)], [plugin("user", "0.4.0")], here, "0.5.0").at(-1)).toEqual([
      "claude",
      "plugin",
      "update",
      "dojo@kontent",
      "--scope",
      "user",
    ]);
  });
});
