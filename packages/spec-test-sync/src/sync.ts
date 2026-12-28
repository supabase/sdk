import { isAbsolute, join, normalize, sep } from "node:path";
import { SyncError } from "./errors.ts";
import type { SpecTestGenerator } from "./generator.ts";
import {
  INSERT_MARKER,
  INSERT_MARKER_KEY,
  placeTests,
  RETIRED_MARKER_KEY,
} from "./lines.ts";
import { type SpecCapability, type SpecTest, testsOf } from "./model.ts";
import type { FoundTest, ReadTests } from "./reader.ts";
import {
  type GeneratedStub,
  generateFile,
  generateStubs,
  GeneratorContractError,
} from "./walk.ts";

/** The statuses of a capability that need every id of its spec in the SDK. */
const NEEDS_TESTS: ReadonlySet<string> = new Set([
  "implemented",
  "partially_implemented",
]);

/** A test id that a spec once had and that is never used again. */
export interface RetiredTest {
  readonly id: string;
  /** The day it was retired, as `YYYY-MM-DD`. */
  readonly date: string;
  /** The id of the test that replaces it, when one does. */
  readonly replacedBy?: string;
}

/**
 * The ids of the tests of a spec file that read differently now than at
 * `commit`, or that the file did not have then. `undefined` when the file
 * cannot be read at that commit: the commit is not in the checkout.
 */
export type ChangedSince = (
  commit: string,
  specPath: string,
) => ReadonlySet<string> | undefined;

export interface SyncInput {
  /** The capabilities whose spec has tests. */
  readonly capabilities: readonly SpecCapability[];
  /** Capability id to its status in the SDK's compliance file. */
  readonly statuses: Readonly<Record<string, string>>;
  /** Capability area to the folder of its test files, as an absolute path. */
  readonly output: Readonly<Record<string, string>>;
  /** What a test file and a stub look like in the SDK. */
  readonly generator: SpecTestGenerator;
  /** Which tests a test file of the SDK holds. */
  readonly reader: ReadTests;
  /** The text of a test file, or `undefined` when there is none. */
  readonly read: (path: string) => string | undefined;
  /** The full SHA of the supabase/sdk commit the specs were read at. */
  readonly commit: string;
  /** What changed in a spec file since the commit a link names. */
  readonly changedSince: ChangedSince;
  /** The retired tests, by id. */
  readonly retired: ReadonlyMap<string, RetiredTest>;
}

/** What sync decided for the test file of one capability. */
export interface SyncedFile {
  /** Absolute path of the test file. */
  readonly path: string;
  readonly capabilityId: string;
  readonly change: "created" | "updated" | "unchanged";
  /** The text the file has after the run. */
  readonly content: string;
  /** Qualified ids of the stubs the run added, in spec order. */
  readonly added: readonly string[];
  /**
   * Qualified ids of the tests whose link the run moved to the current
   * commit, because their scenario changed since the commit the link named.
   */
  readonly refreshed: readonly string[];
  /** Qualified ids of the tests the run marked as retired. */
  readonly retired: readonly string[];
}

const lines = (text: string): string[] => text.split("\n");

const markerLines = (text: string): number =>
  lines(text).filter((line) => line.includes(INSERT_MARKER_KEY)).length;

/** The tests a reader finds in `text`, the text of the file at `path`, by id. */
function readTests(
  reader: ReadTests,
  text: string,
  path: string,
): Map<string, FoundTest[]> {
  const found = new Map<string, FoundTest[]>();
  for (const test of reader(text, path)) {
    found.set(test.id, [...(found.get(test.id) ?? []), test]);
  }
  return found;
}

/**
 * Holds what sync is about to write to the contract, by reading it back: each
 * stub it added is there once, with its link, marked not implemented. So a
 * generator and a reader that disagree fail here, and not as a test file
 * that the next sync cannot read.
 */
function verify(
  content: string,
  added: readonly GeneratedStub[],
  reader: ReadTests,
  path: string,
  problems: string[],
): void {
  const found = readTests(reader, content, path);
  for (const { test, stub } of added) {
    if (!stub.endsWith("\n")) {
      problems.push(`The stub of ${test.id} must end with a line break`);
    }
    if (
      lines(content).filter((line) => line.includes(test.link)).length !== 1
    ) {
      problems.push(`The stub of ${test.id} must hold its link on one line`);
    }
    const tests = found.get(test.id) ?? [];
    if (tests.length !== 1) {
      problems.push(
        `The reader must find the stub of ${test.id} once, and finds it ${tests.length} times`,
      );
    } else if (tests[0]?.state !== "not_implemented") {
      problems.push(
        `The stub of ${test.id} must read back as not_implemented, and reads as ${tests[0]?.state}`,
      );
    } else if (
      tests[0].backend !== undefined &&
      tests[0].backend !== test.backend
    ) {
      problems.push(
        `The stub of ${test.id} must read back as a ${test.backend} test, and reads as a ${tests[0].backend} test`,
      );
    }
  }
}

function create(
  capability: SpecCapability,
  path: string,
  input: SyncInput,
  problems: string[],
): SyncedFile {
  const stubs = generateStubs(input.generator, capability);
  const content = generateFile(input.generator, capability, INSERT_MARKER);
  if (markerLines(content) !== 1) {
    problems.push(
      `The test file of ${capability.id} must hold the insertion marker on one line`,
    );
  }
  verify(content, stubs, input.reader, path, problems);
  return {
    path,
    capabilityId: capability.id,
    change: "created",
    content,
    added: stubs.map(({ test }) => test.id),
    refreshed: [],
    retired: [],
  };
}

const MAX_COLUMNS = 80;

const DELETE_NOTE = "Delete this test.";

/** What the lines above a retired test say, in place of its link. */
function retiredNote(retired: RetiredTest): string {
  const replaced =
    retired.replacedBy === undefined
      ? ""
      : ` and replaced by ${retired.replacedBy}`;
  return `${RETIRED_MARKER_KEY} ${retired.id} was retired on ${retired.date}${replaced}.`;
}

/**
 * Replaces the link on a line with the note of a retired test. The facts are
 * wrapped to `MAX_COLUMNS` and `DELETE_NOTE` is a line of its own. Each line
 * starts and ends with what the link line starts and ends with, so the comment
 * stays as the language wants it, also when it is a block comment, and the
 * first line holds `RETIRED_MARKER_KEY`. An id that is longer than a line stays
 * whole.
 */
function retiredLines(line: string, url: string, retired: RetiredTest): string {
  const start = line.indexOf(url);
  const prefix = line.slice(0, start);
  const suffix = line.slice(start + url.length);
  const wrapped: string[] = [];
  let current = "";
  for (const word of retiredNote(retired).split(" ")) {
    if (current === "") {
      current = prefix + word;
    } else if (current.length + 1 + word.length + suffix.length > MAX_COLUMNS) {
      wrapped.push(current + suffix);
      current = prefix + word;
    } else {
      current += ` ${word}`;
    }
  }
  wrapped.push(current + suffix, prefix + DELETE_NOTE + suffix);
  return wrapped.join("\n");
}

/**
 * Brings the lines that sync owns up to date, in the text of a file: the link
 * of a test whose scenario changed since the commit the link names, and the
 * link of a test whose id is retired. Only the link itself is replaced, so
 * the comment around it stays as the language wants it, and the note of a
 * retired test goes over as many comment lines as it needs.
 */
function refreshLines(
  capability: SpecCapability,
  existing: string,
  found: readonly FoundTest[],
  input: SyncInput,
): { text: string; refreshed: string[]; retired: string[] } {
  const current = new Map(testsOf(capability).map((test) => [test.id, test]));
  const text = lines(existing);
  const refreshed: string[] = [];
  const retired: string[] = [];
  for (const { test, linkAt, link } of placeTests(text, found).placed) {
    if (linkAt === undefined || link === undefined) {
      continue;
    }
    const now = current.get(test.id);
    const gone = input.retired.get(test.id);
    if (now !== undefined) {
      if (link.url === now.link || link.commit === input.commit) {
        continue;
      }
      const changed = input.changedSince(link.commit, link.path);
      if (changed === undefined || changed.has(test.id)) {
        text[linkAt] = (text[linkAt] ?? "").replace(link.url, now.link);
        refreshed.push(test.id);
      }
    } else if (gone !== undefined) {
      text[linkAt] = retiredLines(text[linkAt] ?? "", link.url, gone);
      retired.push(test.id);
    }
  }
  return { text: text.join("\n"), refreshed, retired };
}

function update(
  capability: SpecCapability,
  path: string,
  existing: string,
  input: SyncInput,
  problems: string[],
): SyncedFile {
  const unchanged: SyncedFile = {
    path,
    capabilityId: capability.id,
    change: "unchanged",
    content: existing,
    added: [],
    refreshed: [],
    retired: [],
  };
  const found = input.reader(existing, path);
  const present = readTests(input.reader, existing, path);
  const missing = testsOf(capability).filter((test) => !present.has(test.id));
  const { text, refreshed, retired } = refreshLines(
    capability,
    existing,
    found,
    input,
  );
  if (missing.length === 0 && refreshed.length === 0 && retired.length === 0) {
    return unchanged;
  }

  let content = text;
  let stubs: GeneratedStub[] = [];
  if (missing.length > 0) {
    const markers = markerLines(text);
    if (markers !== 1) {
      problems.push(
        `${path} has ${markers === 0 ? "no" : markers} "${INSERT_MARKER_KEY}" lines. It needs one, where the stubs of new tests go: ${missing.map((test) => test.id).join(", ")}`,
      );
      return unchanged;
    }
    const wanted = new Set(missing.map((test) => test.id));
    stubs = generateStubs(input.generator, capability).filter(({ test }) =>
      wanted.has(test.id),
    );
    const added = stubs
      .map(({ stub }) => stub + input.generator.separator)
      .join("");
    // The start of the marker's line: the stubs go above it, whatever its
    // indent.
    const at = text.lastIndexOf("\n", text.indexOf(INSERT_MARKER_KEY)) + 1;
    content = text.slice(0, at) + added + text.slice(at);
  }

  verify(content, stubs, input.reader, path, problems);
  // The tests that were there are the owner's. A sync must not change how any
  // of them reads.
  const after = readTests(input.reader, content, path);
  for (const [id, tests] of present) {
    const states = (list: readonly FoundTest[] = []): string =>
      list.map((test) => test.state).join(",");
    if (states(after.get(id)) !== states(tests)) {
      problems.push(`Syncing ${path} changes how the reader sees ${id}`);
    }
  }
  return {
    path,
    capabilityId: capability.id,
    change: "updated",
    content,
    added: stubs.map(({ test }) => test.id),
    refreshed,
    retired,
  };
}

/** The test file of a capability, or `undefined` when the path is unusable. */
export function filePath(
  capability: SpecCapability,
  folder: string,
  generator: SpecTestGenerator,
  problems: string[],
): string | undefined {
  const path: unknown = generator.path(capability);
  const relative = typeof path === "string" ? normalize(path) : "";
  if (
    relative === "" ||
    relative === "." ||
    isAbsolute(relative) ||
    relative.split(sep).includes("..")
  ) {
    problems.push(
      `The generator's path must be inside the output folder, for ${capability.id}`,
    );
    return undefined;
  }
  return join(folder, relative);
}

/**
 * The folder of the test file of `capability`, or `undefined` when it needs
 * no spec tests: its area is out of scope, the SDK does not implement it, or
 * its spec has no tests.
 */
export function testFolder(
  capability: SpecCapability,
  input: Pick<SyncInput, "output" | "statuses">,
): string | undefined {
  const folder = input.output[capability.area];
  const status = input.statuses[capability.id];
  return folder !== undefined &&
    status !== undefined &&
    NEEDS_TESTS.has(status) &&
    testsOf(capability).length > 0
    ? folder
    : undefined;
}

/**
 * The test files that sync and check work on, whether they exist or not. A
 * capability whose path the generator gets wrong is left out here: sync and
 * check report it.
 */
export function testFiles(
  input: Pick<SyncInput, "capabilities" | "generator" | "output" | "statuses">,
): string[] {
  const paths = new Set<string>();
  for (const capability of input.capabilities) {
    const folder = testFolder(capability, input);
    const path =
      folder === undefined
        ? undefined
        : filePath(capability, folder, input.generator, []);
    if (path !== undefined) {
      paths.add(path);
    }
  }
  return [...paths];
}

/** Finds the tests of a capability that the generator gives one name. */
function checkNames(
  capability: SpecCapability,
  generator: SpecTestGenerator,
  problems: string[],
): void {
  const owners = new Map<string, SpecTest>();
  for (const test of testsOf(capability)) {
    const name = generator.testName(test, capability);
    if (name === undefined) {
      continue;
    }
    const owner = owners.get(name);
    if (owner === undefined) {
      owners.set(name, test);
    } else {
      problems.push(
        `The generator gives ${owner.id} and ${test.id} the same name: ${name}`,
      );
    }
  }
}

/**
 * Works out the test file of every capability that needs spec tests: one
 * that the SDK implements, in an area it opted into, with tests in its spec.
 * Nothing is written here.
 *
 * - No file yet: the whole file, as the generator writes it.
 * - A file: a stub for each id the reader does not find in it, above the
 *   insertion marker. The link of a test whose scenario changed since the
 *   commit the link names moves to the current commit. The link of a test
 *   whose id is retired becomes a line that says so. No other line changes,
 *   so the bodies stay as their owner wrote them.
 *
 * @throws SyncError when the generator or the reader breaks its contract, or
 *   a file that needs new stubs has no insertion marker.
 */
export function sync(input: SyncInput): SyncedFile[] {
  const problems: string[] = [];
  const files: SyncedFile[] = [];
  const owners = new Map<string, string>();

  for (const capability of input.capabilities) {
    const { id } = capability;
    const folder = testFolder(capability, input);
    if (folder === undefined) {
      continue;
    }

    const path = filePath(capability, folder, input.generator, problems);
    if (path === undefined) {
      continue;
    }
    const owner = owners.get(path);
    if (owner !== undefined) {
      problems.push(
        `The generator gives ${owner} and ${id} the same file: ${path}`,
      );
      continue;
    }
    owners.set(path, id);
    checkNames(capability, input.generator, problems);

    const existing = input.read(path);
    try {
      files.push(
        existing === undefined
          ? create(capability, path, input, problems)
          : update(capability, path, existing, input, problems),
      );
    } catch (error) {
      if (!(error instanceof GeneratorContractError)) {
        throw error;
      }
      problems.push(error.message);
    }
  }

  if (problems.length > 0) {
    throw new SyncError("The spec tests cannot be synced", problems);
  }
  return files;
}
