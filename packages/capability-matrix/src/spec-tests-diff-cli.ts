// Compares the spec tests of this checkout with those of a base checkout, on
// a pull request. A test id that the pull request removes must be in the
// retired list. A scenario that gains or loses `@mock` must get a new id. A
// test that reads differently under the same id is listed for the reviewer.
//
//   bun src/spec-tests-diff-cli.ts <specs directory of the base checkout>
import { appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { diffSpecTests, readSpecTests } from "./spec-tests/diff";
import { loadRetiredTests, RETIRED_TESTS_FILE } from "./spec-tests/retired";

const [baseSpecs, ...rest] = process.argv.slice(2);
if (baseSpecs === undefined || rest.length > 0) {
  console.error(
    "Usage: spec-tests-diff-cli.ts <specs directory of the base checkout>",
  );
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const headSpecs = resolve(here, "..", "specs");
const { retired } = loadRetiredTests(headSpecs);
const diff = diffSpecTests(
  readSpecTests(resolve(baseSpecs)),
  readSpecTests(headSpecs),
  new Set(retired.map((test) => test.id)),
);

const lines: string[] = [];
if (diff.removed.length > 0) {
  lines.push(
    `These test ids were removed without an entry in ${join("specs", RETIRED_TESTS_FILE)}:`,
    ...diff.removed.map((id) => `- ${id}`),
    "",
    "An id is never reused. List each one there, with the day and, when a test replaces it, the new id.",
    "",
  );
}
if (diff.rebacked.length > 0) {
  lines.push(
    "These tests gained or lost `@mock` under the same id:",
    ...diff.rebacked.map((id) => `- ${id}`),
    "",
    `A test that moves between the local stack and a mock is another test. Give each one a new id, and list the old id in ${join("specs", RETIRED_TESTS_FILE)} with \`replaced_by\`.`,
    "",
  );
}
if (diff.changed.length > 0) {
  lines.push(
    "These tests read differently under the same id:",
    ...diff.changed.map((id) => `- ${id}`),
    "",
    "A wording fix or a clarification keeps the id. A change to what a test sets up, does or asserts is a new scenario with a new id. That call is the author's: nothing checks it. Each SDK moves the link of a test listed here to the new text.",
    "",
  );
}
if (lines.length === 0) {
  lines.push("No test id was removed, and no test changed under its id.");
}

console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Spec test ids\n\n${lines.join("\n")}\n`,
  );
}
process.exit(diff.removed.length > 0 || diff.rebacked.length > 0 ? 1 : 0);
