---
name: tasks
description: What is left to finish across the dojo exercises, for the whole team or one person. Lists every unfinished mini-project, whose it is, which comes next, and where placeholders remain. Use when someone asks what's left, what to work on, or what the team still has to finish.
argument-hint: "[exercise-id] [--mine] [--owner <name>] [--run]"
allowed-tools: Read, Grep, Glob, Bash(bun run dojo:*)
---

# /dojo:tasks

Arguments: $ARGUMENTS (empty means every exercise in progress, for everyone).

1. Run `bun run dojo tasks $ARGUMENTS`. Add `--run` only if they asked whether things pass: it runs each exercise's tests, which can take minutes.
2. Answer by person, in a few lines each:
   - **Each exercise:** how many mini-projects are left out of how many, and whether it is unlocked.
   - **Next:** the first one left, its number and test, and in one sentence what it asks for. Read the lesson at the line the command gives (`docs/learning/<lesson>.md:<line>`) for that sentence. Not how to write it.
   - **Placeholders:** the files and lines where `todo!()`s are still waiting, if any.
   - **Finished:** if nothing is left, say that `bun run dojo status <id>` checks the tests pass and `bun run dojo done <id>` releases the files.
3. Without `--run`, say that the counts trust un-ignored tests to pass, and that `--run` checks.
4. Offer the next step: `/dojo:next` to start the next mini-project, or `/dojo:status` for one exercise in detail.

These are the person's own tasks. List them and say what each asks for, but never how to do one or the code for it. Never suggest `unlock` to get through the list faster. Follow the `tutor` skill's rules.
