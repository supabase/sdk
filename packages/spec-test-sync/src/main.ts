import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { type Config, parseConfig } from "./config";
import { SyncError } from "./errors";
import { runSync } from "./run";
import { readCheckout, type SpecCheckout } from "./spec";
import type { SyncedFile } from "./sync";

export interface Output {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const DEFAULT_CONFIG = "spec-tests.config.mjs";

const USAGE = `Usage: spec-tests sync [--config <file>]

Keeps the spec tests of an SDK in line with the capability specs of
supabase/sdk: the tests of the scenarios in their "## Tests" sections.

sync writes one test file for each capability that the SDK implements and
whose spec has tests, with one stub for each test. In a file that is there
already, it adds a stub for each new test and changes no other line.

What a test file and a stub look like is the SDK's own generator. Which tests
a file holds is the SDK's own reader. The config names both. The specs are
read from the checkout of supabase/sdk that this package is part of.

The config defaults to ./${DEFAULT_CONFIG}.
`;

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What a sync did, file by file. */
export function formatSync(
  files: readonly SyncedFile[],
  checkout: SpecCheckout,
  cwd: string,
): string {
  const lines = [`Read the specs of supabase/sdk at ${checkout.commit}`];
  const name = (file: SyncedFile): string => relative(cwd, file.path);
  for (const file of files) {
    if (file.change === "created") {
      lines.push(
        `Created ${name(file)} with ${plural(file.added.length, "stub")}`,
      );
    } else if (file.change === "updated") {
      lines.push(
        `Added ${plural(file.added.length, "stub")} to ${name(file)}:`,
        ...file.added.map((id) => `  ${id}`),
      );
    }
  }
  const unchanged = files.filter((file) => file.change === "unchanged").length;
  if (files.length === 0) {
    lines.push("No capability in scope has spec tests");
  } else if (unchanged > 0) {
    lines.push(`${plural(unchanged, "test file")} already up to date`);
  }
  return `${lines.join("\n")}\n`;
}

type Command =
  | { readonly name: "help" }
  | { readonly name: "sync"; readonly config: string };

function parseCommand(args: readonly string[]): Command | undefined {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        config: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch {
    return undefined;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    return { name: "help" };
  }
  return positionals.length === 1 && positionals[0] === "sync"
    ? { name: "sync", config: values.config ?? DEFAULT_CONFIG }
    : undefined;
}

async function loadConfig(path: string): Promise<Config> {
  let module: { default?: unknown };
  try {
    module = (await import(pathToFileURL(path).href)) as typeof module;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyncError(`Cannot load the config ${path}: ${reason}`);
  }
  return parseConfig(module.default);
}

/**
 * The checkout of supabase/sdk this package is part of. The source and the
 * built files are both three folders below its root.
 */
function ownCheckout(): SpecCheckout {
  const here = dirname(fileURLToPath(import.meta.url));
  return readCheckout(resolve(here, "..", "..", ".."));
}

/**
 * Runs the command line and returns the exit code. `checkout` says where the
 * specs come from. By default that is the checkout this package is part of.
 */
export async function main(
  args: readonly string[],
  output: Output,
  cwd: string = process.cwd(),
  checkout: () => SpecCheckout = ownCheckout,
): Promise<number> {
  const command = parseCommand(args);
  if (command === undefined) {
    output.stderr(USAGE);
    return 2;
  }
  if (command.name === "help") {
    output.stdout(USAGE);
    return 0;
  }

  const path = resolve(cwd, command.config);
  try {
    const config = await loadConfig(path);
    const specs = checkout();
    if (specs.dirty) {
      output.stderr(
        `spec-tests: warning: the spec files in ${specs.root} differ from commit ${specs.commit}. The links in the test files name that commit, so their lines can be off. Commit the specs, then sync again.\n`,
      );
    }
    const files = runSync(config, dirname(path), specs);
    output.stdout(formatSync(files, specs, cwd));
    return 0;
  } catch (error) {
    // A SyncError is something the person running this can fix, so it gets a
    // message. Anything else is a bug and keeps its stack trace.
    if (!(error instanceof SyncError)) {
      throw error;
    }
    output.stderr(`spec-tests: ${error.message}\n`);
    return 1;
  }
}
