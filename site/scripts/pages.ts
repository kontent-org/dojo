/**
 * The docs' pages, from the repo's README: each `## ` section becomes a page,
 * so the site can't drift from the README. Runs before every dev and build
 * and writes src/content/docs/ (generated, not committed).
 *
 * A section the order below doesn't name still becomes a page, under
 * "More", so a new README section is never lost.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const REPO = "https://github.com/kontent-org/dojo";

/** Reading order, in groups: each title is a README `##` heading. */
export const GROUPS: { label: string; pages: string[] }[] = [
  { label: "Start", pages: ["Install", "Set up your agents", "The TUI", "Use it in a repo"] },
  { label: "Use", pages: ["The loop", "In Claude Code", "Your agents", "Any model, from the terminal", "How agents help", "Commands"] },
  { label: "Write exercises", pages: ["Writing a lesson", "Languages"] },
  { label: "Work on dojo", pages: ["Working on dojo"] },
];

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export type Page = { title: string; slug: string; n: number; group: string; body: string };
export type Site = { lede: string; intro: string; pages: Page[] };

/** Splits the README into the home page's text and one page per `##` section, numbered in reading order. */
export function split(readme: string): Site {
  // Headings inside code blocks are code, not sections.
  const lines = readme.split("\n");
  const sections: { title: string; lines: string[] }[] = [];
  let head: string[] = [];
  let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = !fence && /^## (.+)$/.exec(line);
    if (h) sections.push({ title: h[1].trim(), lines: [] });
    else if (sections.length) sections.at(-1)!.lines.push(line);
    else head.push(line);
  }
  head = head.filter((l) => !/^# /.test(l));
  const text = head.join("\n").trim();
  const [lede, ...rest] = text.split(/\n\s*\n/);

  const order = GROUPS.flatMap((g) => g.pages.map((title) => ({ title, group: g.label })));
  const known = sections.filter((s) => order.some((o) => o.title === s.title));
  const extra = sections.filter((s) => !order.some((o) => o.title === s.title));
  const sorted = [
    ...order.flatMap((o) => known.filter((s) => s.title === o.title).map((s) => ({ ...s, group: o.group }))),
    ...extra.map((s) => ({ ...s, group: "More" })),
  ];
  const pages = sorted.map((s, i) => ({ title: s.title, slug: slug(s.title), n: i + 1, group: s.group, body: s.lines.join("\n").trim() }));

  // Where every heading lives, for links between pages.
  const anchors = new Map<string, string>();
  for (const p of pages) {
    anchors.set(p.slug, `/${p.slug}/`);
    for (const m of p.body.matchAll(/^###+ (.+)$/gm)) anchors.set(slug(m[1]), `/${p.slug}/#${slug(m[1])}`);
  }
  const fix = (md: string) => links(md, anchors);
  return { lede: fix(lede ?? ""), intro: fix(rest.join("\n\n")), pages: pages.map((p) => ({ ...p, body: fix(p.body) })) };
}

/** README links made to work on the site: `#heading` to its page, a repo path to GitHub. */
export function links(md: string, anchors: Map<string, string>): string {
  return md.replace(/\]\((?!https?:|mailto:)([^)\s]+)\)/g, (_m, target: string) => {
    if (target.startsWith("#")) return `](${anchors.get(target.slice(1)) ?? target})`;
    return `](${REPO}/blob/main/${target.replace(/^\.\//, "")})`;
  });
}

const frontmatter = (data: Record<string, unknown>) =>
  `---\n${Object.entries(data)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join("\n")}\n---\n\n`;

/** The longest line a code block shows at full size; wider ones are set smaller to fit the column. */
export const WIDE = 80;

/**
 * A page's markdown as the site shows it. `### x` becomes `## x` (the page's
 * title is its only `#`), and a code block wider than `WIDE` is wrapped in
 * `<div class="dojo-wide">`, which sets it smaller rather than cutting it off.
 * Code blocks are left as they are otherwise: a `##` in one is not a heading.
 */
export function render(body: string): string {
  const out: string[] = [];
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(/^(\s*)(`{3,}|~{3,})/);
    if (!fence) {
      out.push(lines[i].replace(/^(#{3,6}) /, (_m, h: string) => `${h.slice(1)} `));
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !lines[end].trimStart().startsWith(fence[2])) end++;
    const block = lines.slice(i, end + 1);
    const wide = Math.max(0, ...block.slice(1, -1).map((l) => [...l].length)) > WIDE;
    if (wide) out.push('<div class="dojo-wide">', "");
    out.push(...block);
    if (wide) out.push("", "</div>");
    i = end;
  }
  return out.join("\n");
}

export function write(site: Site, dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const p of site.pages) {
    writeFileSync(
      join(dir, `${p.slug}.md`),
      frontmatter({ title: p.title, description: `${p.title}: dojo docs`, sidebar: { order: p.n }, n: p.n, group: p.group, ...(p.n === 1 ? { prev: false } : {}) }) +
        `${render(p.body)}\n`,
    );
  }
  writeFileSync(
    join(dir, "index.mdx"),
    frontmatter({ title: "dojo", description: site.lede.replace(/\*\*/g, ""), template: "splash", n: 0, group: "" }) +
      `import Cover from "../../components/Cover.astro";\nimport Series from "../../components/Series.astro";\n\n<Cover />\n\n${site.intro}\n\n<Series />\n`,
  );
  writeFileSync(join(dirname(dir), "pages.json"), `${JSON.stringify({ lede: site.lede, pages: site.pages.map(({ body: _b, ...p }) => p) }, null, 2)}\n`);
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const site = split(readFileSync(join(root, "..", "README.md"), "utf8"));
  write(site, join(root, "src", "content", "docs"));
  console.log(`${site.pages.length} pages from README.md`);
}
