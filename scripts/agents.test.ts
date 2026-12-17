import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS, agentSkill, frontmatter, generate, opencodeConfig, sync } from "./agents";

/** A plugin with two skills, one with an extra file. */
function plugin(): string {
  const dir = mkdtempSync(join(tmpdir(), "dojo-plugin-"));
  mkdirSync(join(dir, "skills/hint"), { recursive: true });
  mkdirSync(join(dir, "skills/tutor"), { recursive: true });
  writeFileSync(
    join(dir, "skills/hint/SKILL.md"),
    '---\nname: hint\ndescription: The next hint: one rung.\nargument-hint: "[step]"\nallowed-tools: Read, Bash(bun run dojo:*)\n---\n\n# /dojo:hint\n\nThey said: $ARGUMENTS\n',
  );
  writeFileSync(join(dir, "skills/hint/ladder.md"), "# Rungs\n");
  writeFileSync(join(dir, "skills/tutor/SKILL.md"), "---\nname: tutor\ndescription: The rules.\n---\n\nTeach.\n");
  return dir;
}

describe("agentSkill", () => {
  test("named dojo-<name>, Claude-only fields dropped, commands turned into skill names", () => {
    const md = agentSkill({
      name: "hint",
      frontmatter: frontmatter(readFileSync(join(plugin(), "skills/hint/SKILL.md"), "utf8")).fields,
      body: "\n# /dojo:hint\n\nThey said: $ARGUMENTS\n",
      extras: new Map(),
    });
    const fm = frontmatter(md).fields;
    expect(fm.name).toBe("dojo-hint");
    expect(fm.description).toBe("The next hint: one rung.");
    expect(fm["argument-hint"]).toBe("[step]");
    expect(fm["allowed-tools"]).toBeUndefined();
    expect(md).toContain("# dojo-hint\n\nThey said: (their request)");
  });
});

describe("generate", () => {
  test("skills for Codex, OpenCode and Gemini, and for Copilot; commands only for command skills", () => {
    const files = generate(plugin(), []);
    expect(files.has(".agents/skills/dojo-hint/SKILL.md")).toBe(true);
    expect(files.has(".agents/skills/dojo-hint/ladder.md")).toBe(true);
    expect(files.has(".github/skills/dojo-tutor/SKILL.md")).toBe(true);
    expect(files.get(".gemini/commands/dojo/hint.toml")).toContain("What they said: {{args}}");
    expect(files.get(".opencode/commands/dojo/hint.md")).toContain("What they said: $ARGUMENTS");
    expect(files.has(".cursor/commands/dojo-hint.md")).toBe(true);
    expect(files.has(".gemini/commands/dojo/tutor.toml")).toBe(false);
    expect(COMMANDS).not.toContain("tutor");
  });
});

describe("opencodeConfig", () => {
  test("denies agent unlocks always, and writes to reserved files of active exercises only", () => {
    const parse = (text: string) => JSON.parse(text.replace(/^\/\/.*$/gm, ""));
    const none = parse(opencodeConfig([]));
    expect(none.permissions).toEqual([{ action: "shell", resource: "*dojo* unlock*", effect: "deny" }]);

    const rules = parse(
      opencodeConfig([
        { id: "a", state: "active", reserved: ["engine/ingest/src/validate.rs"] },
        { id: "b", state: "unlocked", reserved: ["other.rs"] },
      ]),
    ).permissions;
    expect(rules).toContainEqual({ action: "edit", resource: "*engine/ingest/src/validate.rs", effect: "deny" });
    expect(rules).toContainEqual({ action: "shell", resource: "*sed -i*src/validate.rs*", effect: "deny" });
    expect(JSON.stringify(rules)).not.toContain("other.rs");
  });
});

describe("sync", () => {
  test("writes, then finds nothing to do, and removes what it no longer generates", () => {
    const dir = plugin();
    const root = mkdtempSync(join(tmpdir(), "dojo-root-"));
    expect(sync(root, dir, [], true).length).toBeGreaterThan(0);
    sync(root, dir, []);
    expect(sync(root, dir, [], true)).toEqual([]);

    mkdirSync(join(root, ".agents/skills/dojo-gone"), { recursive: true });
    writeFileSync(join(root, ".agents/skills/dojo-gone/SKILL.md"), "old");
    mkdirSync(join(root, ".agents/skills/impeccable"), { recursive: true });
    writeFileSync(join(root, ".agents/skills/impeccable/SKILL.md"), "not ours");
    expect(sync(root, dir, [], true)).toEqual([".agents/skills/dojo-gone/SKILL.md"]);
    sync(root, dir, []);
    expect(existsSync(join(root, ".agents/skills/dojo-gone/SKILL.md"))).toBe(false);
    expect(existsSync(join(root, ".agents/skills/impeccable/SKILL.md"))).toBe(true);
  });
});
