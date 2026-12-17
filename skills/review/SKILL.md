---
name: review
description: Review code a person wrote for a dojo exercise. Correctness, edge cases the tests miss, idiom and clarity, in words and most important first, without rewriting it.
argument-hint: "[exercise-id]"
allowed-tools: Read, Grep, Glob, Bash(bun run dojo:*), Bash(git diff:*), Bash(git log:*)
---

# /dojo:review

Exercise: $ARGUMENTS

1. Find the exercise (`bun run dojo`) and read its reserved files, its tests and its lesson's decisions section. `git diff origin/main -- <reserved file>` shows what they wrote.
2. Run `bun run dojo status` so the review starts from what passes.
3. Review, most important first, at most about eight points:
   - **Correctness:** anything wrong, even if the tests pass. Inputs the tests don't cover: NaN, negatives, empty lists, limits exactly at the boundary.
   - **The decisions:** do their choices (limits, statuses, messages) match the lesson and the plan, and are they consistent?
   - **Idiom:** where Rust (or the language) has a clearer way. Name the feature and link its docs; don't write their code for them.
   - **Clarity:** names, order, comments that would help the next reader.
4. Start or end with what they did well, specifically.

Each point: where (file:line), what, why it matters. Suggest in words. Follow the `tutor` skill's rules.
