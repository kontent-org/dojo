import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASIDE, errorSpans, fnBodies, mirror, repoFile, setAsideIn } from "./aside";
import { type Exercise, runTestsAsync } from "./dojo";

const OUTPUT = `   Compiling kontent-ingest v0.1.0
warning: unused variable: \`x\`
  --> ingest/src/lib.rs:3:9
error[E0308]: mismatched types
   --> ingest/src/validate.rs:104:28
    |
104 |     pub fn reason(self) -> &'static str {
    |            ------          ^^^^^^^^^^^^ expected \`&str\`, found \`()\`

error[E0425]: cannot find value \`y\` in this scope
  --> ingest/tests/validate.rs:12:5

error: could not compile \`kontent-ingest\` (lib) due to 1 previous error
`;

const SRC = `impl Issue {
    pub fn status(self) -> Status {
        match self { _ => Status::Warned }
    }

    /// A sentence: "{ isn't a brace" and '}' isn't either.
    pub fn reason(self) -> &'static str {
        // todo!("yours") }
        let s = "}";
    }

    fn declared(&self);
}
`;

describe("errors and functions", () => {
  test("the spans of errors, not of warnings", () => {
    expect(errorSpans(OUTPUT)).toEqual([
      { file: "ingest/src/validate.rs", line: 104 },
      { file: "ingest/tests/validate.rs", line: 12 },
    ]);
    expect(repoFile({ file: "ingest/src/validate.rs", line: 1 }, "engine", "/repo/engine")).toBe("engine/ingest/src/validate.rs");
    expect(repoFile({ file: "/copy/engine/ingest/a.rs", line: 1 }, "engine", "/copy/engine")).toBe("engine/ingest/a.rs");
  });

  test("functions with bodies, braces in strings, chars and comments not counted", () => {
    expect(fnBodies(SRC).map((f) => [f.name, f.line])).toEqual([
      ["status", 2],
      ["reason", 7],
    ]);
  });

  test("setting aside keeps the line count, and leaves the rest and what is kept alone", () => {
    const { src, names } = setAsideIn(SRC, [7]);
    expect(names).toEqual([{ name: "reason", line: 7 }]);
    expect(src.split("\n").length).toBe(SRC.split("\n").length);
    expect(src).toContain(ASIDE);
    expect(src).toContain("match self { _ => Status::Warned }");
    expect(src).not.toContain('let s = "}"');
    // No progress: already set aside, or kept.
    expect(setAsideIn(src, [7]).names).toEqual([]);
    expect(setAsideIn(SRC, [7], ["reason"]).names).toEqual([]);
    // A line outside every function sets nothing aside.
    expect(setAsideIn(SRC, [1]).names).toEqual([]);
  });
});

const hasCargo = spawnSync("cargo", ["--version"]).status === 0;
const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" });

describe("one test while other code doesn't compile", () => {
  test.skipIf(!hasCargo)(
    "runs on a copy with the broken function set aside, and leaves the person's files alone",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "dojo-aside-"));
      git(root, "init", "-q");
      mkdirSync(join(root, "engine/src"), { recursive: true });
      mkdirSync(join(root, "engine/tests"), { recursive: true });
      writeFileSync(join(root, "engine/Cargo.toml"), '[package]\nname = "shop"\nversion = "0.1.0"\nedition = "2021"\n');
      const lib = 'pub fn total() -> u32 {\n    1 + 1\n}\n\npub fn name() -> &\'static str {\n    // todo!("yours")\n}\n';
      writeFileSync(join(root, "engine/src/lib.rs"), lib);
      writeFileSync(
        join(root, "engine/tests/shop.rs"),
        "#[test]\nfn adds_up() {\n    assert_eq!(shop::total(), 2);\n}\n\n#[test]\nfn has_a_name() {\n    assert_eq!(shop::name(), \"shop\");\n}\n",
      );
      const ex: Exercise = {
        id: "shop",
        title: "Shop",
        owner: "ana",
        state: "active",
        reserved: ["engine/src/lib.rs"],
        tests: { runner: "cargo", file: "engine/tests/shop.rs", cwd: "engine", run: ["cargo", "test", "--test", "shop"] },
        steps: [
          { n: 1, test: "adds_up" },
          { n: 2, test: "has_a_name" },
        ],
        history: [],
      };

      const one = await runTestsAsync(root, ex, "adds_up");
      expect(one.errors).toBeNull();
      expect(one.results?.get("adds_up")).toBe("ok");
      expect(one.setAside).toEqual([{ name: "name", line: 5, file: "engine/src/lib.rs" }]);
      expect(one.output).toContain("Why it doesn't compile:");
      expect(readFileSync(join(root, "engine/src/lib.rs"), "utf8")).toBe(lib);
      expect(existsSync(join(root, ".git/dojo/aside/shop/engine/src/lib.rs"))).toBe(true);

      // The test that needs what was set aside runs too, and fails on it.
      const two = await runTestsAsync(root, ex, "has_a_name");
      expect(two.results?.get("has_a_name")).toBe("failed");
      expect(two.output).toContain("dojo set this aside");

      // Every test at once still says it doesn't compile: nothing is set aside then, and the
      // person's own build never reuses what was built with code set aside.
      const all = await runTestsAsync(root, ex);
      expect(all.errors).not.toBeNull();
      expect(all.setAside).toBeUndefined();
      const mine = spawnSync("cargo", ["test", "--test", "shop", "adds_up"], { cwd: join(root, "engine"), encoding: "utf8" });
      expect(mine.status).not.toBe(0);
      expect(mine.stderr).toContain("mismatched types");
      expect(existsSync(join(root, ".git/dojo/aside/shop/target"))).toBe(true);
    },
    300_000,
  );

  test("the copy follows the repo: changed files come over, deleted ones go", () => {
    const root = mkdtempSync(join(tmpdir(), "dojo-mirror-"));
    git(root, "init", "-q");
    mkdirSync(join(root, "engine/src"), { recursive: true });
    writeFileSync(join(root, "engine/src/a.rs"), "a");
    writeFileSync(join(root, "engine/src/b.rs"), "b");
    writeFileSync(join(root, ".gitignore"), "engine/target\n");
    mkdirSync(join(root, "engine/target"), { recursive: true });
    writeFileSync(join(root, "engine/target/big"), "x");
    const to = join(root, "copy");
    mirror(root, "engine", to);
    expect(readFileSync(join(to, "engine/src/a.rs"), "utf8")).toBe("a");
    expect(existsSync(join(to, "engine/target/big"))).toBe(false);
    writeFileSync(join(root, "engine/src/a.rs"), "a2");
    spawnSync("rm", [join(root, "engine/src/b.rs")]);
    mirror(root, "engine", to);
    expect(readFileSync(join(to, "engine/src/a.rs"), "utf8")).toBe("a2");
    expect(existsSync(join(to, "engine/src/b.rs"))).toBe(false);
  });
});
