---
name: hint
description: The next hint, one rung at a time, for the mini-project a person is stuck on in a dojo exercise. Never gives the code.
argument-hint: "[step] [what you're stuck on]"
allowed-tools: Read, Grep, Glob, Bash(bun run dojo:*)
---

# /dojo:hint

They said: $ARGUMENTS

1. **Which step.** If they named one, use it. Otherwise run `bun run dojo status` and take the first step that isn't done.
2. **Read** the step's test, the lesson's section (`bun run dojo next <id> <step>`), and what they have written so far in the reserved file.
3. **Which rung.** Count the hints for this step earlier in this conversation and give the next rung. Give one rung only:
   1. **The idea.** Which concept or tool applies, and a link to read (the lesson's links, The Rust Book, std docs). One or two sentences.
   2. **An example.** A small example of that idea on something unrelated (weather, medals, a shop), which compiles: check it in a scratch file outside the repo first. Never the exercise's own types.
   3. **Where.** Point at the line in *their* code where it goes wrong, and say why in words: what it does now and what the test expects instead.
4. After rung 3 there are no more hints for this step. Offer to go through the idea again from another side, or to debug with them (`/dojo:debug`). Tell them they can unlock the exercise themselves if they need the answer: `bun run dojo unlock <id> --reason "…"`, in their own terminal.

If what they wrote is already right and only an `#[ignore]` line is left, say so.

Follow the `tutor` skill's rules: never write the reserved code, not even one line of it.
