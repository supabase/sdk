import { placeTests } from "./lines";
import { testsOf } from "./model";
import type { FoundTest } from "./reader";
import { filePath, NEEDS_TESTS, type SyncInput } from "./sync";
import { SyncError } from "./errors";

/** The state of a required test in an SDK. `missing`: no test has its id. */
export type TestState = FoundTest["state"] | "missing";

/** One required test of an SDK, as `check --json` reports it. */
export interface CheckedTest {
  readonly id: string;
  readonly capabilityId: string;
  readonly state: TestState;
  /** The reason of a not-applicable test, or the issue of a pending one. */
  readonly detail?: string;
  /** The test file and the line of the id marker, unless it is missing. */
  readonly file?: string;
  readonly line?: number;
}

export type FindingCode =
  | "unknown_id"
  | "duplicate_id"
  | "link_without_test"
  | "test_without_link"
  | "missing_reason"
  | "missing_issue"
  | "pending_without_partial"
  | "missing_file"
  | "missing_id"
  | "changed_scenario"
  | "retired_id";

export interface CheckFinding {
  /**
   * `broken`: the link between the tests and the spec is wrong in the SDK's
   * own files. Always a failure. `behind`: the spec moved and the tests have
   * not followed yet. A sync closes it.
   */
  readonly kind: "broken" | "behind";
  readonly code: FindingCode;
  readonly id?: string;
  readonly file: string;
  /** The 1-based line, when the finding has one. */
  readonly line?: number;
  readonly message: string;
}

export interface CheckResult {
  /** One row per required test, by capability, in the order of the spec. */
  readonly tests: CheckedTest[];
  readonly findings: CheckFinding[];
}

/**
 * Compares the spec tests of an SDK with the specs, and writes nothing. It
 * reads the same inputs as `sync`, and its `behind` findings are what a sync
 * would change.
 *
 * A test that is not implemented, not applicable or pending is not a finding:
 * its id is there, and `tests` reports its state.
 *
 * @throws SyncError when the generator gives a path that cannot be used.
 */
export function check(input: SyncInput): CheckResult {
  const tests: CheckedTest[] = [];
  const findings: CheckFinding[] = [];
  const problems: string[] = [];

  for (const capability of input.capabilities) {
    const folder = input.output[capability.area];
    const status = input.statuses[capability.id];
    const required = testsOf(capability);
    if (
      folder === undefined ||
      status === undefined ||
      !NEEDS_TESTS.has(status) ||
      required.length === 0
    ) {
      continue;
    }
    const file = filePath(capability, folder, input.generator, problems);
    if (file === undefined) {
      continue;
    }
    const missing = (id: string): CheckedTest => ({
      id,
      capabilityId: capability.id,
      state: "missing",
    });

    const text = input.read(file);
    if (text === undefined) {
      findings.push({
        kind: "behind",
        code: "missing_file",
        file,
        message: `${capability.id} has no test file`,
      });
      tests.push(...required.map((test) => missing(test.id)));
      continue;
    }

    const lines = text.split("\n");
    const { placed, orphans } = placeTests(lines, input.reader(text));
    const current = new Map(required.map((test) => [test.id, test]));
    const seen = new Map<string, FoundTest>();
    const add = (
      kind: CheckFinding["kind"],
      code: FindingCode,
      test: FoundTest,
      message: string,
    ): void => {
      findings.push({
        kind,
        code,
        id: test.id,
        file,
        line: test.line,
        message,
      });
    };

    for (const { test, link, linkAt, retiredAt } of placed) {
      const now = current.get(test.id);
      if (now === undefined) {
        if (input.retired.has(test.id)) {
          add(
            "behind",
            "retired_id",
            test,
            `${test.id} is retired. Delete the test`,
          );
        } else {
          add(
            "broken",
            "unknown_id",
            test,
            `${test.id} is not a test of ${capability.id}, and is not retired`,
          );
        }
        continue;
      }
      if (seen.has(test.id)) {
        add("broken", "duplicate_id", test, `${test.id} has a second test`);
        continue;
      }
      seen.set(test.id, test);

      if (linkAt === undefined && retiredAt === undefined) {
        add(
          "broken",
          "test_without_link",
          test,
          `${test.id} has no link above it`,
        );
      }
      if (test.state === "not_applicable" && !test.detail) {
        add(
          "broken",
          "missing_reason",
          test,
          `${test.id} is not applicable and gives no reason`,
        );
      }
      if (test.state === "pending") {
        if (!test.detail) {
          add(
            "broken",
            "missing_issue",
            test,
            `${test.id} is pending and names no issue`,
          );
        }
        if (status !== "partially_implemented") {
          add(
            "broken",
            "pending_without_partial",
            test,
            `${test.id} is pending, so ${capability.id} has to be partially_implemented in the compliance file. It is ${status}`,
          );
        }
      }
      if (
        link !== undefined &&
        link.url !== now.link &&
        link.commit !== input.commit
      ) {
        const changed = input.changedSince(link.commit, link.path);
        if (changed === undefined || changed.has(test.id)) {
          add(
            "behind",
            "changed_scenario",
            test,
            `the scenario of ${test.id} changed since the commit its link names`,
          );
        }
      }
    }

    for (const at of orphans) {
      findings.push({
        kind: "broken",
        code: "link_without_test",
        file,
        line: at + 1,
        message: "a link to a scenario has no test below it",
      });
    }

    for (const test of required) {
      const found = seen.get(test.id);
      if (found === undefined) {
        findings.push({
          kind: "behind",
          code: "missing_id",
          id: test.id,
          file,
          message: `${test.id} has no test`,
        });
        tests.push(missing(test.id));
      } else {
        tests.push({
          id: test.id,
          capabilityId: capability.id,
          state: found.state,
          ...(found.detail ? { detail: found.detail } : {}),
          file,
          line: found.line,
        });
      }
    }
  }

  if (problems.length > 0) {
    throw new SyncError("The spec tests cannot be checked", problems);
  }
  return { tests, findings };
}
