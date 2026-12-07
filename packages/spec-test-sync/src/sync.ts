import { isAbsolute, join, normalize, sep } from "node:path";
import { SyncError } from "./errors";
import type { SpecTestGenerator } from "./generator";
import { type SpecCapability, type SpecTest, testsOf } from "./model";
import type { FoundTest, SpecTestReader } from "./reader";
import {
  type GeneratedStub,
  generateFile,
  generateStubs,
  GeneratorContractError,
} from "./walk";

/**
 * The insertion marker, as a generator gets it for a new file. Sync finds the
 * line by `INSERT_MARKER_KEY`, so the words after it may change.
 */
export const INSERT_MARKER = "spec-tests-insert: new stubs go above this line";
export const INSERT_MARKER_KEY = "spec-tests-insert:";

/** The statuses of a capability that need every id of its spec in the SDK. */
const NEEDS_TESTS: ReadonlySet<string> = new Set([
  "implemented",
  "partially_implemented",
]);

export interface SyncInput {
  /** The capabilities whose spec has tests. */
  readonly capabilities: readonly SpecCapability[];
  /** Capability id to its status in the SDK's compliance file. */
  readonly statuses: Readonly<Record<string, string>>;
  /** Capability area to the folder of its test files, as an absolute path. */
  readonly output: Readonly<Record<string, string>>;
  /** What a test file and a stub look like in the SDK. */
  readonly generator: SpecTestGenerator;
  /** Which tests the text of a test file of the SDK holds. */
  readonly reader: SpecTestReader;
  /** The text of a test file, or `undefined` when there is none. */
  readonly read: (path: string) => string | undefined;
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
}

const lines = (text: string): string[] => text.split("\n");

const markerLines = (text: string): number =>
  lines(text).filter((line) => line.includes(INSERT_MARKER_KEY)).length;

/** The tests a reader finds in `text`, by id. */
function readTests(
  reader: SpecTestReader,
  text: string,
): Map<string, FoundTest[]> {
  const found = new Map<string, FoundTest[]>();
  for (const test of reader(text)) {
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
  reader: SpecTestReader,
  problems: string[],
): void {
  const found = readTests(reader, content);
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
  verify(content, stubs, input.reader, problems);
  return {
    path,
    capabilityId: capability.id,
    change: "created",
    content,
    added: stubs.map(({ test }) => test.id),
  };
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
  };
  const present = readTests(input.reader, existing);
  const missing = testsOf(capability).filter((test) => !present.has(test.id));
  if (missing.length === 0) {
    return unchanged;
  }

  const markers = markerLines(existing);
  if (markers !== 1) {
    problems.push(
      `${path} has ${markers === 0 ? "no" : markers} "${INSERT_MARKER_KEY}" lines. It needs one, where the stubs of new tests go: ${missing.map((test) => test.id).join(", ")}`,
    );
    return unchanged;
  }

  const wanted = new Set(missing.map((test) => test.id));
  const stubs = generateStubs(input.generator, capability).filter(({ test }) =>
    wanted.has(test.id),
  );
  const text = stubs
    .map(({ stub }) => stub + input.generator.separator)
    .join("");
  // The start of the marker's line: the stubs go above it, whatever its indent.
  const at =
    existing.lastIndexOf("\n", existing.indexOf(INSERT_MARKER_KEY)) + 1;
  const content = existing.slice(0, at) + text + existing.slice(at);

  verify(content, stubs, input.reader, problems);
  // The tests that were there are the owner's. Adding stubs must not change
  // how any of them reads.
  const after = readTests(input.reader, content);
  for (const [id, tests] of present) {
    const states = (found: readonly FoundTest[] = []): string =>
      found.map((test) => test.state).join(",");
    if (states(after.get(id)) !== states(tests)) {
      problems.push(
        `Adding stubs to ${path} changes how the reader sees ${id}`,
      );
    }
  }
  return {
    path,
    capabilityId: capability.id,
    change: "updated",
    content,
    added: stubs.map(({ test }) => test.id),
  };
}

/** The test file of a capability, or `undefined` when the path is unusable. */
function filePath(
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
 *   insertion marker. No other line changes, so the bodies stay as their
 *   owner wrote them.
 *
 * @throws SyncError when the generator or the reader breaks its contract, or
 *   a file that needs new stubs has no insertion marker.
 */
export function sync(input: SyncInput): SyncedFile[] {
  const problems: string[] = [];
  const files: SyncedFile[] = [];
  const owners = new Map<string, string>();

  for (const capability of input.capabilities) {
    const { id, area } = capability;
    const folder = input.output[area];
    const status = input.statuses[id];
    if (
      folder === undefined ||
      status === undefined ||
      !NEEDS_TESTS.has(status) ||
      testsOf(capability).length === 0
    ) {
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
