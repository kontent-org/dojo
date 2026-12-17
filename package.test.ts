import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = import.meta.dir;
const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
const node = Bun.which("node");
// Node and Bun, without Claude Code or anything else from this machine.
const PATH = [node && dirname(node), dirname(process.execPath), "/usr/bin", "/bin"].filter(Boolean).join(":");

function launcher(home: string, args: string[]) {
  const r = Bun.spawnSync({
    cmd: [node!, join(ROOT, "bin/dojo.js"), ...args],
    env: { HOME: home, DOJO_HOME: join(home, ".dojo"), PATH },
    cwd: home,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

describe("the npm package", () => {
  test("holds the CLI, the TUI, the plugin and the launcher, and no tests", () => {
    const r = Bun.spawnSync({ cmd: ["npm", "pack", "--dry-run", "--json"], cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    const files: string[] = JSON.parse(r.stdout.toString())[0].files.map((f: { path: string }) => f.path);
    for (const f of ["bin/dojo.js", "scripts/dojo.ts", "scripts/tui.tsx", "scripts/frugal.ts", ".claude-plugin/plugin.json", "hooks/hooks.json", "skills/tasks/SKILL.md"]) {
      expect(files).toContain(f);
    }
    expect(files.filter((f) => /\.test\.tsx?$/.test(f))).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.name).toBe("@kontent-org/dojo");
    expect(pkg.publishConfig.registry).toBe("https://npm.pkg.github.com");
  });

  test.skipIf(!node)("the launcher runs dojo with Bun", () => {
    const home = mkdtempSync(join(tmpdir(), "dojo-pkg-"));
    const r = launcher(home, ["version"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`dojo ${VERSION}`);
    expect(existsSync(join(home, ".dojo/setup.json"))).toBe(false);
  });

  test.skipIf(!node)("after an upgrade it runs dojo setup once, if setup had run", () => {
    const home = mkdtempSync(join(tmpdir(), "dojo-pkg-"));
    mkdirSync(join(home, ".dojo"));
    writeFileSync(join(home, ".dojo/setup.json"), JSON.stringify({ version: "0.0.1", dojoDir: "/gone" }));
    const first = launcher(home, ["version"]);
    expect(first.code).toBe(0);
    expect(first.err).toContain("updating your agents");
    expect(JSON.parse(readFileSync(join(home, ".dojo/setup.json"), "utf8"))).toMatchObject({ version: VERSION, dojoDir: ROOT });
    expect(existsSync(join(home, ".codex/hooks.json"))).toBe(true);
    const again = launcher(home, ["version"]);
    expect(again.err).not.toContain("updating your agents");
  });

  test.skipIf(!node)("an install.sh install (~/.dojo/current) is left to install.sh", () => {
    const home = mkdtempSync(join(tmpdir(), "dojo-pkg-"));
    mkdirSync(join(home, ".dojo"));
    symlinkSync(ROOT, join(home, ".dojo/current"));
    writeFileSync(join(home, ".dojo/setup.json"), JSON.stringify({ version: "0.0.1", dojoDir: "/gone" }));
    expect(launcher(home, ["version"]).err).not.toContain("updating your agents");
  });
});
