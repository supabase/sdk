// Whether two versions of a spec say the same thing for a test. A test in an
// SDK follows one version: the one at the commit its link names.
import type { SpecTest, SpecTests, SpecTestStep } from "./model";

const sameStep = (a: SpecTestStep, b: SpecTestStep): boolean =>
  a.keyword === b.keyword &&
  a.text === b.text &&
  JSON.stringify(a.dataTable ?? null) === JSON.stringify(b.dataTable ?? null) &&
  JSON.stringify(a.docString ?? null) === JSON.stringify(b.docString ?? null);

const sameSteps = (
  a: readonly SpecTestStep[],
  b: readonly SpecTestStep[],
): boolean =>
  a.length === b.length && a.every((step, at) => sameStep(step, b[at]));

/**
 * Whether a test reads the same in two versions of its spec: the same name
 * and the same steps. For a row of a scenario template, the name and the
 * steps have the row's values filled in. Where the test is in the file does
 * not count: a scenario that only moved has not changed. Neither does the
 * backend: `rebackedSpecTests` finds a test whose `@mock` tag changed.
 */
export function sameSpecTest(a: SpecTest, b: SpecTest): boolean {
  return a.name === b.name && sameSteps(a.steps, b.steps);
}

/**
 * The ids of the tests in `after` that also exist in `before` and read
 * differently there. A change to the `Background` changes every test.
 */
export function changedSpecTests(
  before: SpecTests,
  after: SpecTests,
): string[] {
  const backgroundChanged = !sameSteps(before.background, after.background);
  const old = new Map(before.tests.map((test) => [test.id, test]));
  return after.tests
    .filter((test) => {
      const was = old.get(test.id);
      return (
        was !== undefined && (backgroundChanged || !sameSpecTest(was, test))
      );
    })
    .map((test) => test.id);
}

/**
 * The ids of the tests in `after` that also exist in `before` with the other
 * backend: a scenario that gained or lost its `@mock` tag. A test that moves
 * between the local stack and a mock is another test, so it needs a new id.
 */
export function rebackedSpecTests(
  before: SpecTests,
  after: SpecTests,
): string[] {
  const old = new Map(before.tests.map((test) => [test.id, test.backend]));
  return after.tests
    .filter((test) => {
      const was = old.get(test.id);
      return was !== undefined && was !== test.backend;
    })
    .map((test) => test.id);
}
