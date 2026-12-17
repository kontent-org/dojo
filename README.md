# dojo

**Kontent's internal tool for learning by building.** A Claude Code plugin and a CLI that reserve code for a person to write, with every agent as their tutor, debugger and test writer, never the author.


Some code is worth more written by a person than by an agent: the core of a new package, the heart of a feature, anything the team must understand well enough to debug at 2 a.m. For that code we work the other way round. **The agent sets up the work, the person writes the code, and the agent guides.**

dojo makes this a team habit instead of a favour each person asks of their own agent:

- An **exercise** reserves files for one person. It is a small JSON file in `docs/learning/exercises/`, committed, so everyone and every agent sees it.
- While it is active, every agent in the repo (Claude Code, Codex, Gemini CLI, Copilot, OpenCode, Cursor) **guides instead of writing**: it explains, hints, debugs, reviews and writes tests. A guard refuses its edits to the reserved files, whoever's agent it is (Cursor has only the rules: see "In other agents").
- The **tests are the specification**. `bun run dojo status` runs them and says what is done, what is next, and why the next one fails.
- The person can **unlock** an exercise when they need the agent to write it, and the reason goes on record.

## Install

dojo runs on [Bun](https://bun.sh). This repo is private, so every download needs your GitHub login: the GitHub CLI's (`gh auth login`), or a token in `GITHUB_TOKEN`.

```bash
curl -fsSL -H "Authorization: Bearer $(gh auth token)" -H "Accept: application/vnd.github.raw" \
  https://api.github.com/repos/kontent-org/dojo/contents/install.sh | sh
```

or, with the GitHub CLI alone:

```bash
gh release download -R kontent-org/dojo -p install.sh -O - | sh
```

It installs the latest [release](https://github.com/kontent-org/dojo/releases) into `~/.dojo` and a `dojo` command into `~/.local/bin`, after checking the download against the release's `SHA256SUMS`. `DOJO_VERSION=v0.3.0` installs a given release; running it again updates. `dojo version` says which one you run. To uninstall: `rm -rf ~/.dojo ~/.local/bin/dojo`.

In a repo that pins its own dojo (`tools/dojo`), the `dojo` command runs that one, so everyone on the repo runs the same version (`DOJO_GLOBAL=1` runs yours instead).

To download a release by hand, take `dojo-<version>.tar.gz` from [Releases](https://github.com/kontent-org/dojo/releases) (or `gh release download v0.3.0 -R kontent-org/dojo`), and run `install.sh` beside it with `DOJO_TARBALL=dojo-<version>.tar.gz sh install.sh`.

## Add dojo to a repo

In the repo:

```bash
dojo init
```

It adds dojo as a git submodule at `tools/dojo`, pinned to the release you run (`../dojo.git` for a kontent-org repo, so it follows the repo's own SSH or HTTPS). Then it writes:
- `package.json`'s `dojo` script;
- `.claude/settings.json` (dojo's folder as the `kontent` marketplace, `dojo@kontent` on);
- `.codex/hooks.json`, `.gemini/settings.json` and `.github/hooks/dojo.json`;
- `sandbox/` in `.gitignore`.

It merges into files that exist, replacing only its own hooks, so running it again changes nothing. Then it runs `dojo sync` for every agent's skills and commands. Add the line it prints to `AGENTS.md`, and commit.

Why a submodule and not a package: dojo is private, and a private git dependency fails every `bun install` that can't reach it, such as Expo's cloud builds and CI. Clones skip submodules unless asked, so nothing else needs access. To fetch it on install, add a `postinstall` that runs `git submodule update --init tools/dojo` when it's missing (kontent's `scripts/dojo-setup.sh` does this). Without it the hooks let everything through, so the guard only works where dojo is checked out.

To upgrade a repo: `git -C tools/dojo fetch --tags && git -C tools/dojo checkout v<new>`, then `bun run dojo sync` and commit both.

## In Claude Code

This repo is a plugin marketplace (`kontent`, in `.claude-plugin/marketplace.json`) with one plugin, dojo, at its root. A repo set up by `init` names its `tools/dojo` as that marketplace and turns `dojo@kontent` on. Claude Code registers the marketplace on its own once you trust the folder, but each person installs the plugin once:

```bash
claude plugin install dojo@kontent --scope project   # or /plugin install dojo@kontent in a session
```

Claude Code installs it from `tools/dojo` into its own plugin cache, by version, so moving the submodule doesn't change what a session sees on its own. After the submodule moves to a new release, each person runs `claude plugin update dojo@kontent --scope project` and restarts Claude Code. `claude plugin details dojo@kontent` shows the version and skills a session gets.

| Type | To |
|---|---|
| `/dojo:tasks` | See what's left to finish, for the whole team or for you: every mini-project left, whose it is, and which is next |
| `/dojo:status` | See where you are: what passes, what's next, what a failure means |
| `/dojo:next` | Start the next mini-project: what the test checks, what to learn first, the warm-up, and a question to check you've got it |
| `/dojo:hint` | Get the next hint for what you're stuck on: the idea, then an example, then where, one at a time. Never the code |
| `/dojo:debug` | Find out why it fails or doesn't compile, and where, so you can fix it |
| `/dojo:review` | Have what you wrote reviewed: correctness, edge cases, idiom, in words |
| `/dojo:new` | Set up an exercise for someone: scaffold, tests, lesson, reserved files |
| `! bun run dojo unlock <id> --reason "…"` | Hand the code to Claude. The `!` runs it as you: Claude may not |

You don't need the commands to get help: just ask. The plugin's `tutor` skill and its session-start note tell Claude the same rules whenever a question touches reserved code.

## In other agents

Every agent gets the same tutor and the same guard. The skills in this repo's `skills/` are the one source: `bun run dojo sync` writes each other agent's copy from them into the repo, and `init`, `new`, `unlock`, `lock` and `done` run it for you. Change the skills here, in a PR to this repo, never the copies.

| Agent | Ask for help with | The guard | Reads the rules from |
|---|---|---|---|
| Claude Code | `/dojo:hint` | plugin hook | the plugin |
| Codex | `$dojo-hint`, or just ask | `.codex/hooks.json` (trust the project, then review it in `/hooks`) | `.agents/skills`, `AGENTS.md` |
| Gemini CLI | `/dojo:hint` | `.gemini/settings.json` hooks | `.gemini/commands`, `.agents/skills`, `AGENTS.md` |
| GitHub Copilot (CLI, agent) | `/dojo-hint` | `.github/hooks/dojo.json` | `.github/skills`, `AGENTS.md` |
| OpenCode | `/dojo/hint`, or `@dojo-hint` | deny rules in `opencode.jsonc` | `.opencode/commands`, `.agents/skills`, `AGENTS.md` |
| Cursor | `/dojo-hint` | none yet | `.cursor/commands`, `AGENTS.md` |

What to know:

- **The guard is a hook in Claude Code, Codex, Gemini CLI and Copilot**, the same `dojo.ts guard` reading each one's tool calls. OpenCode has no blocking hook, so it gets permission rules instead: edits to a reserved file, the usual shell writes to it (`>`, `tee`, `sed -i`, `cp`, `mv`), and `dojo unlock` are denied. They catch less than the hook.
- **Cursor has no guard**: its hook format couldn't be checked, so it only gets the commands and the rules in `AGENTS.md`. Rely on review there.
- **Gemini CLI** was replaced by Antigravity CLI in June 2026; the Gemini files work for whoever still runs it.
- **Codex** loads project hooks only in a trusted project, and asks you to review them in `/hooks` first.

## Any model, from the terminal

The same help works without an agent: `bun run dojo` asks a model itself, with the tutor's rules and everything the skill would have read (the step's test, the lesson's section, your code with line numbers, the test results).

```bash
bun run dojo hint                       # the next hint for the step you're on: idea, then example, then where
bun run dojo hint 3 "what's a match?"   # for step 3, with your question
bun run dojo hint --reset               # start this step's hints over
bun run dojo debug                      # why it fails, and where
bun run dojo review                     # what you wrote, reviewed in words
bun run dojo ask "what should I learn first?"
bun run dojo hint --show-prompt         # what would be sent, without sending it
```

Pick the model once with `bun run dojo model` (it shows what you have), per command with `--model`, or with `DOJO_MODEL`:

| Model | Set up | Example |
|---|---|---|
| Ollama, on your machine | `ollama pull qwen3:8b`: free, and your code never leaves the laptop | `ollama:qwen3:8b` |
| Claude | `ant auth login`, or `ANTHROPIC_API_KEY` | `claude` (Opus 5.5), `anthropic:claude-sonnet-5-5` |
| OpenAI, or anything OpenAI-compatible | `OPENAI_API_KEY`; `OPENAI_BASE_URL` for another server (LM Studio, OpenRouter, a team gateway) | `openai:<model>` |
| Gemini | `GEMINI_API_KEY` | `gemini:<model>` |

With nothing chosen, dojo uses a running Ollama model, else Claude. Your choice is kept in `~/.config/dojo/config.json`, for you only. Hint rungs are counted in `.git/dojo/hints.json`, so they are yours too.

Every answer is checked before you see it: a code block that uses the exercise's own types or functions is taken out, whatever the model wrote. Small local models drift from the rules more than large ones (a "first hint" may say more than the idea); if one does, ask a bigger model, or ask it to stop at the idea.

## The loop

| # | Who | What |
|---|---|---|
| 1 | The team | Pick the piece a person will write, and who. `bun run dojo tasks` shows what everyone has left |
| 2 | An agent (`/dojo:new`) | Scaffold it: types, constants, the tests that specify it (ignored until written), placeholders (`todo!()`) where the person's code goes, and a lesson ([its rulebook](#writing-a-lesson)). Then `bun run dojo new …` reserves the files. One PR |
| 3 | The person | `/dojo:next` (or `bun run dojo next`): the next mini-project. `bun run dojo play`: a warm-up in `sandbox/`. Write the code, delete the test's `#[ignore]`, `/dojo:status` |
| 4 | Any agent | Help when asked (`/dojo:hint`, `/dojo:debug`, `/dojo:review`, or just ask), by [the rules](#how-agents-help) |
| 5 | The person | Stuck for good, or a deadline? `bun run dojo unlock <id> --reason "…"`, and `lock` to take it back |
| 6 | The person | All tests pass: `bun run dojo done`. The files are released, and an agent can wire the code in |

## Commands

```bash
bun run dojo                          # every exercise, whose it is, how far along
bun run dojo tasks [id] [--mine] [--owner <name>] [--run] [--json]
                                      # what's left to finish, by person: each mini-project left, the next one, placeholders
bun run dojo status [id]              # run the tests: ✓ done, ✗ failing, ↑ passes but still ignored, · to do
bun run dojo next [id] [step]         # the next mini-project, or a given one, from the lesson
bun run dojo play [id] [step] [--run] # a warm-up file in sandbox/playground/<id>/, or compile and run it
bun run dojo new <id> --reserve <file> --tests <file> --run "<command>" [--cwd <dir>] [--lesson <file>] [--owner <name>]
bun run dojo unlock <id> --reason "…" # agents may write it; only a person runs this
bun run dojo lock <id>                # reserved again
bun run dojo done <id>                # checks every test passes and no placeholder is left, then releases the files
```

`tasks` reads the tests and the reserved files without running anything, so a mini-project counts as finished once its test is un-ignored; `--run` runs each exercise's tests to check. Each line links the lesson's section for it, and `--json` gives the same list to scripts and agents.

`id` can be left out when there is only one exercise in progress, or only one of yours. A step is its number in the lesson or its test's name.

`sandbox/` is ignored by git: warm-ups are each person's own.

## How agents help

The session-start hook gives every agent these rules while an exercise is active. Whoever asks, the owner or a teammate, the agent:

- **Explains** what a test checks and why, and the concept behind it, with small examples about unrelated things (fruit, weather, a shop). Never examples on the exercise's own types: that hands over the answer.
- **Hints one rung at a time**, going on only when asked: (1) which idea or doc applies; (2) an example of that idea on something unrelated; (3) where in the person's code the problem is, and why, in words. Never the code itself.
- **Debugs**: runs `bun run dojo status`, reads the code and the failure, explains the cause. It doesn't write the fix.
- **Reviews** what the person wrote: correctness, idiom, edge cases the tests miss.
- **Writes tests and scaffolding** when asked: tests, fixtures, docs, code outside the reserved files.
- **Never unlocks** an exercise. Asked to "just write it", it tells the person to unlock it themselves (in Claude Code, `! bun run dojo unlock <id> --reason "…"`). Once unlocked, it helps fully.

### What the hook stops, and what it doesn't

The guard (the plugin's `hooks/hooks.json` in Claude Code, and the hooks listed under "In other agents") refuses, for active exercises:

- edits, writes and patches to a reserved file;
- shell commands that name a reserved file and write (`>`, `sed -i`, `cp`, `mv`, `git checkout --`, a script);
- `dojo unlock`, from any agent.

Reading reserved files, running the tests, and writing everything else go through. It is a guardrail against an agent being too helpful, not security: a person, or an agent going out of its way, can still get round it. That is fine, because the exercise file and its history say what was agreed.

## Writing a lesson

`/dojo:new` sets up an exercise: the scaffold, the tests, the lesson, then `bun run dojo new`. Its lesson follows [the rulebook](skills/new/lesson-rulebook.md); Kontent's `docs/learning/media-validation.md` is the model.

## Languages

`dojo status` reads each Rust test's result (`runner: "cargo"`). For other code (`bun test`, `pytest`), `runner: "command"` runs the tests and reports only pass or fail; the reserving, the guard and the brief work the same. Reading each test's result for those runners is the next thing to add.

## Working on dojo

```bash
bun install
bun run test        # every test: the CLI, the guard, the models, the generator, init, the plugin's shape
bun run typecheck
claude plugin validate .
bun run dojo hint --show-prompt   # from a repo with an exercise, to see what a model is sent
```

- `scripts/dojo.ts`: the CLI, the guard and the brief.
- `scripts/agents.ts`: `sync`, every other agent's skills and commands, and OpenCode's rules.
- `scripts/init.ts`: `init`, the hooks for each agent.
- `scripts/models.ts`: Claude (through `@anthropic-ai/sdk`, loaded only when Claude is asked, so the hooks run without `bun install`), OpenAI-compatible, Gemini and Ollama.
- `scripts/tutor.ts`: the prompt, the redaction and the hint rungs.
- `skills/`, `hooks/`, `.claude-plugin/`: the Claude Code plugin.

### Releasing

Once the change is merged into `main`:

1. Bump `version` in `package.json` and `.claude-plugin/plugin.json` together (a test checks), by PR.
2. Tag `main` and push the tag: `git tag -a v0.3.0 -m "v0.3.0" && git push origin v0.3.0`.
3. The release workflow (`.github/workflows/release.yml`) runs the tests, checks the tag matches the version, and publishes the release: `dojo-<version>.tar.gz` (the repo without its tests, by `git archive`), `SHA256SUMS` and `install.sh`. A tag with a suffix (`v0.3.0-rc.1`) makes a pre-release, which `latest` skips.
4. Move each repo's `tools/dojo` to the tag.
