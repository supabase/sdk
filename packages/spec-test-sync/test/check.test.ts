import { describe, expect, test } from "bun:test";
import {
  check,
  type CheckFinding,
  INSERT_MARKER,
  type SpecCapability,
  type SyncInput,
} from "../src/index";
import { ExampleGenerator, exampleReader } from "./language";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OLD_COMMIT = "89abcdef0123456789abcdef0123456789abcdef";
const SPEC = "specs/auth/session/sign_out.md";
const link = (line: number, commit = COMMIT): string =>
  `https://github.com/supabase/sdk/blob/${commit}/${SPEC}?plain=1#L${line}`;

const ID = "auth.session.sign_out";
const signOut: SpecCapability = {
  id: ID,
  area: "auth",
  group: "session",
  method: "sign_out",
  entries: [
    {
      kind: "scenario",
      test: {
        id: `${ID}.local_no_session`,
        slug: "local_no_session",
        link: link(11),
        backend: "stack",
      },
    },
    {
      kind: "template",
      examples: [
        {
          id: `${ID}.local_404`,
          slug: "local_404",
          link: link(25),
          backend: "mock",
        },
        {
          id: `${ID}.local_500`,
          slug: "local_500",
          link: link(26),
          backend: "mock",
        },
      ],
    },
  ],
};

const PATH = "/sdk/tests/spec/session/sign_out.test";

// One test in each state a test with a body or a stub can have.
const FILE = `# Spec tests for ${ID}

# ${link(11)}
test ${ID}.local_no_session
  sign_out()

# ${link(25)}
test ${ID}.local_404 todo
  fail

# ${link(26)}
test ${ID}.local_500 skip the SDK retries a 500
  fail

# ${INSERT_MARKER}
`;

function input(
  text: string | undefined,
  overrides: Partial<SyncInput> = {},
): SyncInput {
  return {
    capabilities: [signOut],
    statuses: { [ID]: "implemented" },
    output: { auth: "/sdk/tests/spec" },
    generator: new ExampleGenerator(),
    reader: exampleReader,
    read: (path) => (path === PATH ? text : undefined),
    commit: COMMIT,
    changedSince: () => new Set(),
    retired: new Map(),
    ...overrides,
  };
}

/** The findings of a check, without the file that every one of them names. */
const findingsOf = (
  text: string | undefined,
  overrides: Partial<SyncInput> = {},
): Omit<CheckFinding, "file">[] =>
  check(input(text, overrides)).findings.map(({ file, ...finding }) => {
    expect(file).toBe(PATH);
    return finding;
  });

describe("check, the state of each required test", () => {
  test("reports one row per test, in the order of the spec", () => {
    expect(check(input(FILE))).toEqual({
      tests: [
        {
          id: `${ID}.local_no_session`,
          capabilityId: ID,
          state: "implemented",
          file: PATH,
          line: 4,
        },
        {
          id: `${ID}.local_404`,
          capabilityId: ID,
          state: "not_implemented",
          file: PATH,
          line: 8,
        },
        {
          id: `${ID}.local_500`,
          capabilityId: ID,
          state: "not_applicable",
          detail: "the SDK retries a 500",
          file: PATH,
          line: 12,
        },
      ],
      findings: [],
    });
  });

  test.each(["not_implemented", "not_applicable", undefined])(
    "requires nothing of a capability with status %p",
    (status) => {
      const statuses: Record<string, string> = status ? { [ID]: status } : {};
      expect(check(input(undefined, { statuses }))).toEqual({
        tests: [],
        findings: [],
      });
    },
  );

  test("requires nothing of an area the config does not name", () => {
    expect(check(input(undefined, { output: {} })).tests).toEqual([]);
  });
});

describe("check, a file that is behind the spec", () => {
  test("a capability without its test file", () => {
    const result = check(input(undefined));
    expect(result.findings).toEqual([
      {
        kind: "behind",
        code: "missing_file",
        file: PATH,
        message: `${ID} has no test file`,
      },
    ]);
    expect(result.tests.map((one) => one.state)).toEqual([
      "missing",
      "missing",
      "missing",
    ]);
  });

  test("a test of the spec that the file does not have", () => {
    const text = FILE.replace(/# \S+L25\ntest \S+ todo\n {2}fail\n\n/, "");
    const result = check(input(text));
    expect(result.findings).toEqual([
      {
        kind: "behind",
        code: "missing_id",
        id: `${ID}.local_404`,
        file: PATH,
        message: `${ID}.local_404 has no test`,
      },
    ]);
    expect(result.tests[1]).toEqual({
      id: `${ID}.local_404`,
      capabilityId: ID,
      state: "missing",
    });
  });

  test("a test whose scenario changed since the commit its link names", () => {
    const text = FILE.replaceAll(COMMIT, OLD_COMMIT);
    const asked: string[] = [];
    expect(
      findingsOf(text, {
        changedSince: (commit, path) => {
          asked.push(`${commit} ${path}`);
          return new Set([`${ID}.local_404`]);
        },
      }),
    ).toEqual([
      {
        kind: "behind",
        code: "changed_scenario",
        id: `${ID}.local_404`,
        line: 8,
        message: `the scenario of ${ID}.local_404 changed since the commit its link names`,
      },
    ]);
    expect(asked[0]).toBe(`${OLD_COMMIT} ${SPEC}`);
    // A commit the checkout does not have: every link is behind.
    expect(findingsOf(text, { changedSince: () => undefined })).toHaveLength(3);
  });

  test("a test whose id is retired", () => {
    const text = FILE.replace(
      `# ${INSERT_MARKER}`,
      `# ${link(30, OLD_COMMIT)}\ntest ${ID}.default_scope\n  sign_out()\n\n# ${INSERT_MARKER}`,
    );
    const retired = new Map([
      [
        `${ID}.default_scope`,
        { id: `${ID}.default_scope`, date: "2026-12-08" },
      ],
    ]);
    expect(findingsOf(text, { retired })).toEqual([
      {
        kind: "behind",
        code: "retired_id",
        id: `${ID}.default_scope`,
        line: 16,
        message: `${ID}.default_scope is retired. Delete the test`,
      },
    ]);
    // After a sync marked it, it is still there, and still behind.
    const marked = text.replace(
      link(30, OLD_COMMIT),
      `spec-test-retired: ${ID}.default_scope was retired on 2026-12-08. Delete this test.`,
    );
    expect(findingsOf(marked, { retired }).map((one) => one.code)).toEqual([
      "retired_id",
    ]);
  });
});

describe("check, a file that is broken", () => {
  const codesOf = (text: string, overrides: Partial<SyncInput> = {}) =>
    findingsOf(text, overrides).map(({ kind, code, id, line }) => ({
      kind,
      code,
      id,
      line,
    }));

  test("an id that the spec does not know and that is not retired", () => {
    const text = FILE.replace(`${ID}.local_404 todo`, `${ID}.local_403 todo`);
    expect(codesOf(text)).toEqual([
      { kind: "broken", code: "unknown_id", id: `${ID}.local_403`, line: 8 },
      {
        kind: "behind",
        code: "missing_id",
        id: `${ID}.local_404`,
        line: undefined,
      },
    ]);
  });

  test("an id that appears twice", () => {
    const text = FILE.replace(
      `# ${INSERT_MARKER}`,
      `# ${link(25)}\ntest ${ID}.local_404\n  again()\n\n# ${INSERT_MARKER}`,
    );
    expect(codesOf(text)).toEqual([
      { kind: "broken", code: "duplicate_id", id: `${ID}.local_404`, line: 16 },
    ]);
    // The first one is the test that counts.
    expect(check(input(text)).tests[1]?.state).toBe("not_implemented");
  });

  test("a test with no link above it", () => {
    const text = FILE.replace(`# ${link(25)}\n`, "");
    expect(codesOf(text)).toEqual([
      {
        kind: "broken",
        code: "test_without_link",
        id: `${ID}.local_404`,
        line: 7,
      },
    ]);
  });

  test("a link with no test below it", () => {
    const text = FILE.replace(`test ${ID}.local_404 todo\n  fail\n`, "");
    expect(codesOf(text)).toEqual([
      { kind: "broken", code: "link_without_test", id: undefined, line: 7 },
      {
        kind: "behind",
        code: "missing_id",
        id: `${ID}.local_404`,
        line: undefined,
      },
    ]);
  });

  test("a not-applicable test that gives no reason", () => {
    const text = FILE.replace(" skip the SDK retries a 500", " skip");
    expect(codesOf(text)).toEqual([
      {
        kind: "broken",
        code: "missing_reason",
        id: `${ID}.local_500`,
        line: 12,
      },
    ]);
  });

  test("a pending test, unless it names an issue and the capability is partial", () => {
    const pending =
      (detail?: string): SyncInput["reader"] =>
      (text) =>
        exampleReader(text).map((found) =>
          found.id === `${ID}.local_404`
            ? {
                ...found,
                state: "pending" as const,
                ...(detail ? { detail } : {}),
              }
            : found,
        );
    expect(codesOf(FILE, { reader: pending("SDK-1234") })).toEqual([
      {
        kind: "broken",
        code: "pending_without_partial",
        id: `${ID}.local_404`,
        line: 8,
      },
    ]);
    const partial = { statuses: { [ID]: "partially_implemented" } };
    expect(codesOf(FILE, { reader: pending("SDK-1234"), ...partial })).toEqual(
      [],
    );
    expect(codesOf(FILE, { reader: pending(), ...partial })).toEqual([
      { kind: "broken", code: "missing_issue", id: `${ID}.local_404`, line: 8 },
    ]);
  });
});
