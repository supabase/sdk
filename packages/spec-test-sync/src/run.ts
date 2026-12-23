import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import {
  normalizeCompliance,
  type RawCompliance,
} from "@supabase/capability-matrix-validator/src/compliance";
import { parse } from "yaml";
import { check, type CheckResult } from "./check.ts";
import { generatorOf } from "./command-generator.ts";
import type { Config } from "./config.ts";
import { SyncError } from "./errors.ts";
import { type CommandFormatter, formattingProblems } from "./formatter.ts";
import { batches, type Program, runProgram } from "./program.ts";
import { loadSpecs, type SpecCheckout } from "./spec.ts";
import {
  sync,
  type SyncedFile,
  type SyncInput,
  testFiles,
  testFolder,
} from "./sync.ts";
import { type TestFileReader, testFileReader } from "./test-file-reader.ts";

/** The capability statuses of the SDK, by capability id. */
function loadStatuses(path: string): Record<string, string> {
  let raw: unknown;
  try {
    raw = parse(readFileSync(path, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyncError(`Cannot read the compliance file ${path}: ${reason}`);
  }
  if (typeof raw !== "object" || raw === null) {
    throw new SyncError(`The compliance file ${path} is not a YAML map`);
  }
  const statuses: Record<string, string> = {};
  for (const [id, entry] of Object.entries(
    normalizeCompliance(raw as RawCompliance),
  )) {
    statuses[id] = entry.status;
  }
  return statuses;
}

/**
 * Reads everything `sync` and `check` work on. Nothing is written here. A
 * generator that is a program is run, for the capabilities that need spec
 * tests, and the test files that exist are read ahead, in one go.
 */
function readInput(
  config: Config,
  directory: string,
  checkout: SpecCheckout,
  reader: TestFileReader,
): SyncInput {
  const output: Record<string, string> = {};
  for (const [area, folder] of Object.entries(config.output)) {
    output[area] = resolve(directory, folder);
  }
  const specs = loadSpecs(checkout);
  const statuses = loadStatuses(resolve(directory, config.compliance));
  const input: SyncInput = {
    capabilities: specs.capabilities,
    statuses,
    output,
    generator: generatorOf(
      config.generator,
      directory,
      specs.capabilities.filter(
        (capability) =>
          testFolder(capability, { output, statuses }) !== undefined,
      ),
    ),
    reader: reader.read,
    read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
    commit: checkout.commit,
    changedSince: specs.changedSince,
    retired: specs.retired,
  };
  reader.readAhead(testFiles(input).filter((path) => existsSync(path)));
  return input;
}

/**
 * Runs `work` with the reader of the config, and removes what the reader
 * left behind afterwards.
 */
function withReader<Result>(
  config: Config,
  directory: string,
  work: (reader: TestFileReader) => Result,
): Result {
  const reader = testFileReader(config.reader, directory);
  try {
    return work(reader);
  } finally {
    reader.close();
  }
}

/** The reason of a failure, as a message shows it. */
const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Puts each file back as it was before the run, `undefined` for one that was
 * not there, after `error` failed the run. Each file is tried, whatever
 * happens to the others. Returns what to throw: `error` itself when every file
 * is back, or else `error` with the files that are not.
 */
function putBack(
  before: ReadonlyMap<string, string | undefined>,
  error: unknown,
): unknown {
  const failed: string[] = [];
  for (const [path, text] of before) {
    try {
      if (text === undefined) {
        rmSync(path, { force: true });
      } else {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
      }
    } catch (cause) {
      failed.push(
        `Cannot put back ${path} as it was before the run: ${reasonOf(cause)}`,
      );
    }
  }
  if (failed.length === 0) {
    return error;
  }
  return error instanceof SyncError
    ? new SyncError(error.summary, [...error.problems, ...failed])
    : new AggregateError([error], [reasonOf(error), ...failed].join("\n"));
}

/**
 * Runs the formatter of the config on the files sync wrote, and reads each one
 * back. The formatter may change their layout, and nothing that sync reads.
 *
 * @throws SyncError when the formatter fails, or changes what sync reads.
 */
function format(
  formatter: CommandFormatter,
  directory: string,
  written: readonly SyncedFile[],
  reader: TestFileReader,
): Map<string, string> {
  const program: Program = {
    role: "formatter",
    command: formatter.command,
    directory,
  };
  for (const batch of batches(written.map((file) => file.path))) {
    runProgram(program, batch);
  }
  const problems: string[] = [];
  const formatted = new Map<string, string>();
  for (const file of written) {
    if (!existsSync(file.path)) {
      problems.push(`The formatter removes ${file.path}`);
      continue;
    }
    let text: string;
    try {
      text = readFileSync(file.path, "utf8");
    } catch (error) {
      problems.push(
        `The formatter leaves ${file.path} unreadable: ${reasonOf(error)}`,
      );
      continue;
    }
    problems.push(
      ...formattingProblems(file.content, text, file.path, reader.read),
    );
    formatted.set(file.path, text);
  }
  if (problems.length > 0) {
    throw new SyncError(
      "The formatter changes what sync reads in the test files",
      problems,
    );
  }
  return formatted;
}

/**
 * Syncs the spec tests of an SDK with the specs of `checkout`, writes the
 * test files that changed, and runs the formatter of the config on them.
 * Everything that touches the file system happens here; `sync` itself is
 * pure, and so are a generator that is a class and a reader that is a
 * function. One that is a program is run from here. `directory` is what the
 * paths in the config are relative to: the folder of the config file.
 */
export function runSync(
  config: Config,
  directory: string,
  checkout: SpecCheckout,
): SyncedFile[] {
  return withReader(config, directory, (reader) => {
    const files = sync(readInput(config, directory, checkout, reader));
    const written = files.filter((file) => file.change !== "unchanged");
    // The text before the run of each file the run writes to, `undefined`
    // for a new one. A file is in it from just before its write.
    const before = new Map<string, string | undefined>();
    try {
      for (const file of written) {
        mkdirSync(dirname(file.path), { recursive: true });
        before.set(
          file.path,
          existsSync(file.path) ? readFileSync(file.path, "utf8") : undefined,
        );
        writeFileSync(file.path, file.content);
      }
      if (config.formatter === undefined || written.length === 0) {
        return files;
      }
      const formatted = format(config.formatter, directory, written, reader);
      return files.map((file) => ({
        ...file,
        content: formatted.get(file.path) ?? file.content,
      }));
    } catch (error) {
      // A file left as sync wrote it reads as up to date, so the next run
      // would not write or format it. Put every file back, and that run
      // redoes both.
      throw putBack(before, error);
    }
  });
}

/**
 * Compares the spec tests of an SDK with the specs of `checkout`. It reads
 * what `runSync` reads and writes nothing.
 */
export function runCheck(
  config: Config,
  directory: string,
  checkout: SpecCheckout,
): CheckResult {
  return withReader(config, directory, (reader) =>
    check(readInput(config, directory, checkout, reader)),
  );
}
