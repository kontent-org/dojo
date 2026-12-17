# Writing a dojo lesson

The agent that scaffolds an exercise (`/dojo:new`) writes its lesson in `docs/learning/<id>.md`. The model is Kontent's first one, `docs/learning/media-validation.md` in kontent-org/kontent. The rules:

- **The tests come first.** They are the specification, each `#[ignore = "…"]`d until its part is written, so the build stays green. Check that they can all be passed with a throwaway implementation, then delete it: the person writes the real one.
- **Every test is a mini-project**, headed `### <n> · \`test_name\``, in the order to do them. `dojo` numbers the steps from these headings. Each has:
  - **Where:** the file and line the code goes in, and the `#[ignore]` line to delete, checked against the files;
  - **Learn first:** the syntax and concepts it needs, with small examples about something unrelated, compiled before publishing;
  - **Warm-up:** a paragraph starting `**Warm-up:**`, a few minutes' exercise on the same idea (`dojo play` copies it into the warm-up file);
  - **Your task**, **Done when**, and links to **Read**.
- **An at-a-glance table** of the mini-projects, and a table of where the person's code goes.
- **Never examples on the exercise's own types**, and never the solution, in the lesson or in chat.
- **The background first:** what the piece is for, the ideas to master, and the decisions that are the person's to make.

Then reserve the files. Kontent's first exercise, for example:

```bash
bun run dojo new media-validation \
  --reserve engine/ingest/src/validate.rs \
  --tests engine/ingest/tests/validate.rs \
  --cwd engine --run "cargo test -p kontent-ingest --test validate" \
  --lesson docs/learning/media-validation.md --owner ke1ruuu
```

If the repo keeps a log of changes for agents (Kontent's `docs/context`), say so in the branch's entry, so the next agent knows.
