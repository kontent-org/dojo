// @ts-check
import { readFileSync } from "node:fs";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

// The sidebar follows the README's reading order (scripts/pages.ts writes pages.json).
const { pages } = JSON.parse(readFileSync(new URL("./src/content/pages.json", import.meta.url), "utf8"));
const groups = [...new Set(pages.map((p) => p.group))];

export default defineConfig({
  // The deployed address (Cloudflare Pages), when known: it gives the sitemap and canonical links.
  ...(process.env.DOCS_SITE ? { site: process.env.DOCS_SITE } : {}),
  integrations: [
    starlight({
      title: "dojo",
      description: "Kontent's internal tool for learning by building.",
      favicon: "/favicon.svg",
      social: [{ icon: "github", label: "kontent-org/dojo", href: "https://github.com/kontent-org/dojo" }],
      editLink: { baseUrl: "https://github.com/kontent-org/dojo/edit/main/README.md?" },
      lastUpdated: false,
      pagination: true,
      customCss: ["@fontsource-variable/archivo/wdth.css", "@fontsource-variable/jetbrains-mono", "./src/styles/dojo.css"],
      components: {
        PageTitle: "./src/components/PageTitle.astro",
        SiteTitle: "./src/components/SiteTitle.astro",
        ThemeProvider: "./src/components/ThemeProvider.astro",
      },
      // Code blocks: ec.config.mjs (its colours are functions, which the <Code> component needs there).
      sidebar: groups.map((label) => ({
        label,
        items: pages.filter((p) => p.group === label).map((p) => ({ slug: p.slug, label: p.title })),
      })),
    }),
  ],
});
