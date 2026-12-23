// What an SDK's formatter may change in the test files that sync wrote, and
// how sync checks that it kept to that.
import { INSERT_MARKER_KEY, placeTests, RETIRED_MARKER_KEY } from "./lines.ts";
import type { ReadTests } from "./reader.ts";

/**
 * A formatter that is a program: it brings the test files that sync wrote in
 * line with the SDK's own rules, its formatter and its lint, which sync does
 * not know. So it wraps a line of sync that the SDK's lint finds too long,
 * such as the one that marks a retired test.
 *
 * Sync runs `command` after it has written the files of a run, in the folder
 * of the config file, with no shell, and adds the absolute path of each file
 * it wrote as one more argument: once, unless the paths are too long for one
 * command line. The program rewrites the files in place and exits with 0. Any other exit code fails the run, with what the program wrote
 * to its standard error as the reason.
 *
 * It may change any line, as long as sync still reads each file as it wrote
 * it: the reader finds the same tests in the same states, each link stays
 * whole on one line above its test, each retired test keeps a line with
 * `spec-test-retired:` above it, and the insertion marker keeps
 * `spec-tests-insert:` on one line. Sync reads every file back, and fails the
 * run when that changed. A run that fails here puts the files back as they
 * were before it, so the next run writes and formats them again.
 */
export interface CommandFormatter {
  /** The program, and the arguments that go before the paths. */
  readonly command: readonly string[];
}

/** How sync reads one test of a file. */
interface ReadTest {
  /** What the reader found: its state, detail and backend. */
  readonly found: string;
  /** The line sync owns above it: its link, the retired marker, or none. */
  readonly owned: string;
}

const RETIRED = "retired";
const NONE = "none";

/**
 * The tests of `text` by id, as sync reads them, its marker lines, and its
 * link lines that no test claims.
 */
function readAsSync(
  text: string,
  path: string,
  reader: ReadTests,
): { markers: number; orphans: number; tests: Map<string, ReadTest[]> } {
  const lines = text.split("\n");
  const tests = new Map<string, ReadTest[]>();
  const { placed, orphans } = placeTests(lines, reader(text, path));
  for (const { test, link, retiredAt } of placed) {
    const read: ReadTest = {
      found: [test.state, test.detail ?? "", test.backend ?? ""].join(" "),
      owned: link?.url ?? (retiredAt === undefined ? NONE : RETIRED),
    };
    tests.set(test.id, [...(tests.get(test.id) ?? []), read]);
  }
  return {
    markers: lines.filter((line) => line.includes(INSERT_MARKER_KEY)).length,
    orphans: orphans.length,
    tests,
  };
}

/** What is wrong when a formatter changed the line sync owns above `id`. */
function brokenLine(
  owned: string | undefined,
  id: string,
  path: string,
): string {
  if (owned === RETIRED) {
    return `The formatter breaks the line that marks ${id} retired, in ${path}. A line above the test must still hold "${RETIRED_MARKER_KEY}"`;
  }
  if (owned === NONE || owned === undefined) {
    return `The formatter changes the lines above ${id} in ${path}`;
  }
  return `The formatter breaks the link above ${id} in ${path}. It must stay whole, on one line above the test`;
}

/**
 * What a formatter broke in the test file at `path`, from `before`, the text
 * sync wrote, to `after`, the text the formatter left. Empty when sync reads
 * both the same way: the line of a test and its layout can change.
 */
export function formattingProblems(
  before: string,
  after: string,
  path: string,
  reader: ReadTests,
): string[] {
  const was = readAsSync(before, path, reader);
  const now = readAsSync(after, path, reader);
  const problems: string[] = [];
  if (now.markers !== was.markers) {
    problems.push(
      `The formatter leaves ${now.markers} "${INSERT_MARKER_KEY}" lines in ${path}, where sync wrote ${was.markers}`,
    );
  }
  if (now.orphans !== was.orphans) {
    problems.push(
      `The formatter changes the links that belong to no test in ${path}: sync wrote ${was.orphans}, and it leaves ${now.orphans}`,
    );
  }
  for (const id of new Set([...was.tests.keys(), ...now.tests.keys()])) {
    const wasRead = was.tests.get(id) ?? [];
    const nowRead = now.tests.get(id) ?? [];
    const same = (key: keyof ReadTest): boolean =>
      wasRead.length === nowRead.length &&
      wasRead.every((read, at) => read[key] === nowRead[at]?.[key]);
    if (!same("found")) {
      problems.push(
        `The formatter changes how the reader sees ${id} in ${path}`,
      );
    } else if (!same("owned")) {
      problems.push(brokenLine(wasRead[0]?.owned, id, path));
    }
  }
  return problems;
}
