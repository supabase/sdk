import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { SyncError } from "./errors.ts";
import type {
  CommandReader,
  FoundTest,
  ReadTests,
  SpecTestReader,
} from "./reader.ts";

/** The reader of an SDK, as `runSync` and `runCheck` use it. */
export interface TestFileReader {
  /** The spec tests of a test file. */
  readonly read: ReadTests;
  /**
   * Reads the test files at `paths` ahead, so that a reader that is a program
   * starts once for all of them, and not once for each.
   */
  readonly readAhead: (paths: readonly string[]) => void;
  /** Removes the temporary files of the run. */
  readonly close: () => void;
}

const STATES = ["implemented", "not_implemented", "not_applicable", "pending"];
const BACKENDS = ["stack", "mock"];

/**
 * How long the arguments of one run of a program get. Windows takes a command
 * line of 32,767 characters, and the program and its own arguments need room.
 */
const MAX_ARGUMENTS_LENGTH = 30_000;

/** The most a program can print in one run. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** The most lines of a program's standard error that a failure shows. */
const MAX_ERROR_LINES = 20;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `paths`, split so that no run gets more arguments than it can take. */
function batches(paths: readonly string[]): string[][] {
  const all: string[][] = [];
  let batch: string[] = [];
  let length = 0;
  for (const path of paths) {
    if (batch.length > 0 && length + path.length + 1 > MAX_ARGUMENTS_LENGTH) {
      all.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(path);
    length += path.length + 1;
  }
  if (batch.length > 0) {
    all.push(batch);
  }
  return all;
}

/** The test a program printed, or what is wrong with it. */
function parseTest(test: unknown, where: string): FoundTest | string {
  if (!isRecord(test)) {
    return `${where} must be an object`;
  }
  const { id, state, detail, backend, line } = test;
  if (typeof id !== "string" || id === "") {
    return `${where} needs an id`;
  }
  if (typeof state !== "string" || !STATES.includes(state)) {
    return `${where}, ${id}, needs a state: ${STATES.join(", ")}`;
  }
  if (detail !== undefined && typeof detail !== "string") {
    return `${where}, ${id}, has a detail that is not text`;
  }
  if (
    backend !== undefined &&
    (typeof backend !== "string" || !BACKENDS.includes(backend))
  ) {
    return `${where}, ${id}, has a backend that is not ${BACKENDS.join(" or ")}`;
  }
  if (typeof line !== "number" || !Number.isInteger(line) || line < 1) {
    return `${where}, ${id}, needs the line of its id, counted from 1`;
  }
  return {
    id,
    state: state as FoundTest["state"],
    ...(detail === undefined ? {} : { detail }),
    ...(backend === undefined ? {} : { backend: backend as "stack" | "mock" }),
    line,
  };
}

/**
 * The tests of each of `paths`, from what a program printed.
 *
 * @throws SyncError when the program did not keep to its contract.
 */
function parseOutput(
  output: string,
  paths: readonly string[],
  shown: string,
): Map<string, FoundTest[]> {
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    throw new SyncError(`The reader ${shown} must print JSON, and did not`);
  }
  const files = isRecord(answer) ? answer.files : undefined;
  if (!Array.isArray(files)) {
    throw new SyncError(
      `The reader ${shown} must print an object with a list of files`,
    );
  }

  const problems: string[] = [];
  const found = new Map<string, FoundTest[]>();
  for (const file of files as unknown[]) {
    if (
      !isRecord(file) ||
      typeof file.path !== "string" ||
      !Array.isArray(file.tests)
    ) {
      problems.push("Each file needs a path and a list of tests");
      continue;
    }
    const { path } = file;
    if (!paths.includes(path)) {
      problems.push(`${path} is not a file it was asked to read`);
      continue;
    }
    if (found.has(path)) {
      problems.push(`${path} is there twice`);
      continue;
    }
    const tests: FoundTest[] = [];
    (file.tests as unknown[]).forEach((test, at) => {
      const parsed = parseTest(test, `Test ${at + 1} of ${path}`);
      if (typeof parsed === "string") {
        problems.push(parsed);
      } else {
        tests.push(parsed);
      }
    });
    found.set(path, tests);
  }
  for (const path of paths) {
    if (!found.has(path)) {
      problems.push(`${path} is missing`);
    }
  }
  if (problems.length > 0) {
    throw new SyncError(
      `The reader ${shown} printed what its contract does not allow`,
      problems,
    );
  }
  return found;
}

/** A reader that is a function: it needs no path, and nothing ahead. */
function functionReader(reader: SpecTestReader): TestFileReader {
  return {
    read: (text) => reader(text),
    readAhead: () => {},
    close: () => {},
  };
}

/**
 * A reader that is a program. It reads a test file where it is. A text that
 * is in no file yet, which is what sync reads back before it writes, goes to
 * the program as a copy in a temporary folder. What the program found for a
 * text is kept, so each text is read once in a run.
 */
function commandReader(
  reader: CommandReader,
  directory: string,
): TestFileReader {
  const [program = "", ...firstArguments] = reader.command;
  const shown = `\`${reader.command.join(" ")}\``;
  const found = new Map<string, FoundTest[]>();
  let temporary: string | undefined;

  const run = (paths: readonly string[]): Map<string, FoundTest[]> => {
    const result = spawnSync(program, [...firstArguments, ...paths], {
      cwd: directory,
      encoding: "utf8",
      maxBuffer: MAX_OUTPUT_BYTES,
    });
    if (result.error !== undefined) {
      throw new SyncError(
        `Cannot run the reader ${shown}: ${result.error.message}`,
      );
    }
    if (result.status !== 0) {
      const how =
        result.status === null
          ? `was stopped by ${result.signal}`
          : `failed with exit code ${result.status}`;
      throw new SyncError(
        `The reader ${shown} ${how}`,
        result.stderr
          .split("\n")
          .map((line) => line.trimEnd())
          .filter((line) => line !== "")
          .slice(-MAX_ERROR_LINES),
      );
    }
    return parseOutput(result.stdout, paths, shown);
  };

  return {
    read(text, path) {
      const known = found.get(text);
      if (known !== undefined) {
        return known;
      }
      temporary ??= mkdtempSync(join(tmpdir(), "spec-tests-"));
      const copy = join(temporary, basename(path));
      writeFileSync(copy, text);
      const tests = run([copy]).get(copy) ?? [];
      found.set(text, tests);
      return tests;
    },
    readAhead(paths) {
      for (const batch of batches(paths)) {
        const texts = batch.map((path) => readFileSync(path, "utf8"));
        const tests = run(batch);
        batch.forEach((path, at) => {
          found.set(texts[at] ?? "", tests.get(path) ?? []);
        });
      }
    },
    close() {
      if (temporary !== undefined) {
        rmSync(temporary, { recursive: true, force: true });
      }
    },
  };
}

/**
 * The reader of a config, ready to use. `directory` is the folder of the
 * config file, which a program runs in.
 */
export function testFileReader(
  reader: SpecTestReader | CommandReader,
  directory: string,
): TestFileReader {
  return typeof reader === "function"
    ? functionReader(reader)
    : commandReader(reader, directory);
}
