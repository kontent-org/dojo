#!/usr/bin/env node
// The `dojo` command of an npm, pnpm, yarn or bun install. dojo runs on Bun,
// so this finds Bun and runs dojo with it; it only needs Node to start.
//
// After an upgrade, it runs `dojo setup` once, if you had run it, so your
// agents follow the new version (npm and pnpm don't run install scripts for
// everyone). An install from install.sh (~/.dojo/current) does that itself.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(pkg, "scripts", "dojo.ts");
const args = process.argv.slice(2);
const bun = process.versions.bun ? process.execPath : "bun";

// Ctrl-C reaches Bun too; this process waits for it to finish instead of leaving it behind.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});

function run(argv, quiet = false) {
  const r = spawnSync(bun, [script, ...argv], { stdio: quiet ? ["inherit", "ignore", "inherit"] : "inherit" });
  if (r.error && r.error.code === "ENOENT") {
    console.error(
      "dojo runs on Bun, which isn't installed (or isn't on your PATH).\n" +
        "Install it: curl -fsSL https://bun.sh/install | bash   (or: npm install -g bun)\n" +
        "Then run dojo again.",
    );
    process.exit(1);
  }
  if (r.error) throw r.error;
  return r.status ?? 1;
}

/** Whether setup ran for an older version (or a folder that is gone), and this install is the one that set it up. */
function setupIsBehind() {
  const home = process.env.DOJO_HOME || join(homedir(), ".dojo");
  const mark = join(home, "setup.json");
  if (!existsSync(mark) || existsSync(join(home, "current"))) return false;
  try {
    const done = JSON.parse(readFileSync(mark, "utf8"));
    const version = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version;
    return done.version !== version || !existsSync(done.dojoDir || "");
  } catch {
    return false;
  }
}

if (args[0] !== "setup" && setupIsBehind()) {
  console.error("dojo was upgraded: updating your agents (dojo setup)...");
  if (run(["setup"], true) !== 0) console.error("dojo setup failed: run `dojo setup` again.");
}
process.exit(run(args));
