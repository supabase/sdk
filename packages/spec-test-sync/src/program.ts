import { spawnSync } from "node:child_process";
import { SyncError } from "./errors.ts";

/** The most a program can print in one run. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** The most lines of a program's standard error that a failure shows. */
const MAX_ERROR_LINES = 20;

/**
 * How long the arguments of one run of a program get. Windows takes a command
 * line of 32,767 characters, and the program and its own arguments need room.
 */
const MAX_ARGUMENTS_LENGTH = 30_000;

/** A program of an SDK that a run starts: its reader, generator or formatter. */
export interface Program {
  /** What the program is for the SDK. A message names it. */
  readonly role: "reader" | "generator" | "formatter";
  /** The program, and its first arguments. */
  readonly command: readonly string[];
  /** The folder the program runs in: the folder of the config file. */
  readonly directory: string;
}

/** What a run needs of `spawnSync`. A test stands in for it. */
export type Spawn = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly encoding: "utf8";
    readonly maxBuffer: number;
    readonly input?: string;
  },
) => {
  readonly status: number | null;
  readonly signal: string | null;
  readonly error?: Error;
  readonly stdout: string;
  readonly stderr: string;
};

/** `paths`, split so that no run gets more arguments than it can take. */
export function batches(paths: readonly string[]): string[][] {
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

/** The command of a program, as a message shows it. */
export const shown = (program: Program): string =>
  `\`${program.command.join(" ")}\``;

/**
 * Runs a program with no shell, with `args` after its own arguments and
 * `input` as its standard input, and returns what it printed to its standard
 * output.
 *
 * @throws SyncError when the program cannot be run, or does not exit with 0.
 *   What it wrote to its standard error is the reason.
 */
export function runProgram(
  program: Program,
  args: readonly string[] = [],
  input?: string,
  spawn: Spawn = spawnSync,
): string {
  const [name = "", ...firstArguments] = program.command;
  const result = spawn(name, [...firstArguments, ...args], {
    cwd: program.directory,
    encoding: "utf8",
    maxBuffer: MAX_OUTPUT_BYTES,
    ...(input === undefined ? {} : { input }),
  });
  // A program that exits before it has read its standard input leaves the
  // write to it with EPIPE. The program did run, so its exit code and its
  // standard error say what happened, and not the write.
  const exitedEarly =
    (result.error as NodeJS.ErrnoException | undefined)?.code === "EPIPE";
  if (result.error !== undefined && !exitedEarly) {
    throw new SyncError(
      `Cannot run the ${program.role} ${shown(program)}: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    const how =
      result.status === null
        ? `was stopped by ${result.signal}`
        : `failed with exit code ${result.status}`;
    throw new SyncError(
      `The ${program.role} ${shown(program)} ${how}`,
      result.stderr
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line !== "")
        .slice(-MAX_ERROR_LINES),
    );
  }
  return result.stdout;
}
