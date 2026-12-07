/** A spec test that an SDK has, as its reader found it in a test file. */
export interface FoundTest {
  /** The qualified id in the native id marker. */
  readonly id: string;
  /**
   * `implemented` when the test has no state marker: it runs. A marker on
   * the test class or the file counts for every test in it.
   */
  readonly state:
    | "implemented"
    | "not_implemented"
    | "not_applicable"
    | "pending";
  /** The reason of a not-applicable test, or the issue of a pending one. */
  readonly detail?: string;
  /**
   * The backend the test's own marker names, in an SDK whose generator marks
   * its stubs with it. `undefined` in an SDK that does not.
   */
  readonly backend?: "stack" | "mock";
  /** The 1-based line of the id marker. */
  readonly line: number;
}

/**
 * The reader of one SDK: finds the spec tests in the text of one of its test
 * files, by the SDK's native markers. Each SDK repository holds its own.
 *
 * Sync and check see the tests of an SDK only through it, so a test it
 * misses does not exist for them. Like a generator, it is pure: text in,
 * tests out.
 */
export type SpecTestReader = (text: string) => FoundTest[];
