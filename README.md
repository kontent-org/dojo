# dojo

**Kontent's internal tool for learning by building.** A Claude Code plugin and a CLI that reserve code for a person to write, with every agent as their tutor, debugger and test writer, never the author.


Some code is worth more written by a person than by an agent: the core of a new package, the heart of a feature, anything the team must understand well enough to debug at 2 a.m. For that code we work the other way round. **The agent sets up the work, the person writes the code, and the agent guides.**

dojo makes this a team habit instead of a favour each person asks of their own agent:

- An **exercise** reserves files for one person. It is a small JSON file in `docs/learning/exercises/`, committed, so everyone and every agent sees it.
- While it is active, every agent of everyone who set dojo up (Claude Code, Codex, Gemini CLI, Copilot, OpenCode, Cursor) **guides instead of writing**: it explains, hints, debugs, reviews and writes tests. A guard refuses its edits to the reserved files (Cursor has only the rules: see "Your agents").
- **A repo holds nothing of dojo but its exercises.** Each person installs dojo once and sets up their own agents; the hooks act only in a repo with `docs/learning/exercises`.
- The **tests are the specification**. `dojo status` runs them and says what is done, what is next, and why the next one fails.
- The person can **unlock** an exercise when they need the agent to write it, and the reason goes on record.

## Install

dojo runs on [Bun](https://bun.sh). This repo is private, so every download needs your GitHub login. Install it with your package manager, or with the installer; use one, not both.

### With npm, pnpm, yarn or bun

dojo is `@kontent-org/dojo` on GitHub Packages. Once, give your package manager a GitHub token that can read packages:

```bash
gh auth refresh -s read:packages    # adds the scope to your GitHub CLI login
```

then tell it where `@kontent-org` packages come from. For **npm, pnpm and bun**, in `~/.npmrc`:

```ini
@kontent-org:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

and `export GITHUB_TOKEN=$(gh auth token)` in your shell profile (or paste a classic token with `read:packages` in place of `${GITHUB_TOKEN}`). For **yarn 2 and later**, in `~/.yarnrc.yml`:

```yaml
npmScopes:
  kontent-org:
    npmRegistryServer: "https://npm.pkg.github.com"
    npmAlwaysAuth: true
    npmAuthToken: "${GITHUB_TOKEN}"
```

(yarn 1 reads `~/.npmrc`.) Then install it globally:

```bash
npm install -g @kontent-org/dojo
pnpm add -g @kontent-org/dojo
yarn global add @kontent-org/dojo    # yarn 1; yarn 2+: yarn dlx @kontent-org/dojo, or a project dependency
bun add -g @kontent-org/dojo
```

The `dojo` command it adds starts with Node and runs dojo with Bun, and says how to install Bun if it is missing. Update with the same command (`npm update -g @kontent-org/dojo`, `pnpm up -g`, `bun add -g @kontent-org/dojo@latest`). After an update, the first `dojo` command runs `dojo setup` again if you had run it, so your agents follow the new version: npm and pnpm don't run a package's install scripts for everyone, so dojo doesn't rely on them.

### With the installer

```bash
curl -fsSL -H "Authorization: Bearer $(gh auth token)" -H "Accept: application/vnd.github.raw" \
  https://api.github.com/repos/kontent-org/dojo/contents/install.sh | sh
```

or, with the GitHub CLI alone:

```bash
gh release download -R kontent-org/dojo -p install.sh -O - | sh
```

It installs the latest [release](https://github.com/kontent-org/dojo/releases) into `~/.dojo` and a `dojo` command into `~/.local/bin`, after checking the download against the release's `SHA256SUMS`. `DOJO_VERSION=v0.6.0` installs a given release; running it again updates, and updates your agents too once you've run `dojo setup` (next). `dojo version` says which one you run and where from. To uninstall: `claude plugin uninstall dojo@kontent --scope user`, then `rm -rf ~/.dojo ~/.local/bin/dojo` (or your package manager's uninstall) and the `dojo-*` files `setup` listed.

In a repo that pins its own dojo (`tools/dojo`, see "Pin dojo inside a repo"), the installer's `dojo` command runs that one (`DOJO_GLOBAL=1` runs yours instead).

To download a release by hand, take `dojo-<version>.tar.gz` from [Releases](https://github.com/kontent-org/dojo/releases) (or `gh release download v0.6.0 -R kontent-org/dojo`), and run `install.sh` beside it with `DOJO_TARBALL=dojo-<version>.tar.gz sh install.sh`.

## The TUI

In a repo with exercises, `dojo` on its own opens the TUI (`dojo ui` does too; piped or in a script, `dojo` prints the list):

```
 dojo  Media Validation · ana            Haiku 5.5 hints · Sonnet 5.5 debug · today $0.00 of $0.50
╭ Mini-projects ───────────╮╭ Lesson ─────────────────────────────────────────────────╮
│✓  1 every_issue_warns    ││ 3 · every_issue_has_a_sentence_for_the_creator           │
│✗  2 what_the_plan_decided││                                                          │
│·  3 every_issue_has_a_s… ││ Learn first                                              │
╰──────────────────────────╯╰──────────────────────────────────────────────────────────╯
 2 · what_the_plan_decided: fails
 t test this  T test all  h hint  d debug  r review  a ask  p warm-up  o output  tab pane  q quit
```

The mini-projects on the left, the lesson for the one you're on at the right, and the tutor a key away. **Every key acts on the highlighted mini-project**, and the highlight moves only when you move it. `t` runs its test alone (a Rust exercise; others have one set of tests), `T` runs every test, both without freezing the screen, and `o` shows the output of the last run. Unfinished code elsewhere doesn't stop `t`: Rust builds the whole crate before any test, so when it doesn't compile, dojo runs the test on a copy (in `.git/dojo/aside/`, with its own build folder) where each function that doesn't compile has `todo!()` for a body, and says which it set aside. Your files are never touched; the test fails only if it calls what was set aside. `p` writes its warm-up. `h`, `d`, `r` and `a` (a question you type) open the tutor's pane under the lesson, which stays in view above it, and show **what would be sent, to which model, and what it would cost before anything is**: `enter` sends it, `esc` closes the pane. A saved answer for the same question on the same code is free (`f` asks again), and past your daily budget nothing paid is sent. `tab` moves between panes (the tutor's too, while it is open); `j`/`k` or the arrows move and scroll the pane you are in.

## Set up your agents

Once, after installing:

```bash
dojo setup
```

It sets up every agent you use, for every repo, from the installed release. Nothing is written into any repo:

| Agent | What `setup` adds, under your home folder |
|---|---|
| Claude Code | the dojo plugin: the installed dojo (`~/.dojo/current`, or the package's folder) becomes the `kontent` marketplace, and `dojo@kontent` is installed at user scope (`claude plugin`) |
| Codex | skills in `~/.agents/skills`, hooks in `~/.codex/hooks.json` |
| Gemini CLI | commands in `~/.gemini/commands/dojo`, skills in `~/.agents/skills`, hooks in `~/.gemini/settings.json` |
| GitHub Copilot CLI | skills in `~/.copilot/skills`, hooks in `~/.copilot/hooks/dojo.json` |
| OpenCode | commands in `~/.config/opencode/commands/dojo`, skills in `~/.agents/skills`, a guard plugin in `~/.config/opencode/plugins/dojo.js` |
| Cursor | commands in `~/.cursor/commands` |

It merges into hook files you already have, replacing only dojo's own hooks, and leaves a file that isn't plain JSON alone (it says which). Running it again changes nothing; `dojo setup --check` says what is out of date. The installer, and the `dojo` command of a package-manager install, run it again on every upgrade, so your agents follow the version you have. Restart running agents afterwards, and in Codex trust the new hooks once (`/hooks`).

The hooks first check for `docs/learning/exercises` in the repo you're in: anywhere else they do nothing, at the cost of a folder check.

## Use it in a repo

Nothing to add. Start an exercise with `/dojo:new` (or `dojo new`): its JSON in `docs/learning/exercises/` is all the repo holds, and everyone who has run `dojo setup` gets the rules and the guard there. Warm-ups from `dojo play` go in `sandbox/`, which ignores itself.

Worth one line in the repo's `AGENTS.md`, for agents of people who haven't set dojo up:

> **Some code is a person's to write.** `docs/learning/exercises` lists files reserved for someone writing them to learn them. Never write those files: guide, debug, review and write tests instead.

The guard works only for people who ran `dojo setup`: anyone else's agent has just that line. To enforce it for everyone who clones the repo, pin dojo inside it instead.

### Pin dojo inside a repo (optional)

```bash
dojo init
```

It adds dojo as a git submodule at `tools/dojo`, pinned to the release you run, and writes the repo's own hooks and settings (`package.json`'s `dojo` script, `.claude/settings.json`, `.codex/hooks.json`, `.gemini/settings.json`, `.github/hooks/dojo.json`), then `dojo sync` writes every agent's skills into the repo. Everyone in the repo then runs the same version, and the `dojo` command runs that copy there. Don't mix it with `dojo setup` for Claude Code: both name the `kontent` marketplace. To upgrade: `git -C tools/dojo checkout v<new>`, `dojo sync`, and commit both.

## In Claude Code

`dojo setup` installs the plugin, at user scope, from the release in `~/.dojo/current`: this repo is a plugin marketplace (`kontent`, in `.claude-plugin/marketplace.json`) with one plugin, dojo, at its root. Claude Code keeps its own copy of the plugin by version; `setup`, which the installer runs on upgrade, updates it. Restart Claude Code to load a new one. `claude plugin details dojo@kontent` shows the version and skills you have.

| Type | To |
|---|---|
| `/dojo:tasks` | See what's left to finish, for the whole team or for you: every mini-project left, whose it is, and which is next |
| `/dojo:status` | See where you are: what passes, what's next, what a failure means |
| `/dojo:next` | Start the next mini-project: what the test checks, what to learn first, the warm-up, and a question to check you've got it |
| `/dojo:hint` | Get the next hint for what you're stuck on: the idea, then an example, then where, one at a time. Never the code |
| `/dojo:debug` | Find out why it fails or doesn't compile, and where, so you can fix it |
| `/dojo:review` | Have what you wrote reviewed: correctness, edge cases, idiom, in words |
| `/dojo:new` | Set up an exercise for someone: scaffold, tests, lesson, reserved files |
| `! dojo unlock <id> --reason "…"` | Hand the code to Claude. The `!` runs it as you: Claude may not |

You don't need the commands to get help: just ask. The plugin's `tutor` skill and its session-start note tell Claude the same rules whenever a question touches reserved code.

## Your agents

Every agent gets the same tutor and the same guard. The skills in this repo's `skills/` are the one source: `setup` writes each other agent's copy from them. Change the skills here, in a PR to this repo, never the copies.

| Agent | Ask for help with | The guard |
|---|---|---|
| Claude Code | `/dojo:hint` | the plugin's hooks |
| Codex | `$dojo-hint`, or just ask | `~/.codex/hooks.json` (review it once in `/hooks`) |
| Gemini CLI | `/dojo:hint` | `~/.gemini/settings.json` hooks |
| GitHub Copilot CLI | `/dojo-hint` | `~/.copilot/hooks/dojo.json` |
| OpenCode | `/dojo/hint`, or `@dojo-hint` | `~/.config/opencode/plugins/dojo.js` |
| Cursor | `/dojo-hint` | none yet |

What to know:

- **The guard is the same `dojo.ts guard` everywhere**, reading each agent's tool calls: a hook in Claude Code, Codex, Gemini CLI and Copilot, and a plugin (`tool.execute.before`) in OpenCode.
- **Cursor has no guard**, and its commands folder is unconfirmed: Cursor's docs moved. Rely on the rules in `AGENTS.md` and on review there.
- **Gemini CLI** was replaced by Antigravity CLI in June 2026; the Gemini files work for whoever still runs it.

## Any model, from the terminal

The same help works without an agent: `dojo` asks a model itself, with the tutor's rules and everything the skill would have read (the step's test, the lesson's section, your code with line numbers, the test results).

```bash
dojo hint                       # the next hint for the step you're on: idea, then example, then where
dojo hint 3 "what's a match?"   # for step 3, with your question
dojo hint --reset               # start this step's hints over
dojo debug                      # why it fails, and where
dojo review                     # what you wrote, reviewed in words
dojo ask "what should I learn first?"
dojo hint --show-prompt         # what would be sent, without sending it
dojo hint --estimate            # what it would cost, without sending it
dojo usage                      # what asking cost, today and this month
```

Pick the model once with `dojo model` (it shows what you have), per command with `--model`, or with `DOJO_MODEL`:

| Model | Set up | Example |
|---|---|---|
| Ollama, on your machine | `ollama pull qwen3:8b`: free, and your code never leaves the laptop | `ollama:qwen3:8b` |
| Claude, on your Claude plan | Claude Code installed and logged in (`claude`, then `/login`): no API credits, it counts toward your plan's usage | `claude-code`: Haiku 5.5 for hints, Sonnet 5.5 for debug and review; `claude-code:<model>` pins one |
| OpenAI's models, on your ChatGPT plan | Codex installed and logged in with ChatGPT (`codex login`): no API credits | `codex:<model>`, a model your plan has |
| Claude, on API credits | `ant auth login`, or `ANTHROPIC_API_KEY` | unchosen: Haiku 5.5 for hints, Sonnet 5.5 for debug and review; `claude` pins Opus 5.5 |
| OpenAI, or anything OpenAI-compatible | `OPENAI_API_KEY`; `OPENAI_BASE_URL` for another server (LM Studio, OpenRouter, a team gateway) | `openai:<model>` |
| Gemini | `GEMINI_API_KEY` | `gemini:<model>` |

With nothing chosen, dojo uses a running Ollama model, else the Claude for the task: on your Claude plan through Claude Code when it is installed, else on API credits (see "Spending less"). On a plan, the agent's command runs in an empty folder with no tools and no settings, so it only answers, and API keys are kept from it, so the plan pays and not your credits. Your choice and budget are kept in `~/.config/dojo/config.json`, for you only. Hint rungs are counted in `.git/dojo/hints.json`, so they are yours too.

### Spending less

Asking a model costs credits; dojo spends as few as it can:

- **Free first.** `dojo status`, `next`, `tasks` and the TUI read the tests, the failures and the lesson locally: no model. A running Ollama model is asked before any paid one.
- **The cheapest model that does the job.** Unless you choose one, a hint or a question goes to Claude Haiku 5.5 at low effort without extended thinking, and a debug or a review to Claude Sonnet 5.5. Choosing a model (`dojo model`, `--model`) pins it for everything.
- **Cached prompts.** The tutor's rules and the step (its test and lesson) come first and are cached: the second and third hint on a step read them at a tenth of the price or less, if asked within five minutes.
- **Saved answers.** The same question on the same code is answered from `.git/dojo/answers`, free. `--fresh` asks again.
- **A cap on every answer**, by task, so a model can't run on.
- **What it costs, before and after.** `--estimate` says what a question would cost without sending it; every answer ends with its tokens (how many cached), its price, and today's total. `dojo usage` shows each day and the month.
- **A daily budget.** `dojo model --budget 0.50` refuses a paid question that would pass $0.50 in a day; local models are never refused.

Prices are estimates from list prices, for Claude; other providers show tokens. Your provider's bill is the record.

Every answer is checked before you see it: a code block that uses the exercise's own types or functions is taken out, whatever the model wrote. Small local models drift from the rules more than large ones (a "first hint" may say more than the idea); if one does, ask a bigger model, or ask it to stop at the idea.

## The loop

| # | Who | What |
|---|---|---|
| 1 | The team | Pick the piece a person will write, and who. `dojo tasks` shows what everyone has left |
| 2 | An agent (`/dojo:new`) | Scaffold it: types, constants, the tests that specify it (ignored until written), placeholders (`todo!()`) where the person's code goes, and a lesson ([its rulebook](#writing-a-lesson)). Then `dojo new …` reserves the files. One PR |
| 3 | The person | `/dojo:next` (or `dojo next`): the next mini-project. `dojo play`: a warm-up in `sandbox/`. Write the code, delete the test's `#[ignore]`, `/dojo:status` |
| 4 | Any agent | Help when asked (`/dojo:hint`, `/dojo:debug`, `/dojo:review`, or just ask), by [the rules](#how-agents-help) |
| 5 | The person | Stuck for good, or a deadline? `dojo unlock <id> --reason "…"`, and `lock` to take it back |
| 6 | The person | All tests pass: `dojo done`. The files are released, and an agent can wire the code in |

## Commands

```bash
dojo                                 # in a terminal, the TUI (see "The TUI"); piped, the list
dojo ui                              # the TUI
dojo list                            # every exercise, whose it is, how far along
dojo tasks [id] [--mine] [--owner <name>] [--run] [--json]
                                     # what's left to finish, by person: each mini-project left, the next one, placeholders
dojo status [id]                     # run the tests: ✓ done, ✗ failing, ↑ passes but still ignored, · to do
dojo next [id] [step]                # the next mini-project, or a given one, from the lesson
dojo play [id] [step] [--run]        # a warm-up file in sandbox/playground/<id>/, or compile and run it
dojo new <id> --reserve <file> --tests <file> --run "<command>" [--cwd <dir>] [--lesson <file>] [--owner <name>]
dojo unlock <id> --reason "…"        # agents may write it; only a person runs this
dojo lock <id>                       # reserved again
dojo done <id>                       # checks every test passes and no placeholder is left, then releases the files
dojo setup [--check]                 # set up your agents for every repo (see "Set up your agents")
```

`tasks` reads the tests and the reserved files without running anything, so a mini-project counts as finished once its test is un-ignored; `--run` runs each exercise's tests to check. Each line links the lesson's section for it, and `--json` gives the same list to scripts and agents.

`id` can be left out when there is only one exercise in progress, or only one of yours. A step is its number in the lesson or its test's name.

`sandbox/` ignores itself (`dojo play` writes its `.gitignore`): warm-ups are each person's own.

## How agents help

The session-start hook gives every agent these rules while an exercise is active. Whoever asks, the owner or a teammate, the agent:

- **Explains** what a test checks and why, and the concept behind it, with small examples about unrelated things (fruit, weather, a shop). Never examples on the exercise's own types: that hands over the answer.
- **Hints one rung at a time**, going on only when asked: (1) which idea or doc applies; (2) an example of that idea on something unrelated; (3) where in the person's code the problem is, and why, in words. Never the code itself.
- **Debugs**: runs `dojo status`, reads the code and the failure, explains the cause. It doesn't write the fix.
- **Reviews** what the person wrote: correctness, idiom, edge cases the tests miss.
- **Writes tests and scaffolding** when asked: tests, fixtures, docs, code outside the reserved files.
- **Never unlocks** an exercise. Asked to "just write it", it tells the person to unlock it themselves (in Claude Code, `! dojo unlock <id> --reason "…"`). Once unlocked, it helps fully.

### What the hook stops, and what it doesn't

The guard (the plugin's `hooks/hooks.json` in Claude Code, and the hooks listed under "Your agents") refuses, for active exercises:

- edits, writes and patches to a reserved file;
- shell commands that name a reserved file and write (`>`, `sed -i`, `cp`, `mv`, `git checkout --`, a script);
- `dojo unlock`, from any agent.

Reading reserved files, running the tests, and writing everything else go through. It is a guardrail against an agent being too helpful, not security: a person, or an agent going out of its way, can still get round it. That is fine, because the exercise file and its history say what was agreed.

## Writing a lesson

`/dojo:new` sets up an exercise: the scaffold, the tests, the lesson, then `dojo new`. Its lesson follows [the rulebook](skills/new/lesson-rulebook.md); Kontent's `docs/learning/media-validation.md` is the model.

## Languages

`dojo status` reads each Rust test's result (`runner: "cargo"`). For other code (`bun test`, `pytest`), `runner: "command"` runs the tests and reports only pass or fail; the reserving, the guard and the brief work the same. Reading each test's result for those runners is the next thing to add.

## Working on dojo

```bash
bun install
bun run test        # every test: the CLI, the guard, the models, the generator, init, the plugin's shape
bun run typecheck
claude plugin validate .
dojo hint --show-prompt   # from a repo with an exercise, to see what a model is sent
```

- `scripts/dojo.ts`: the CLI, the guard and the brief.
- `scripts/setup.ts`: `setup`, a person's agents for every repo.
- `scripts/agents.ts`: every other agent's skills and commands (in a home folder or a repo), and OpenCode's guard.
- `scripts/init.ts`: the hooks for each agent, and `init`, which pins dojo inside a repo.
- `scripts/models.ts`: Claude (through `@anthropic-ai/sdk`, loaded only when Claude is asked, so the hooks run without `bun install`), OpenAI-compatible, Gemini and Ollama.
- `scripts/tutor.ts`: the prompt, the redaction and the hint rungs.
- `skills/`, `hooks/`, `.claude-plugin/`: the Claude Code plugin.
- `site/`: the docs site, made from this README: each `## ` section is a page. Edit the README to change the docs; `site/README.md` says how to build and deploy it.

### Releasing

Once the change is merged into `main`:

1. Bump `version` in `package.json` and `.claude-plugin/plugin.json` together (a test checks), by PR.
2. Tag `main` and push the tag: `git tag -a v0.6.0 -m "v0.6.0" && git push origin v0.6.0`. A merged PR isn't a release until its tag is pushed.
3. The release workflow (`.github/workflows/release.yml`) runs the tests, checks the tag matches the version, and publishes the release: `dojo-<version>.tar.gz` (the repo without its tests, by `git archive`), `SHA256SUMS` and `install.sh`. Then it publishes `@kontent-org/dojo` to GitHub Packages (the files `package.json` lists, without tests). A tag with a suffix (`v0.6.0-rc.1`) makes a pre-release, which `latest` skips, and an npm version under `next`.
4. Everyone updates: the installer again, or their package manager. Either reruns `dojo setup`. A repo that pins dojo (`init`) moves its `tools/dojo` to the tag.
