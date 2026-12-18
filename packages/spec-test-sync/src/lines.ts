// The lines of a test file that sync owns, in any language: the link above a
// test, the line that marks a retired test, and the insertion marker.
import type { FoundTest } from "./reader.ts";

/**
 * The insertion marker, as a generator gets it for a new file. Sync finds the
 * line by `INSERT_MARKER_KEY`, so the words after it may change.
 */
export const INSERT_MARKER = "spec-tests-insert: new stubs go above this line";
export const INSERT_MARKER_KEY = "spec-tests-insert:";

/** What the line above a retired test starts with, in place of its link. */
export const RETIRED_MARKER_KEY = "spec-test-retired:";

/** A link to a scenario: the commit, the spec file and the line it names. */
export interface SpecLink {
  readonly url: string;
  /** The full SHA of the supabase/sdk commit. */
  readonly commit: string;
  /** The spec file, from the root of supabase/sdk. */
  readonly path: string;
  readonly line: number;
}

const LINK =
  /https:\/\/github\.com\/supabase\/sdk\/blob\/([0-9a-f]{40})\/(\S+?\.md)\?plain=1#L(\d+)/;

/** The link on a line of a test file, when it holds one. */
export function linkOn(line: string): SpecLink | undefined {
  const match = LINK.exec(line);
  return match === null
    ? undefined
    : {
        url: match[0],
        commit: match[1] ?? "",
        path: match[2] ?? "",
        line: Number(match[3]),
      };
}

/** A test of a file, with the line sync owns above it. */
export interface PlacedTest {
  readonly test: FoundTest;
  /** The 0-based index of the line that holds its link. */
  readonly linkAt?: number;
  readonly link?: SpecLink;
  /** The 0-based index of the line that marks it retired. */
  readonly retiredAt?: number;
}

/**
 * Pairs each test of a file with its line: the nearest link or retired marker
 * above its id marker, below the test before it. So a link belongs to the
 * first id marker below it.
 *
 * `orphans` are the 0-based indexes of the link lines that no test claimed.
 */
export function placeTests(
  lines: readonly string[],
  found: readonly FoundTest[],
): { placed: PlacedTest[]; orphans: number[] } {
  const ordered = [...found].sort((a, b) => a.line - b.line);
  const claimed = new Set<number>();
  const placed: PlacedTest[] = [];
  let floor = 0;
  for (const test of ordered) {
    // `test.line` is 1-based, so the line above the marker is index line - 2.
    let entry: PlacedTest = { test };
    for (let at = test.line - 2; at >= floor; at--) {
      const line = lines[at] ?? "";
      const link = linkOn(line);
      if (link !== undefined) {
        entry = { test, linkAt: at, link };
        claimed.add(at);
        break;
      }
      if (line.includes(RETIRED_MARKER_KEY)) {
        entry = { test, retiredAt: at };
        break;
      }
    }
    placed.push(entry);
    floor = test.line;
  }
  const orphans = lines.flatMap((line, at) =>
    linkOn(line) !== undefined && !claimed.has(at) ? [at] : [],
  );
  return { placed, orphans };
}
