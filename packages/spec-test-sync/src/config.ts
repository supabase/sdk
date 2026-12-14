import { SyncError } from "./errors.ts";
import type { SpecTestGenerator } from "./generator.ts";
import type { CommandReader, SpecTestReader } from "./reader.ts";

/**
 * What an SDK repository tells sync. Paths are relative to the config file.
 * The config names no commit of supabase/sdk: `--specs` tells each run which
 * specs to read.
 */
export interface Config {
  /**
   * The SDK's `sdk-compliance.yaml`. A capability needs spec tests when its
   * status there is `implemented` or `partially_implemented`.
   */
  readonly compliance: string;
  /** The SDK's generator: what a test file and a stub look like. */
  readonly generator: SpecTestGenerator;
  /**
   * The SDK's reader: which tests a test file holds. A function from the text
   * of the file to its tests, or a program that reads the file.
   */
  readonly reader: SpecTestReader | CommandReader;
  /**
   * Capability area to the folder its test files go in: `auth`, `storage`.
   * An area left out is out of scope: the SDK has no spec tests for it.
   */
  readonly output: Readonly<Record<string, string>>;
}

/** Types a config in a `spec-tests.config.mjs` file. */
export const defineConfig = (config: Config): Config => config;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isPath = (value: unknown): value is string =>
  typeof value === "string" && value !== "";

/** A capability area, as the first segment of a capability id. */
const AREA = /^[a-z][a-z0-9_]*$/;

const KNOWN_KEYS = ["compliance", "generator", "reader", "output"];

/** What sync calls on a generator. The base class gives the last four. */
const GENERATOR_METHODS = [
  "path",
  "visitCapability",
  "visitTest",
  "visitScenario",
  "visitScenarioTemplate",
  "visitExample",
  "testName",
];

/** What is wrong with the `reader` of a config. */
function readerProblems(reader: unknown): string[] {
  if (typeof reader === "function") {
    return [];
  }
  if (!isRecord(reader)) {
    return [
      "reader must be a function, or an object with the command of a program",
    ];
  }
  const problems = Object.keys(reader)
    .filter((key) => key !== "command")
    .map((key) => `reader.${key} is not a known option`);
  const command = reader.command;
  if (
    !Array.isArray(command) ||
    command.length === 0 ||
    !command.every(isPath)
  ) {
    problems.push(
      "reader.command must list the program and its arguments, each as text",
    );
  }
  return problems;
}

/**
 * Checks what a config file exports. A key that is not known is a problem: it
 * is nearly always a typo, and a typo in `output` would otherwise leave an
 * area out without a word.
 */
export function parseConfig(value: unknown): Config {
  const problems: string[] = [];
  if (!isRecord(value)) {
    throw new SyncError("The config is invalid", [
      "The config must be an object",
    ]);
  }
  for (const key of Object.keys(value)) {
    if (!KNOWN_KEYS.includes(key)) {
      problems.push(`${key} is not a known option`);
    }
  }
  if (!isPath(value.compliance)) {
    problems.push("compliance must be a path");
  }

  const generator = value.generator;
  const missing = GENERATOR_METHODS.filter(
    (method) =>
      typeof (generator as Record<string, unknown> | undefined)?.[method] !==
      "function",
  );
  if (typeof generator !== "object" || generator === null) {
    problems.push(
      "generator must be an instance of a class that extends SpecTestGenerator",
    );
  } else if (missing.length > 0) {
    problems.push(
      `generator has no ${missing.join(", ")}. It must extend SpecTestGenerator of @supabase/sdk-spec-test-sync`,
    );
  } else if (
    typeof (generator as { separator?: unknown }).separator !== "string"
  ) {
    problems.push("generator.separator must be a string");
  }

  problems.push(...readerProblems(value.reader));

  const output = value.output;
  if (!isRecord(output)) {
    problems.push("output must map capability areas to folders");
  } else {
    for (const [area, folder] of Object.entries(output)) {
      if (!AREA.test(area)) {
        problems.push(`output.${area} is not the name of a capability area`);
      }
      if (!isPath(folder)) {
        problems.push(`output.${area} must be a path`);
      }
    }
  }
  if (problems.length > 0) {
    throw new SyncError("The config is invalid", problems);
  }
  return value as unknown as Config;
}
