---
version: 1
slug: "site"
primary_target: "site"
related_targets: []
---

# Surface: dojo docs site (site/)

Mode: Read. Audience: Kontent developers installing and using dojo; maintainers second. Job: find how to install, set up agents, use the TUI and models, look up a command. Content: the repo README, split into pages at build; never invented claims. Constraints: Astro Starlight, static, Cloudflare Pages behind Cloudflare Access; standard docs navigation (sidebar, search, on-this-page, prev/next) stays.

## Direction contract

THESIS: dojo's docs as one series of Swiss concert posters on a single modular grid: every page is a poster in the series, calm and objective, told apart by its own geometric figure, never by layout. It refuses the slate-dark, blue-accent docs template.

OWN-WORLD: Unprinted paper white #F2F2F0 ground, ink black #0A0A0A, signal red #E30613 reserved for the current selection only (current page in the nav, the active heading, the primary action). Neutral grays #B2B2B2 / #E0E0E0 for rules and quiet text. Archivo: condensed caps for labels and nav, heavy tight display for page titles, regular width for body. Hairline black rules divide modules; no rounded cards, no shadows. Each page owns a figure of bars and quarter arcs generated from its number.

STORY: The reader sees where they are in the series (page number, red bar in the nav), reads the answer in a calm column, and moves on by the numbered next/previous.

FIRST VIEWPORT: Top rule-bar header with "dojo" wordmark, section links in condensed caps, search. Left: numbered page list in condensed caps, current page marked by a red filled block, white text (no side bars). Centre: title set very large flush left (tight tracking), the page's figure at the right edge of the title module, then the reading column (~66ch, 17px). Right: "On this page" list. Home page: title "dojo" huge, the README's one-line purpose as the lede, install command as the primary action block, and the series index as a numbered poster grid.

FORM: Swiss International Style poster wall (catalog challenger design-canon-swiss-grid-poster-wall), chosen over the assigned jeepney route board; not on my ordered list. seed:02debeb8e36c256f

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
