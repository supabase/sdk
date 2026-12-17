import type {
  SpecCapability,
  SpecScenario,
  SpecScenarioTemplate,
  SpecTest,
} from "./model.ts";

// The generator half of a sync: what the SDK supplies so that sync can write
// code in its language. Sync decides which tests are missing and does all the
// file work; a generator only says what a file and a stub look like.

/** What a new test file holds between its opening and its closing lines. */
export interface FileBody {
  /**
   * One stub per test, in the order of the spec, each as its visit returned
   * it.
   */
  readonly stubs: readonly string[];
  /**
   * The text of the insertion marker. It goes alone on a comment line, below
   * the last stub. The stubs of new tests are added above that line.
   */
  readonly insertMarker: string;
}

/**
 * The generator of one SDK: a visitor over the entries of a capability spec
 * that says what each one looks like as code in the SDK's language and test
 * framework. Each SDK repository holds its own, as a class that extends this
 * one.
 *
 * A generator is pure. A visit returns text; it reads no file and writes
 * none. What it returns has to pass the SDK's formatter and linter as it is,
 * because nothing formats it afterwards.
 *
 * `path`, `visitCapability` and `visitTest` are all a generator has to
 * implement. The other visits then give one stub per scenario and per row of
 * a scenario template.
 */
export abstract class SpecTestGenerator {
  /**
   * What goes below a stub that is added to a file that exists, above the
   * insertion marker. One line break leaves one empty line.
   */
  readonly separator: string = "\n";

  /**
   * The path of the capability's test file, relative to the folder of its
   * area.
   */
  abstract path(capability: SpecCapability): string;

  /** The whole text of the capability's test file, when there is none yet. */
  abstract visitCapability(capability: SpecCapability, body: FileBody): string;

  /**
   * The stub of one test: the link on a comment line, the native id marker,
   * the not-implemented marker and a body of one failing line. It ends with
   * a line break.
   */
  abstract visitTest(test: SpecTest, capability: SpecCapability): string;

  /** The stub of a scenario. */
  visitScenario(scenario: SpecScenario, capability: SpecCapability): string {
    return this.visitTest(scenario.test, capability);
  }

  /**
   * The stubs of a scenario template: one per row, in the order of
   * `template.examples`. Each row is a test of its own, with its own stub: a
   * row that is added to the spec later gets its stub on its own.
   */
  visitScenarioTemplate(
    template: SpecScenarioTemplate,
    capability: SpecCapability,
  ): string[] {
    return template.examples.map((example) =>
      this.visitExample(example, template, capability),
    );
  }

  /** The stub of one row of a scenario template. */
  visitExample(
    example: SpecTest,
    _template: SpecScenarioTemplate,
    capability: SpecCapability,
  ): string {
    return this.visitTest(example, capability);
  }

  /**
   * The name the stub gives the test, where the language wants one that is
   * unique in the file: a function, a method. Two tests of a capability with
   * one name are reported before any file is written, and not by a compiler
   * on the pull request that holds the stubs. `undefined`: no such name.
   */
  testName(_test: SpecTest, _capability: SpecCapability): string | undefined {
    return undefined;
  }
}

/**
 * A generator that is a program, for an SDK that writes its generator in its
 * own language and so holds no JavaScript.
 *
 * Sync and check run `command` once in a run, in the folder of the config
 * file, with no shell. The program gets one JSON document on its standard
 * input: the text of the insertion marker, and the capabilities that need
 * spec tests, each as a `SpecCapability`:
 *
 * ```json
 * { "insertMarker": "<the text of the marker>", "capabilities": [] }
 * ```
 *
 * It prints one JSON document to its standard output, with one entry for each
 * capability it got:
 *
 * ```json
 * {
 *   "separator": "\n",
 *   "files": [
 *     {
 *       "capability": "auth.session.sign_out",
 *       "path": "session/sign_out_test.dart",
 *       "text": "<the whole text of the test file, for when there is none>",
 *       "stubs": { "<test id>": "<the stub of that test>" },
 *       "testNames": { "<test id>": "<the name its stub gives the test>" }
 *     }
 *   ]
 * }
 * ```
 *
 * `path`, `text`, a stub and a test name are what `path`, `visitCapability`,
 * `visitTest` and `testName` of a `SpecTestGenerator` return, by the same
 * rules, and `separator` is its `separator`. `stubs` holds every test of the
 * capability. `separator` and `testNames` can be left out.
 *
 * The program exits with 0. Any other exit code fails the run, with what the
 * program wrote to its standard error as the reason.
 */
export interface CommandGenerator {
  /** The program and its arguments. */
  readonly command: readonly string[];
}
