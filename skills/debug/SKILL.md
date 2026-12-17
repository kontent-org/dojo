---
name: debug
description: Debug a dojo exercise with the person. Runs the tests, reads their code and the failure or compiler error, and explains the cause and where it is, so they can fix it themselves.
argument-hint: "[exercise-id] [what you see]"
allowed-tools: Read, Grep, Glob, Bash(bun run dojo:*), Bash(cargo test:*), Bash(git diff:*)
---

# /dojo:debug

They said: $ARGUMENTS

1. Run `bun run dojo status` (with the exercise id if they gave one). It shows each failing test's panic message, or the compiler's errors.
2. Read the reserved file around the line the message points at, and the failing test.
3. Explain, in this order:
   - **What the message says**, in plain words. For a compiler error, what the rule is (`rustc --explain E0308` style) and why Rust has it.
   - **Where:** the file and line in their code.
   - **Why:** what their code does there, step by step, with the test's values. Trace it, the way you would on paper.
   - **A question** that leads to the fix: "What does `-30 % 90` give? What did you want there?"
4. If it helps, show the same mistake in a tiny unrelated example and its correction. That example may be fixed in front of them; their code may not.

Several failures: take the first in the lesson's order. Once it passes, the others often change.

Follow the `tutor` skill's rules: never write the fix in the reserved file.
