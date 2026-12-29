import { describe, expect, test } from "bun:test";
import { formattingProblems } from "../src/formatter";
import { INSERT_MARKER } from "../src/index";
import { exampleReader } from "./language";

const PATH = "/repo/tests/spec/session/sign_out.test";
const LINK =
  "https://github.com/supabase/sdk/blob/0123456789abcdef0123456789abcdef01234567/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L11";
const ID = "auth.session.sign_out";

// What sync wrote: a stub with its link, a test whose id is retired, and the
// insertion marker, in the made-up language of `language.ts`.
const WRITTEN = `# Spec tests for ${ID}

# ${LINK}
test ${ID}.local_no_session todo
  fail

# spec-test-retired: ${ID}.default_scope was retired on 2026-12-08 and replaced by ${ID}.local_404. Delete this test.
test ${ID}.default_scope
  sign_out()

# ${INSERT_MARKER}
`;

const problemsOf = (formatted: string): string[] =>
  formattingProblems(WRITTEN, formatted, PATH, exampleReader);

describe("formattingProblems", () => {
  test("accepts a file the formatter left as it was", () => {
    expect(problemsOf(WRITTEN)).toEqual([]);
  });

  test("accepts wrapped comments and moved lines", () => {
    const formatted = WRITTEN.replace(
      `# Spec tests for ${ID}\n`,
      `# Spec tests for\n# ${ID}\n\n`,
    ).replace(" and replaced by ", "\n# and replaced by\n# ");

    expect(problemsOf(formatted)).toEqual([]);
  });

  test("finds a link that is no longer whole on one line", () => {
    const formatted = WRITTEN.replace("/packages/", "/\n# packages/");

    expect(problemsOf(formatted)).toEqual([
      `The formatter breaks the link above ${ID}.local_no_session in ${PATH}. It must stay whole, on one line above the test`,
    ]);
  });

  test("finds a retired test that lost its marker", () => {
    const formatted = WRITTEN.replace("spec-test-retired: ", "");

    expect(problemsOf(formatted)).toEqual([
      `The formatter breaks the line that marks ${ID}.default_scope retired, in ${PATH}. A line above the test must still hold "spec-test-retired:"`,
    ]);
  });

  test.each([
    [
      "a test that reads in another state",
      `${ID}.local_no_session todo`,
      `${ID}.local_no_session`,
    ],
    ["a test that is gone", `test ${ID}.default_scope\n`, ""],
  ])("finds %s", (_, from, to) => {
    const formatted = WRITTEN.replace(from, to);

    expect(problemsOf(formatted)).toHaveLength(1);
    expect(problemsOf(formatted)[0]).toStartWith(
      "The formatter changes how the reader sees ",
    );
  });

  test("finds an insertion marker that is gone", () => {
    const formatted = WRITTEN.replace(`# ${INSERT_MARKER}\n`, "");

    expect(problemsOf(formatted)).toEqual([
      `The formatter leaves 0 "spec-tests-insert:" lines in ${PATH}, where sync wrote 1`,
    ]);
  });

  test("finds a link line the formatter copies", () => {
    const formatted = WRITTEN.replace(`# ${LINK}\n`, `# ${LINK}\n# ${LINK}\n`);

    expect(problemsOf(formatted)).toEqual([
      `The formatter changes the links that belong to no test in ${PATH}: sync wrote 0, and it leaves 1`,
    ]);
  });

  test("finds a link that is gone from a test that had one", () => {
    const formatted = WRITTEN.replace(`# ${LINK}\n`, "");

    expect(problemsOf(formatted)).toEqual([
      `The formatter breaks the link above ${ID}.local_no_session in ${PATH}. It must stay whole, on one line above the test`,
    ]);
  });

  test("finds a line sync owns that a test without one gains", () => {
    const written = WRITTEN.replace(`# ${LINK}\n`, "");

    expect(formattingProblems(written, WRITTEN, PATH, exampleReader)).toEqual([
      `The formatter changes the lines above ${ID}.local_no_session in ${PATH}`,
    ]);
  });
});
