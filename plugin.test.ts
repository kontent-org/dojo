/**
 * The plugin's shape, checked in CI (which has no `claude plugin validate`):
 * the repo is its own marketplace, every skill is named after its folder and
 * says when to use it, the hooks run a script that exists, and the README's
 * slash commands are real skills.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const PLUGIN = import.meta.dir;
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** A SKILL.md's frontmatter fields, as flat strings. */
function frontmatter(text: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return {};
  return Object.fromEntries(
    m[1]
      .split("\n")
      .map((l) => /^([\w-]+):\s*(.*)$/.exec(l))
      .filter((x): x is RegExpExecArray => x !== null)
      .map((x) => [x[1], x[2].replace(/^"|"$/g, "")]),
  );
}

const skills = readdirSync(join(PLUGIN, "skills"));

describe("the dojo plugin", () => {
  test("the repo is the kontent marketplace, and lists itself as dojo", () => {
    const market = json(join(PLUGIN, ".claude-plugin/marketplace.json"));
    expect(market.name).toBe("kontent");
    const entry = market.plugins.find((p: { name: string }) => p.name === "dojo");
    expect(entry.source).toBe("./");
    expect(json(join(PLUGIN, entry.source, ".claude-plugin/plugin.json")).name).toBe("dojo");
  });

  test("the plugin and the package carry the same version", () => {
    expect(json(join(PLUGIN, ".claude-plugin/plugin.json")).version).toBe(json(join(PLUGIN, "package.json")).version);
  });

  test.each(skills)("skill %s is named after its folder and says when to use it", (dir) => {
    const fm = frontmatter(readFileSync(join(PLUGIN, "skills", dir, "SKILL.md"), "utf8"));
    expect(fm.name).toBe(dir);
    expect(fm.description?.length).toBeGreaterThan(40);
  });

  test("links between skill files resolve", () => {
    for (const dir of skills) {
      const folder = join(PLUGIN, "skills", dir);
      for (const file of readdirSync(folder).filter((f) => f.endsWith(".md"))) {
        const text = readFileSync(join(folder, file), "utf8");
        for (const [, target] of text.matchAll(/\]\(([^)#:]+\.md)\)/g)) {
          expect(existsSync(join(folder, target)), `${dir}/${file} → ${target}`).toBe(true);
        }
      }
    }
  });

  test("the hooks run the CLI that ships with the plugin", () => {
    const hooks = json(join(PLUGIN, "hooks/hooks.json")).hooks;
    const commands = Object.values(hooks)
      .flat()
      .flatMap((m) => (m as { hooks: { command: string }[] }).hooks.map((h) => h.command));
    expect(commands.length).toBe(2);
    for (const c of commands) expect(c).toContain('"${CLAUDE_PLUGIN_ROOT}/scripts/dojo.ts"');
    expect(existsSync(join(PLUGIN, "scripts/dojo.ts"))).toBe(true);
    expect(hooks.PreToolUse[0].matcher).toBe("Edit|Write|MultiEdit|NotebookEdit|Bash");
  });

  test("every slash command the README offers is a skill", () => {
    const readme = readFileSync(join(PLUGIN, "README.md"), "utf8");
    const offered = [...new Set([...readme.matchAll(/\/dojo:([a-z-]+)/g)].map((m) => m[1]))];
    expect(offered.length).toBeGreaterThan(4);
    for (const name of offered) expect(skills).toContain(name);
  });
});
