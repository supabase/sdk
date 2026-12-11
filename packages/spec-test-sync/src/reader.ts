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

/**
 * A reader that is a program, for an SDK that reads its test files with the
 * parser of its own language.
 *
 * Sync runs `command` in the folder of the config file, with no shell, and
 * adds the paths of the test files to read as further arguments. The program
 * reads each file and prints one JSON document to its standard output, with
 * one entry for each path, and each test as a `FoundTest`:
 *
 * ```json
 * { "files": [{ "path": "<the path as given>", "tests": [] }] }
 * ```
 *
 * It exits with 0. Any other exit code fails the run, with what the program
 * wrote to its standard error as the reason.
 *
 * A path can name a copy of a test file in a temporary folder, with the name
 * of that file: sync reads its result back before it writes it. So the
 * program must not depend on where a file is.
 */
export interface CommandReader {
  /** The program, and the arguments that go before the paths. */
  readonly command: readonly string[];
}

/**
 * How sync and check read the spec tests of a test file. `text` is the text
 * of the file at `path`, which may not be written yet.
 */
export type ReadTests = (text: string, path: string) => FoundTest[];
