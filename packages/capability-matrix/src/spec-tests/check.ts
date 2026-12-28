// The test checker: validates the `## Tests` section of every spec file. It
// checks the scenarios in this repository. It does not compare an SDK's tests
// with them.
import type { Finding } from "../types";
import { parseSpecTests } from "./parse";

export interface SpecSource {
  /** The capability id the file's path gives. */
  id: string;
  file: string;
  markdown: string;
}

export interface SpecTestsSummary {
  specFiles: number;
  /** Spec files that have a `## Tests` section. */
  withTests: number;
  tests: number;
  /** Tests tagged `@mock`. */
  mockTests: number;
}

export interface SpecTestsOptions {
  /** Fail a spec file that has no `## Tests` section. */
  requireTests: boolean;
}

export function checkSpecTests(
  specs: SpecSource[],
  options: SpecTestsOptions,
): { findings: Finding[]; summary: SpecTestsSummary } {
  const findings: Finding[] = [];
  const summary: SpecTestsSummary = {
    specFiles: specs.length,
    withTests: 0,
    tests: 0,
    mockTests: 0,
  };

  for (const { id, file, markdown } of specs) {
    const result = parseSpecTests(markdown, id);
    if (result.status === "absent") {
      if (options.requireTests) {
        findings.push({
          level: "error",
          file,
          message: 'spec has no "## Tests" section',
        });
      }
      continue;
    }

    summary.withTests++;
    if (result.status === "invalid") {
      for (const { line, message } of result.problems) {
        findings.push({ level: "error", file, line, message });
      }
      continue;
    }
    summary.tests += result.tests.tests.length;
    summary.mockTests += result.tests.tests.filter(
      (test) => test.backend === "mock",
    ).length;
  }
  return { findings, summary };
}
