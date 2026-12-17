import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REDACTED,
  buildPrompt,
  declaredNames,
  functionSource,
  neutral,
  nextRung,
  readRungs,
  redact,
  skillBody,
  writeRungs,
} from "./tutor";

const RESERVED = `pub const MIN_MS: f64 = 1000.0;
pub enum Issue { NoSound, TooShort }
impl Issue {
    pub fn status(self) -> Status { todo!() }
    pub fn reason(self) -> &'static str { todo!() }
}
pub fn validate(clip: &Clip) -> Verdict { todo!() }
`;

describe("skills for any agent", () => {
  test("Claude's slash commands become skill names, and $ARGUMENTS their request", () => {
    expect(neutral("# /dojo:hint\n\nThey said: $ARGUMENTS\nOffer `/dojo:debug` or /dojo:review. Follow the `tutor` skill's rules.")).toBe(
      "# dojo-hint\n\nThey said: (their request)\nOffer the `dojo-debug` skill or the dojo-review skill. Follow the `dojo-tutor` skill's rules.",
    );
  });

  test("a skill's body without its frontmatter", () => {
    expect(skillBody("---\nname: x\n---\n\n# Body\n")).toBe("# Body");
  });
});

describe("functionSource", () => {
  test("from the fn line to its closing brace", () => {
    const src = "#[test]\nfn a() {\n    if x { y(); }\n}\n\nfn b() {}\n";
    expect(functionSource(src, 2)).toBe("fn a() {\n    if x { y(); }\n}");
  });
});

describe("redact", () => {
  const names = declaredNames(RESERVED);

  test("the names the reserved file declares", () => {
    expect(names).toEqual(expect.arrayContaining(["MIN_MS", "Issue", "status", "reason", "validate"]));
    expect(names).not.toContain("self");
  });

  test("takes out code on the exercise's types, keeps examples on other things", () => {
    const answer = [
      "Here's the idea:",
      "```rust\nenum Weather { Sunny }\nfn plan(w: Weather) -> u8 { match w { Weather::Sunny => 1 } }\n```",
      "And not this:",
      "```rust\nmatch self { Issue::NoSound => Status::Warned }\n```",
      "Look at `status` on line 4.",
    ].join("\n");
    const { text, removed } = redact(answer, names);
    expect(removed).toBe(1);
    expect(text).toContain("enum Weather");
    expect(text).not.toContain("Issue::NoSound");
    expect(text).toContain(REDACTED);
    expect(text).toContain("Look at `status` on line 4.");
  });

  test("one ordinary word like status isn't enough; two of its functions are", () => {
    expect(redact("```\nlet status = 3;\n```", names).removed).toBe(0);
    expect(redact("```\nlet v = validate(&c); v.reason()\n```", names).removed).toBe(1);
    expect(redact("```\nIssue\n```", []).removed).toBe(0);
  });
});

describe("hint rungs", () => {
  test("one more each time, up to three, per exercise and step", () => {
    let r = nextRung({}, "mv", "hint_me");
    expect(r.rung).toBe(1);
    r = nextRung(r.rungs, "mv", "hint_me");
    r = nextRung(r.rungs, "mv", "hint_me");
    expect(r.rung).toBe(3);
    expect(nextRung(r.rungs, "mv", "hint_me").rung).toBe(3);
    expect(nextRung(r.rungs, "mv", "other").rung).toBe(1);
  });

  test("kept in a file of their own", () => {
    const file = join(mkdtempSync(join(tmpdir(), "dojo-")), "dojo", "hints.json");
    expect(readRungs(file)).toEqual({});
    writeRungs(file, { mv: { a: 2 } });
    expect(readRungs(file)).toEqual({ mv: { a: 2 } });
  });
});

describe("buildPrompt", () => {
  const skills = (name: string) => `---\nname: ${name}\n---\n# /dojo:${name}\n\nRules of ${name}. Then /dojo:debug.`;
  const ctx = {
    exercise: { id: "mv", title: "Media Validation", owner: "ana", reserved: ["src/validate.rs"] },
    step: { n: 1, test: "every_issue_warns", state: "fails" },
    rung: 2,
    test: "fn every_issue_warns() {}",
    lesson: "### 1 · `every_issue_warns`\nLearn match.",
    code: [{ path: "src/validate.rs", text: "a\nb" }],
    results: "1 · every_issue_warns: fails",
    question: "what is match?",
  };

  test("the tutor's rules, then the task's skill, in the words every agent reads", () => {
    const { system } = buildPrompt("hint", ctx, skills);
    expect(system).toContain("never write that code for them");
    expect(system).toContain("Rules of tutor.");
    expect(system).toContain("# dojo-hint\n\nRules of hint. Then the dojo-debug skill.");
  });

  test("the message holds what the skills would have read and run", () => {
    const { context, user } = buildPrompt("hint", ctx, skills);
    expect(context).toContain("# Exercise: Media Validation (mv)");
    expect(context).toContain("# Step 1 · every_issue_warns");
    expect(context).toContain("fn every_issue_warns() {}");
    expect(context).toContain("Learn match.");
    expect(user).toContain("This step is: fails.");
    expect(user).toContain("give rung 2 only");
    expect(user).toContain("   1  a\n   2  b");
    expect(user).toContain("## `dojo status`");
    expect(user).toEndWith("## They ask\nwhat is match?");
  });

  test("cached parts stay the same from one hint to the next: only the message changes", () => {
    const first = buildPrompt("hint", ctx, skills);
    const later = buildPrompt("hint", { ...ctx, rung: 3, code: [{ path: "src/validate.rs", text: "a\nb\nc" }], step: { ...ctx.step, state: "passes" } }, skills);
    expect(later.system).toBe(first.system);
    expect(later.context).toBe(first.context);
    expect(later.user).not.toBe(first.user);
  });

  test("ask has no task skill, and a question by default", () => {
    const { system, user } = buildPrompt("ask", { ...ctx, question: "" }, skills);
    expect(system).not.toContain("Rules of hint");
    expect(user).toEndWith("Where am I, and what should I learn next?");
  });
});
