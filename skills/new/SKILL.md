---
name: new
description: Set up a dojo exercise, so a person writes a piece of code themselves with an AI agent as tutor. Scaffolds the types, the tests that specify it, the placeholders and the lesson, then reserves the files. Use when someone wants to write a feature or a package's core themselves to learn it.
argument-hint: "<what they will write> [for <who>]"
---

# /dojo:new

They want to write: $ARGUMENTS

You set up the work; the person writes the code. Your scaffold is the most important teaching you will do on this exercise: the tests are the specification, and the lesson is the path.

## 1. Agree the scope

Before writing anything, settle with them, briefly:
- **What** they write: one module, a few functions. Small enough for a week; every mini-project an hour or less.
- **Who** owns it (default: `git config user.name`).
- **The decisions that are theirs** (limits, messages, statuses): list them and leave them open.

Read the plan and the context first (`bun run context`, `docs/plan/`, the code it plugs into).

## 2. Scaffold (you write this)

On a topic branch, as the repo's rules say:
- **Types, constants and signatures** the code needs, with doc comments.
- **Placeholders** where their code goes: `todo!("yours: <what this part does>")` in Rust, `raise NotImplementedError` in Python, a thrown `Error("TODO(dojo): …")` in TypeScript. Nothing else in the reserved file is left for them to write.
- **The tests**, one behaviour each, in the order they should be written. In Rust, each test the placeholders would fail is `#[ignore = "<what to write>"]`, so the build stays green.
- **Check that every test can be passed**: write a throwaway implementation, run the tests with `-- --include-ignored`, then restore the placeholders (`git diff` the reserved file to be sure nothing of it remains). Never commit it, never show it.

## 3. The lesson

Write `docs/learning/<id>.md` by [the rulebook](lesson-rulebook.md). Every test is a mini-project, headed `### <n> · \`test_name\``. `dojo` reads those headings and the `**Warm-up:**` paragraphs. Check every example compiles and every file:line is right.

## 4. Reserve the files

```bash
bun run dojo new <id> --reserve <file> [--reserve <file>…] --tests <tests file> \
  --run "<test command>" [--cwd <dir>] --lesson docs/learning/<id>.md --owner <who>
```

From then on the hook refuses your edits to the reserved files. Run `bun run dojo status <id>` to check it reads the steps: one test done (or none), the rest to do.

## 5. Hand over

- Say in the branch's log entry (`docs/context`) that the files are reserved, and for whom.
- Commit, push, open the PR, as the repo's rules say.
- Tell them how to start: `/dojo:next`, then `/dojo:hint` when stuck, `/dojo:debug` when it fails, `/dojo:review` when a part is done.
