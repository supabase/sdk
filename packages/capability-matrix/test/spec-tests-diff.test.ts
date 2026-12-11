import { describe, expect, it } from "bun:test";
import {
  changedSpecTests,
  rebackedSpecTests,
  sameSpecTest,
} from "../src/spec-tests/compare";
import { diffSpecTests } from "../src/spec-tests/diff";
import type { SpecTests } from "../src/spec-tests/model";
import { parseSpecTests } from "../src/spec-tests/parse";

const ID = "auth.session.sign_out";

/** The tests of a spec whose `gherkin` block holds `scenarios`. */
function tests(scenarios: string, id = ID): SpecTests {
  const result = parseSpecTests(
    `# Spec\n\n## Tests\n\n\`\`\`gherkin\nFeature: ${id}\n${scenarios}\`\`\`\n`,
    id,
  );
  if (result.status !== "valid") {
    throw new Error(JSON.stringify(result));
  }
  return result.tests;
}

const LOCAL = `
  @id:local_no_session
  Scenario: Local sign-out without a stored session
    Given no session is stored
    When the app signs out with scope "local"
    Then the call succeeds
`;

const ANSWERS = `
  @mock
  Scenario Template: Local sign-out stays signed out on <answer>
    Given the server answers the logout request with <answer>
    Then the call fails

    Examples:
      | id        | answer |
      | local_404 | 404    |
      | local_500 | 500    |
`;

const MOCKED_LOCAL = LOCAL.replace(
  "@id:local_no_session",
  "@id:local_no_session @mock",
);

const base = tests(LOCAL + ANSWERS);

describe("sameSpecTest", () => {
  const [local] = base.tests;

  it("holds for a test that only moved in the file", () => {
    const [moved] = tests(`\n  # A comment above it.\n${LOCAL}`).tests;
    expect(moved.line).not.toBe(local.line);
    expect(sameSpecTest(local, moved)).toBe(true);
  });

  it.each([
    ["its name", LOCAL.replace("without a stored session", "with no session")],
    ["a step", LOCAL.replace("the call succeeds", "the call fails")],
    ["a keyword", LOCAL.replace("Then the call", "And the call")],
    ["a step more", `${LOCAL}    And no request is sent\n`],
  ])("fails for a change to %s", (_, scenario) => {
    expect(sameSpecTest(local, tests(scenario).tests[0])).toBe(false);
  });

  it("holds for a test that only gained the mock tag", () => {
    expect(sameSpecTest(local, tests(MOCKED_LOCAL).tests[0])).toBe(true);
  });
});

describe("rebackedSpecTests", () => {
  it("finds none between two equal specs", () => {
    expect(rebackedSpecTests(base, tests(LOCAL + ANSWERS))).toEqual([]);
  });

  it("names a scenario that gained the mock tag", () => {
    expect(rebackedSpecTests(base, tests(MOCKED_LOCAL + ANSWERS))).toEqual([
      `${ID}.local_no_session`,
    ]);
  });

  it("names every row of a scenario template that lost the mock tag", () => {
    const after = tests(LOCAL + ANSWERS.replace("  @mock\n", ""));
    expect(rebackedSpecTests(base, after)).toEqual([
      `${ID}.local_404`,
      `${ID}.local_500`,
    ]);
  });

  it("leaves out a test that only one of the two has", () => {
    expect(rebackedSpecTests(tests(LOCAL), base)).toEqual([]);
    expect(rebackedSpecTests(base, tests(LOCAL))).toEqual([]);
  });
});

describe("changedSpecTests", () => {
  it("finds no change between two equal specs", () => {
    expect(changedSpecTests(base, tests(LOCAL + ANSWERS))).toEqual([]);
  });

  it("names the one row whose cell changed", () => {
    const after = tests(LOCAL + ANSWERS.replace("| 500    |", "| 503    |"));
    expect(changedSpecTests(base, after)).toEqual([`${ID}.local_500`]);
  });

  it("names every row when a step of the template changed", () => {
    const after = tests(
      LOCAL + ANSWERS.replace("Then the call fails", "Then the call throws"),
    );
    expect(changedSpecTests(base, after)).toEqual([
      `${ID}.local_404`,
      `${ID}.local_500`,
    ]);
  });

  it("names every test when the background changed", () => {
    const after = tests(
      `\n  Background:\n    Given a client with an empty storage\n${LOCAL}${ANSWERS}`,
    );
    expect(changedSpecTests(base, after)).toHaveLength(3);
  });

  it("leaves out a test that only one of the two has", () => {
    expect(changedSpecTests(base, tests(LOCAL))).toEqual([]);
    expect(changedSpecTests(tests(LOCAL), base)).toEqual([]);
  });
});

describe("diffSpecTests", () => {
  const specs = (...list: SpecTests[]): Map<string, SpecTests> =>
    new Map(list.map((spec) => [spec.capabilityId, spec]));

  it("is empty when nothing was removed or changed", () => {
    expect(diffSpecTests(specs(base), specs(base), new Set())).toEqual({
      removed: [],
      rebacked: [],
      changed: [],
    });
  });

  it("names a removed id, unless it is retired", () => {
    const head = specs(tests(LOCAL));
    expect(diffSpecTests(specs(base), head, new Set())).toEqual({
      removed: [`${ID}.local_404`, `${ID}.local_500`],
      rebacked: [],
      changed: [],
    });
    expect(
      diffSpecTests(specs(base), head, new Set([`${ID}.local_404`])).removed,
    ).toEqual([`${ID}.local_500`]);
  });

  it("names every id of a spec file that is gone, as after a rename", () => {
    const renamed = tests(LOCAL, "auth.session.log_out");
    expect(
      diffSpecTests(specs(base), specs(renamed), new Set()).removed,
    ).toEqual([`${ID}.local_no_session`, `${ID}.local_404`, `${ID}.local_500`]);
  });

  it("names a test that reads differently under the same id", () => {
    const head = specs(
      tests(LOCAL.replace("the call succeeds", "the call fails") + ANSWERS),
    );
    expect(diffSpecTests(specs(base), head, new Set())).toEqual({
      removed: [],
      rebacked: [],
      changed: [`${ID}.local_no_session`],
    });
  });

  it("names a scenario that gained or lost the mock tag under the same id", () => {
    const head = specs(tests(MOCKED_LOCAL + ANSWERS));
    expect(diffSpecTests(specs(base), head, new Set())).toEqual({
      removed: [],
      rebacked: [`${ID}.local_no_session`],
      changed: [],
    });
  });

  it("ignores a spec file that is new", () => {
    expect(diffSpecTests(specs(), specs(base), new Set())).toEqual({
      removed: [],
      rebacked: [],
      changed: [],
    });
  });
});
