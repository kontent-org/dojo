# dojo

Kontent's internal tool: a Claude Code plugin and a CLI that reserve code for a person to write, with agents as tutors. [README.md](README.md) says what it does and how each part is laid out.

## Commands

```bash
bun install
bun run test         # all tests, the docs site's included
(cd site && bun install && bun run build)   # the docs site, when README.md or site/ changes
bun run typecheck
claude plugin validate .
```

## Rules

- **The skills in `skills/` are the one source** for every agent. `dojo setup` writes each person's copies under their home folder (and `dojo sync` a pinned repo's); never hand-edit those, change the skill here.
- **A repo holds nothing of dojo but its exercises.** `setup` works per person, for every repo; nothing it does writes into a repo. Hooks act only where `docs/learning/exercises` exists, and cost other repos no more than that check. Skill text stays agent-neutral apart from slash-command names, which `sync` rewrites.
- **The hooks never block by accident.** `guard` exits 2 only to refuse a write to reserved code or an agent's `dojo unlock`; on any error of its own it exits 0. `brief --hook` always exits 0. Keep both runnable without `bun install` (the Claude SDK is loaded only when Claude is asked, and Ink and React only by `dojo ui`).
- **No answers from models.** `dojo hint|debug|review|ask` keep the redaction of code blocks on the exercise's own names. Don't weaken it for a better-looking answer.
- **Releases are tags.** Bump `version` in `package.json` and `.claude-plugin/plugin.json` together (a test checks); once merged, tag `main` `v<version>` and push the tag. The release workflow publishes the tarball, `SHA256SUMS` and `install.sh`, then `@kontent-org/dojo` to GitHub Packages (README, "Releasing"). Everyone then updates with the installer or their package manager; either reruns `setup`.
- **The npm package's `dojo` is `bin/dojo.js`**, plain Node with no dependencies: it finds Bun and runs `scripts/dojo.ts`, and reruns `setup` after an upgrade. `package.json`'s `files` decides what ships; `package.test.ts` checks it.
- **`install.sh` is POSIX sh** and runs piped from `curl`: no bashisms, no jq (it parses JSON with bun), and it never installs a download whose checksum doesn't match. `install.test.ts` runs it end to end.
- **Testing around code that doesn't compile (`scripts/aside.ts`) works on a copy only**, in `.git/dojo/aside/<id>/`, and the copy always builds in its own target folder: cargo names a workspace's crates by their path inside it, so a shared one lets the person's own build reuse what was built with code set aside. Never write a set-aside body into the person's files.
- **The docs site (`site/`) is made from `README.md`**: each `## ` section is a page, in the order `GROUPS` in `site/scripts/pages.ts` sets. Change what the docs say in the README, never in `site/src/content/docs` (generated, not committed). A new `## ` section needs a place in `GROUPS`; `site/scripts/pages.test.ts` fails until it has one. The site deploys only once Cloudflare Access protects it (`site/README.md`); its look is in `DESIGN.md`.
- **Done means checked**: `bun run typecheck`, `bun run test`, and `claude plugin validate .` when the plugin's files change.
- **Every change goes through a branch and a pull request** into `main`. Never merge your own.
