/**
 * install.sh, end to end, from a local release file: what the release
 * workflow builds (git archive), checked against SHA256SUMS, installed into a
 * scratch home, and run through the `dojo` command it writes.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = import.meta.dir;
const VERSION = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;

/** A release file like the workflow's, and its SHA256SUMS, in a scratch folder. */
function release(tamper = false): string {
  const dir = mkdtempSync(join(tmpdir(), "dojo-release-"));
  const name = `dojo-${VERSION}.tar.gz`;
  const made = Bun.spawnSync({
    cmd: ["git", "archive", "--format=tar.gz", `--prefix=dojo-${VERSION}/`, "-o", join(dir, name), "HEAD"],
    cwd: ROOT,
  });
  expect(made.exitCode).toBe(0);
  const sum = createHash("sha256").update(readFileSync(join(dir, name))).digest("hex");
  writeFileSync(join(dir, "SHA256SUMS"), `${tamper ? "0".repeat(64) : sum}  ${name}\n`);
  return join(dir, name);
}

function install(tarball: string, prepare?: (home: string) => void, extra: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), "dojo-home-"));
  prepare?.(home);
  const env = {
    ...process.env,
    ...extra,
    HOME: home,
    DOJO_TARBALL: tarball,
    DOJO_HOME: join(home, ".dojo"),
    DOJO_BIN_DIR: join(home, "bin"),
  };
  const run = Bun.spawnSync({ cmd: ["sh", join(ROOT, "install.sh")], env, stdout: "pipe", stderr: "pipe" });
  return { home, run, err: run.stderr.toString() };
}

describe("install.sh", () => {
  test("once dojo setup has run, an upgrade runs it again: the agents follow the release", () => {
    // No `claude` on this PATH, so Claude Code is skipped and the real one is never touched.
    const path = `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`;
    const { home, run, err } = install(
      release(),
      (h) => {
        mkdirSync(join(h, ".dojo"), { recursive: true });
        writeFileSync(join(h, ".dojo/setup.json"), "{}");
      },
      { PATH: path },
    );
    const out = run.stdout.toString();
    expect(run.exitCode, err).toBe(0);
    expect(err).toContain("updating your agents");
    expect(out).toContain("Claude Code: not installed, skipped.");
    expect(readFileSync(join(home, ".agents/skills/dojo-tasks/SKILL.md"), "utf8")).toContain("name: dojo-tasks");
    expect(readFileSync(join(home, ".codex/hooks.json"), "utf8")).toContain(`${join(home, ".dojo/current")}/scripts/dojo.ts`);
    expect(JSON.parse(readFileSync(join(home, ".dojo/setup.json"), "utf8")).version).toBe(VERSION);
  });

  test("before dojo setup has run, it only says to run it", () => {
    const { home, run, err } = install(release());
    expect(run.exitCode, err).toBe(0);
    expect(err).toContain("dojo setup");
    expect(existsSync(join(home, ".agents"))).toBe(false);
  });

  test("installs a checked release and a dojo command that runs it", () => {
    const { home, run, err } = install(release());
    expect(run.exitCode, err).toBe(0);
    expect(err).toContain(`installed dojo ${VERSION}`);
    expect(readFileSync(join(home, ".dojo/current/package.json"), "utf8")).toContain(`"version": "${VERSION}"`);

    // Outside any repo, the command runs the installed copy.
    const away = mkdtempSync(join(tmpdir(), "dojo-away-"));
    const v = Bun.spawnSync({ cmd: [join(home, "bin/dojo"), "version"], cwd: away, stdout: "pipe" });
    expect(v.stdout.toString()).toStartWith(`dojo ${VERSION} (${join(realpathSync(home), ".dojo/versions", VERSION)}`);
  }, 60_000);

  test("in a repo that pins its own dojo, the command runs that one", () => {
    const { home } = install(release());
    const repo = mkdtempSync(join(tmpdir(), "dojo-repo-"));
    Bun.spawnSync({ cmd: ["git", "init", "-q"], cwd: repo });
    mkdirSync(join(repo, "tools/dojo/scripts"), { recursive: true });
    writeFileSync(join(repo, "tools/dojo/scripts/dojo.ts"), 'console.log("the repo\'s own");');
    const v = Bun.spawnSync({ cmd: [join(home, "bin/dojo"), "version"], cwd: repo, stdout: "pipe" });
    expect(v.stdout.toString().trim()).toBe("the repo's own");
  }, 60_000);

  test("refuses a release whose checksum doesn't match", () => {
    const { run, err } = install(release(true));
    expect(run.exitCode).toBe(1);
    expect(err).toContain("doesn't match its checksum");
  }, 60_000);

  test("is plain ASCII, with every variable braced, so no shell reads text as part of a name", () => {
    const script = readFileSync(join(ROOT, "install.sh"), "utf8");
    expect(/[^\x00-\x7F]/.test(script)).toBe(false);
    // Only $1, $?, $@, $(…), ${…} and escaped \$ in the launcher it writes.
    expect(script.match(/(?<!\\)\$[A-Za-z_]/g)).toBeNull();
  });
});
