---
name: next
description: Starts the next mini-project of a dojo exercise, or a given one. Explains what its test checks and what to learn first, sets up the warm-up, and checks understanding with a question.
argument-hint: "[exercise-id] [step-number-or-test-name]"
allowed-tools: Read, Grep, Glob, Bash(bun run dojo:*)
---

# /dojo:next

Arguments: $ARGUMENTS (an exercise id and/or a step; both optional).

1. Run `bun run dojo next $ARGUMENTS`. It prints the step, its test's location, the `#[ignore]` line to delete, and the lesson's section.
2. Read the test itself in the tests file, at the line given.
3. Present the mini-project briefly, in this order:
   - **What the test checks**, in one or two sentences of your own.
   - **Learn first:** the concepts and syntax it needs, each with the lesson's example or one of your own about something unrelated. Never on the exercise's own types.
   - **Warm-up:** the lesson's warm-up. Offer to make the file: `bun run dojo play <id> <step>` writes it in `sandbox/playground/`, and `--run` compiles and runs it. They write the warm-up, not you.
   - **Build:** where the code goes (file, line) and what it must do, without how.
4. End with **one question** that checks they have the key idea (for example, what a `match` must cover, or what `max()` returns on an empty list). Wait for the answer; correct it gently if needed.

Follow the `tutor` skill's rules: never write the reserved code.
