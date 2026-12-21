import { readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import type { CheckFinding, CheckResult, TestState } from "./check.ts";
import { type Config, parseConfig } from "./config.ts";
import { SyncError } from "./errors.ts";
import { type OpenedSpecs, type OpenSpecs, openSpecs } from "./reference.ts";
import { runCheck, runSync } from "./run.ts";
import type { SpecCheckout } from "./spec.ts";
import type { SyncedFile } from "./sync.ts";

export interface Output {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const DEFAULT_CONFIG = "spec-tests.config.mjs";

const USAGE = `Usage: spec-tests sync --specs <reference> [--config <file>]
       spec-tests check --specs <reference> [--config <file>] [--json]
                        [--baseline <file>]

Keeps the spec tests of an SDK in line with the capability specs of
supabase/sdk: the tests of the scenarios in their "## Tests" sections.

--specs names the specs to read. A commit, a tag or a branch of supabase/sdk
is fetched from GitHub with git: a commit by all 40 characters. The folder of
a checkout of supabase/sdk is read as it is.

sync writes one test file for each capability that the SDK implements and
whose spec has tests, with one stub for each test. In a file that is there
already, it adds a stub for each new test, moves the link of a test whose
scenario was reworded, marks a test whose id is retired, and changes no other
line.

check compares the tests with the specs and writes nothing. Something broken
in the test files fails it: an id the spec does not know, an id twice, a test
without its link. A test file that is only behind the spec is reported and
does not fail it: sync brings it up to date. With --baseline, which names the
--json output of a check of the base branch, a finding that the baseline does
not have fails too: the change under review caused it. --json prints one row
per required test, with its state.

What a test file and a stub look like is the SDK's own generator. Which tests
a file holds is the SDK's own reader. The config names both.

The config defaults to ./${DEFAULT_CONFIG}. A file that ends in .json, .yaml
or .yml is read as data, and names a program as its generator and its reader.

Exit codes: 0, 1 when a sync cannot be done or a check fails, 2 when the
command line is not known or a check cannot run.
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
      const groups: [readonly string[], string][] = [
        [
          file.added,
          `Added ${plural(file.added.length, "stub")} to ${name(file)}:`,
        ],
        [
          file.refreshed,
          `Moved the link of ${plural(file.refreshed.length, "test")} in ${name(file)} to the current spec. The text of each scenario changed under the same id, which only a wording fix or a clarification may do. Check that each body still fits:`,
        ],
        [
          file.retired,
          `Marked ${plural(file.retired.length, "retired test")} in ${name(file)}. Delete each one:`,
        ],
      ];
      for (const [ids, headline] of groups) {
        if (ids.length > 0) {
          lines.push(headline, ...ids.map((id) => `  ${id}`));
        }
      }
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

/** What `check --json` prints. A later check takes it as its baseline. */
export interface CheckReport extends CheckResult {
  /** The commit of supabase/sdk the specs were read at. */
  readonly commit: string;
  /** How many of `findings` fail the check. */
  readonly failed: number;
}

const STATES: readonly [TestState, string][] = [
  ["implemented", "implemented"],
  ["not_implemented", "not implemented"],
  ["pending", "pending"],
  ["not_applicable", "not applicable"],
  ["missing", "missing"],
];

/** What tells two findings apart, in a path that two checkouts share. */
const findingKey = (finding: CheckFinding): string =>
  `${finding.code} ${finding.id ?? finding.file}`;

/**
 * The findings that fail a check: every broken one, and each one that is
 * behind the spec and that the baseline does not have.
 */
export function failingFindings(
  findings: readonly CheckFinding[],
  baseline?: readonly CheckFinding[],
): CheckFinding[] {
  const known = baseline && new Set(baseline.map(findingKey));
  return findings.filter(
    (finding) =>
      finding.kind === "broken" ||
      (known !== undefined && !known.has(findingKey(finding))),
  );
}

/** What a check found, for a person. */
export function formatCheck(
  report: CheckReport,
  withBaseline: boolean,
): string {
  const count = (state: TestState): number =>
    report.tests.filter((test) => test.state === state).length;
  const lines = [
    `Read the specs of supabase/sdk at ${report.commit}`,
    `${plural(report.tests.length, "spec test")}: ${STATES.map(([state, label]) => `${count(state)} ${label}`).join(", ")}`,
  ];
  const list = (kind: CheckFinding["kind"], headline: string): void => {
    const findings = report.findings.filter((finding) => finding.kind === kind);
    if (findings.length > 0) {
      lines.push(
        "",
        headline,
        ...findings.map(
          ({ file, line, message }) =>
            `  ${line === undefined ? file : `${file}:${line}`}: ${message}`,
        ),
      );
    }
  };
  list("broken", "Broken:");
  list("behind", "Behind the spec. A sync brings these up to date:");
  lines.push(
    "",
    report.failed === 0
      ? "The spec tests pass the check"
      : withBaseline
        ? `The check fails: ${plural(report.failed, "finding")}, broken or not in the baseline`
        : `The check fails: ${plural(report.failed, "broken finding")}`,
  );
  return `${lines.join("\n")}\n`;
}

type Command =
  | { readonly name: "help" }
  // A sync or a check that does not say which specs to read.
  | { readonly name: "no-specs"; readonly command: "sync" | "check" }
  | { readonly name: "sync"; readonly config: string; readonly specs: string }
  | {
      readonly name: "check";
      readonly config: string;
      readonly specs: string;
      readonly json: boolean;
      readonly baseline?: string;
    };

function parseCommand(args: readonly string[]): Command | undefined {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        config: { type: "string" },
        specs: { type: "string" },
        json: { type: "boolean" },
        baseline: { type: "string" },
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
  const config = values.config ?? DEFAULT_CONFIG;
  const [name, ...extra] = positionals;
  if (extra.length > 0 || (name !== "sync" && name !== "check")) {
    return undefined;
  }
  // A sync reports in words and has nothing to compare with.
  if (name === "sync" && (values.json || values.baseline !== undefined)) {
    return undefined;
  }
  const specs = values.specs;
  if (specs === undefined || specs === "") {
    return { name: "no-specs", command: name };
  }
  return name === "sync"
    ? { name, config, specs }
    : {
        name,
        config,
        specs,
        json: values.json ?? false,
        ...(values.baseline === undefined ? {} : { baseline: values.baseline }),
      };
}

/** The findings of an earlier `check --json`, from its file. */
function readBaseline(path: string): CheckFinding[] {
  try {
    const report = JSON.parse(
      readFileSync(path, "utf8"),
    ) as Partial<CheckReport>;
    if (Array.isArray(report.findings)) {
      return report.findings;
    }
  } catch {
    // Reported below, with the file that is no JSON.
  }
  throw new SyncError(
    `The baseline ${path} is not the --json output of a check`,
  );
}

/** How a config that is data is read, by the extension of its file. */
const DATA_CONFIGS: Readonly<Record<string, (text: string) => unknown>> = {
  ".json": (text) => JSON.parse(text) as unknown,
  ".yaml": (text) => parse(text) as unknown,
  ".yml": (text) => parse(text) as unknown,
};

/**
 * The config in the file at `path`: what a module exports by default, or
 * what a JSON or a YAML file holds.
 */
async function loadConfig(path: string): Promise<Config> {
  const readData = DATA_CONFIGS[extname(path).toLowerCase()];
  let config: unknown;
  try {
    config =
      readData === undefined
        ? ((await import(pathToFileURL(path).href)) as { default?: unknown })
            .default
        : readData(readFileSync(path, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SyncError(`Cannot load the config ${path}: ${reason}`);
  }
  return parseConfig(config);
}

/**
 * Runs the command line and returns the exit code. `open` opens the specs
 * that `--specs` names. By default a commit, a tag or a branch is fetched
 * from supabase/sdk on GitHub.
 */
export async function main(
  args: readonly string[],
  output: Output,
  cwd: string = process.cwd(),
  open: OpenSpecs = openSpecs,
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
  if (command.name === "no-specs") {
    output.stderr(
      `spec-tests: ${command.command} needs --specs <reference>: a commit, a tag or a branch of supabase/sdk, or the folder of a checkout of it.\n`,
    );
    return 2;
  }

  const path = resolve(cwd, command.config);
  let opened: OpenedSpecs | undefined;
  try {
    const config = await loadConfig(path);
    opened = open(command.specs, cwd);
    const specs = opened.checkout;
    if (command.name === "check") {
      const baseline =
        command.baseline === undefined
          ? undefined
          : readBaseline(resolve(cwd, command.baseline));
      const result = runCheck(config, dirname(path), specs);
      // Paths from the working directory, so that the report of one checkout
      // can be the baseline of another.
      const findings = result.findings.map((finding) => ({
        ...finding,
        file: relative(cwd, finding.file),
      }));
      const report: CheckReport = {
        commit: specs.commit,
        failed: failingFindings(findings, baseline).length,
        tests: result.tests.map((test) =>
          test.file === undefined
            ? test
            : { ...test, file: relative(cwd, test.file) },
        ),
        findings,
      };
      output.stdout(
        command.json
          ? `${JSON.stringify(report, null, 2)}\n`
          : formatCheck(report, baseline !== undefined),
      );
      return report.failed === 0 ? 0 : 1;
    }
    if (specs.dirty) {
      output.stderr(
        `spec-tests: warning: the spec files in ${specs.root} differ from commit ${specs.commit}. The links in the test files name that commit, so their lines can be off. Commit the specs, then sync again.`,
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
    // A check that cannot run is not a check that failed.
    return command.name === "check" ? 2 : 1;
  } finally {
    opened?.close();
  }
}
