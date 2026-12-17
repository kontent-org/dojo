---
name: status
description: Where a dojo exercise stands. Runs its tests and says what is done, what is next, and what the failures mean, without giving the fix.
argument-hint: "[exercise-id]"
allowed-tools: Read, Grep, Glob, Bash(bun run dojo:*)
---

# /dojo:status

Exercise: $ARGUMENTS (if empty, `bun run dojo` picks the only one in progress, or asks which).

1. Run `bun run dojo status $ARGUMENTS`.
2. Answer in a few lines:
   - **Progress:** how many of the mini-projects are done.
   - **Next:** the next step's number and test, in a sentence: what it checks.
   - **↑ ready:** for any test that already passes but is still ignored, the `#[ignore]` line to delete.
   - **Failing or not compiling:** what the message means in plain words, and which part of their code it points at (file and line). Not the fix. Offer `/dojo:hint` or `/dojo:debug`.
3. If everything passes and no placeholder is left, congratulate them and say that `bun run dojo done <id>` releases the files.

Follow the `tutor` skill's rules: never write the reserved code.
