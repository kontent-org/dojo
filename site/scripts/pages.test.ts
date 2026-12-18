import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO, WIDE, render, split, write } from "./pages";

const README = `# dojo

**The claim.** The rest of the lede.

More intro, see [the loop](#the-loop).

## The loop

Steps. Rules in [the rulebook](skills/new/lesson-rulebook.md) and [how agents help](#how-agents-help).

\`\`\`md
## Not a section
\`\`\`

## Install

### With npm

Install it.

## How agents help

Help.

## Something new

New section.
`;

describe("the docs come from the README", () => {
  const site = split(README);

  test("the lede, the intro, and one page per section in reading order; unknown sections go last, under More", () => {
    expect(site.lede).toBe("**The claim.** The rest of the lede.");
    expect(site.pages.map((p) => [p.n, p.title, p.group])).toEqual([
      [1, "Install", "Start"],
      [2, "The loop", "Use"],
      [3, "How agents help", "Use"],
      [4, "Something new", "More"],
    ]);
  });

  test("a heading inside a code block stays in the page", () => {
    expect(site.pages.find((p) => p.title === "The loop")?.body).toContain("## Not a section");
  });

  test("links to headings point at their page, and repo paths at GitHub", () => {
    expect(site.intro).toContain("](/the-loop/)");
    const loop = site.pages.find((p) => p.title === "The loop")!.body;
    expect(loop).toContain(`](${REPO}/blob/main/skills/new/lesson-rulebook.md)`);
    expect(loop).toContain("](/how-agents-help/)");
  });

  test("written pages: a subsection becomes the page's ##, and the home page uses the cover", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "dojo-docs-")), "docs");
    write(site, dir);
    expect(readdirSync(dir).sort()).toEqual(["how-agents-help.md", "index.mdx", "install.md", "something-new.md", "the-loop.md"]);
    const install = readFileSync(join(dir, "install.md"), "utf8");
    expect(install).toContain('title: "Install"');
    expect(install).toContain("n: 1");
    expect(install).toContain("\n## With npm\n");
    expect(readFileSync(join(dir, "index.mdx"), "utf8")).toContain("<Cover />");
  });

  test("rendering: subsections move up a level, but not inside code, and a too-wide block is marked", () => {
    expect(render("### Sub\n\n```md\n### kept\n```")).toBe("## Sub\n\n```md\n### kept\n```");
    const wide = `\`\`\`\n${"─".repeat(WIDE + 1)}\n\`\`\``;
    expect(render(wide)).toBe(`<div class="dojo-wide">\n\n${wide}\n\n</div>`);
    expect(render("```\nshort\n```")).toBe("```\nshort\n```");
  });

  test("every README section of the real README becomes a page", () => {
    const real = readFileSync(join(import.meta.dir, "../../README.md"), "utf8");
    const sections = [...real.matchAll(/^## (.+)$/gm)].length;
    expect(split(real).pages.length).toBeLessThanOrEqual(sections);
    expect(split(real).pages.length).toBeGreaterThan(5);
    expect(split(real).pages.filter((p) => p.group === "More")).toEqual([]);
  });
});
