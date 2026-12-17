# dojo

Kontent's internal tool: a Claude Code plugin and a CLI that reserve code for a person to write, with agents as tutors. [README.md](README.md) says what it does and how each part is laid out.

## Commands

```bash
bun install
bun run test         # all tests
bun run typecheck
claude plugin validate .
```

## Rules

- **The skills in `skills/` are the one source** for every agent. Repos that use dojo get generated copies (`dojo sync`); never hand-edit those, change the skill here. Skill text stays agent-neutral apart from slash-command names, which `sync` rewrites.
- **The hooks never block by accident.** `guard` exits 2 only to refuse a write to reserved code or an agent's `dojo unlock`; on any error of its own it exits 0. `brief --hook` always exits 0. Keep both runnable without `bun install` (the Claude SDK is loaded only when Claude is asked).
- **No answers from models.** `dojo hint|debug|review|ask` keep the redaction of code blocks on the exercise's own names. Don't weaken it for a better-looking answer.
- **Releases are tags.** Bump `version` in `package.json` and `.claude-plugin/plugin.json` together (a test checks); once merged, tag `main` `v<version>` and push the tag. The release workflow publishes the tarball, `SHA256SUMS` and `install.sh` (README, "Releasing"). Then move each repo's `tools/dojo` submodule.
- **`install.sh` is POSIX sh** and runs piped from `curl`: no bashisms, no jq (it parses JSON with bun), and it never installs a download whose checksum doesn't match. `install.test.ts` runs it end to end.
- **Done means checked**: `bun run typecheck`, `bun run test`, and `claude plugin validate .` when the plugin's files change.
- **Every change goes through a branch and a pull request** into `main`. Never merge your own.
