# dojo's docs site

The docs at a glance, for the team: [Astro Starlight](https://starlight.astro.build), built from the repo's `README.md`. Each `## ` section of the README is a page (`scripts/pages.ts`), so **edit the README, not this folder**, to change what the docs say. `GROUPS` in `scripts/pages.ts` sets the reading order; a new README section shows up on its own, under "More", until it's placed there.

```bash
cd site
bun install
bun run dev        # http://localhost:4321
bun run build      # dist/, with the search index
bun test           # the README split
```

The look is a Swiss poster series: one grid, paper and ink, red only for where you are (`src/styles/dojo.css`, `src/components/`). Each page's figure is drawn from its number (`Figure.astro`).

## Deploying, team only

The site deploys to Cloudflare Pages from `.github/workflows/docs.yml`, which does nothing until it's set up. **Put Cloudflare Access in front before the first deploy**: a Pages site is public until then.

1. In Cloudflare, create a Pages project (Workers & Pages → Create → Pages → Direct Upload), e.g. `dojo-docs`. Note its `*.pages.dev` address.
2. In Zero Trust → Access → Applications, add a **Self-hosted** application for that address (and `*.dojo-docs.pages.dev`, the preview deploys) with a policy that allows the team: e.g. emails ending in your company domain, or a GitHub organization login for `kontent-org`. Check that the address now asks for a login.
3. Create an API token with **Cloudflare Pages: Edit**, and in this repo's Settings → Secrets and variables → Actions add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and the variables `CLOUDFLARE_PAGES_PROJECT` (the project name) and, optionally, `DOCS_SITE` (its address, for the sitemap).
4. Run the Docs workflow (Actions → Docs → Run workflow). Every push to `main` that changes the README or `site/` deploys again.
