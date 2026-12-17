import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { briefCommand, guardCommand, init, plan } from "./init";

/** A repo that already has its own hooks and settings, as kontent does. */
function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "dojo-init-"));
  mkdirSync(join(root, ".claude"));
  mkdirSync(join(root, ".codex"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app", scripts: { test: "bun test" } }));
  writeFileSync(
    join(root, ".claude/settings.json"),
    JSON.stringify({ enabledPlugins: { "expo@official": true }, hooks: { Stop: [{ hooks: [{ command: "keep me" }] }] } }),
  );
  writeFileSync(
    join(root, ".codex/hooks.json"),
    JSON.stringify({
      hooks: {
        SessionStart: [
          { hooks: [{ command: "bun scripts/context.ts brief" }] },
          { hooks: [{ command: "bun plugins/dojo/scripts/dojo.ts brief --hook" }] },
        ],
      },
    }),
  );
  writeFileSync(join(root, ".gitignore"), "node_modules/");
  return root;
}

const read = (root: string, path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));

describe("init", () => {
  test("adds the script, the plugin and every agent's hooks, keeping what was there", () => {
    const root = repo();
    init(root, "tools/dojo");

    expect(read(root, "package.json")).toEqual({
      name: "app",
      scripts: { test: "bun test", dojo: "bun tools/dojo/scripts/dojo.ts" },
    });

    const claude = read(root, ".claude/settings.json");
    expect(claude.extraKnownMarketplaces.kontent.source).toEqual({ source: "directory", path: "./tools/dojo" });
    expect(claude.enabledPlugins).toEqual({ "expo@official": true, "dojo@kontent": true });
    expect(claude.hooks.Stop[0].hooks[0].command).toBe("keep me");

    const codex = read(root, ".codex/hooks.json").hooks;
    expect(codex.SessionStart.map((h: any) => h.hooks[0].command)).toEqual([
      "bun scripts/context.ts brief",
      briefCommand("tools/dojo"),
    ]);
    expect(codex.PreToolUse[0].hooks[0].command).toBe(guardCommand("tools/dojo"));

    const gemini = read(root, ".gemini/settings.json");
    expect(gemini.context.fileName).toContain("AGENTS.md");
    expect(gemini.hooks.BeforeTool[0].matcher).toBe("write_file|replace|edit|run_shell_command");

    const copilot = read(root, ".github/hooks/dojo.json");
    expect(copilot.hooks.sessionStart[0].bash).toContain("--format copilot");
    expect(copilot.hooks.preToolUse[0].bash).toBe(guardCommand("tools/dojo"));

    expect(readFileSync(join(root, ".gitignore"), "utf8")).toBe("node_modules/\n\n# dojo play's warm-ups\nsandbox/\n");
  });

  test("running it again changes nothing", () => {
    const root = repo();
    init(root, "tools/dojo");
    expect(init(root, "tools/dojo")).toEqual([]);
  });

  test("a repo with no package.json gets a private one", () => {
    const root = mkdtempSync(join(tmpdir(), "dojo-init-"));
    expect(JSON.parse(plan(root, "vendor/dojo").get("package.json")!)).toEqual({
      private: true,
      scripts: { dojo: "bun vendor/dojo/scripts/dojo.ts" },
    });
  });

  test("the hooks run from the repo root and let everything through when dojo or bun is missing", () => {
    expect(guardCommand("tools/dojo")).toBe(
      'cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" && { [ ! -f tools/dojo/scripts/dojo.ts ] || ! command -v bun >/dev/null || bun tools/dojo/scripts/dojo.ts guard; }',
    );
    expect(briefCommand("tools/dojo")).toEndWith("brief --hook || true");
  });
});

describe("submoduleUrl", () => {
  test("relative within the org, so it follows the repo's own protocol", () => {
    const { submoduleUrl } = require("./init");
    expect(submoduleUrl("git@github.com:kontent-org/kontent.git")).toBe("../dojo.git");
    expect(submoduleUrl("https://github.com/kontent-org/web")).toBe("../dojo.git");
    expect(submoduleUrl("git@github.com:someone/app.git")).toBe("git@github.com:kontent-org/dojo.git");
    expect(submoduleUrl("https://github.com/someone/app.git")).toBe("https://github.com/kontent-org/dojo.git");
    expect(submoduleUrl("")).toBe("https://github.com/kontent-org/dojo.git");
  });
});
