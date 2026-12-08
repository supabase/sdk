import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { loadAreas } from "./load";
import { checkSchema } from "./schema";
import { checkStructural, checkSpecs, listSpecFiles } from "./structural";
import { computeParity, type ParityReport } from "./report";
import { checkSpecTests, type SpecTestsSummary } from "./spec-tests/check";
import { parseSpecTests } from "./spec-tests/parse";
import {
  checkRetiredTests,
  loadRetiredTests,
  RETIRED_TESTS_FILE,
} from "./spec-tests/retired";
import type { Finding } from "./types";

export interface RunOptions {
  mode: "validate" | "report";
  capabilitiesDir: string;
  schema: object;
  specsDir?: string;
  changedFiles?: string[];
  /** Fail a spec file that has no `## Tests` section. */
  requireTests?: boolean;
}

export interface RunResult {
  findings: Finding[];
  errorCount: number;
  report?: ParityReport;
  /** Set in validate mode when there is a specs directory. */
  specTests?: SpecTestsSummary;
}

export async function run(opts: RunOptions): Promise<RunResult> {
  const { areas, findings: loadFindings } = loadAreas(opts.capabilitiesDir);

  if (opts.mode === "report") {
    return {
      findings: loadFindings,
      errorCount: loadFindings.filter((f) => f.level === "error").length,
      report: computeParity(areas, {}),
    };
  }

  const findings: Finding[] = [...loadFindings];
  findings.push(...checkSchema(areas, opts.schema));
  findings.push(...checkStructural(areas));

  let specTests: SpecTestsSummary | undefined;
  if (opts.specsDir) {
    const knownIds = new Set(
      areas.flatMap((a) => a.area.features.map((f) => f.id)),
    );
    findings.push(...checkSpecs(opts.specsDir, knownIds));

    const specs = listSpecFiles(opts.specsDir).map((spec) => ({
      ...spec,
      markdown: readFileSync(spec.file, "utf8"),
    }));
    const checked = checkSpecTests(specs, {
      requireTests: opts.requireTests ?? false,
    });
    findings.push(...checked.findings);
    specTests = checked.summary;

    // A retired test id is never used again.
    const { retired, findings: retiredFindings } = loadRetiredTests(
      opts.specsDir,
    );
    findings.push(...retiredFindings);
    const live = specs.flatMap((spec) => {
      const result = parseSpecTests(spec.markdown, spec.id);
      return result.status === "valid"
        ? result.tests.tests.map((test) => ({
            id: test.id,
            file: spec.file,
            line: test.line,
          }))
        : [];
    });
    findings.push(
      ...checkRetiredTests(
        retired,
        live,
        join(opts.specsDir, RETIRED_TESTS_FILE),
      ),
    );
  }

  const errorCount = findings.filter((f) => f.level === "error").length;
  return { findings, errorCount, specTests };
}

/** `file:line` when the finding has a line, so editors can jump to it. */
function locate(finding: Finding): string {
  return finding.line === undefined
    ? finding.file
    : `${finding.file}:${finding.line}`;
}

export function describeSpecTests(summary: SpecTestsSummary): string {
  const files = `${summary.withTests} of ${summary.specFiles} spec files have a "## Tests" section`;
  return summary.tests === 0
    ? `Spec tests: ${files}.`
    : `Spec tests: ${files}, with ${summary.tests} test(s), ${summary.mockTests} tagged @mock.`;
}

function packageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..");
}

// `--online` is what the `validate:online` script passes. Nothing reads it.
const KNOWN_OPTIONS = ["--online", "--require-tests"];

async function main(): Promise<void> {
  const root = packageRoot();
  const argv = process.argv.slice(2);
  const mode = (argv[0] === "report" ? "report" : "validate") as
    | "validate"
    | "report";
  const positionals = argv.slice(1).filter((a) => !a.startsWith("--"));

  // A mistyped option must not pass as "no option": `--require-tests` is what
  // makes tests mandatory.
  const options = argv.filter((a) => a.startsWith("--"));
  const unknown = options.filter((o) => !KNOWN_OPTIONS.includes(o));
  if (unknown.length > 0) {
    console.error(
      `Unknown option ${unknown.join(", ")}. Options: ${KNOWN_OPTIONS.join(", ")}.`,
    );
    process.exit(2);
  }

  const schema = JSON.parse(
    readFileSync(join(root, "schema", "capability-matrix.schema.json"), "utf8"),
  );
  const result = await run({
    mode,
    capabilitiesDir: join(root, "capabilities"),
    specsDir: join(root, "specs"),
    schema,
    changedFiles: positionals.length > 0 ? positionals : undefined,
    requireTests: options.includes("--require-tests"),
  });

  if (result.report) {
    console.log(JSON.stringify(result.report, null, 2));
    if (result.findings.length > 0) {
      for (const f of result.findings) {
        const tag = f.level === "error" ? "ERROR" : "WARN ";
        process.stderr.write(`${tag} ${locate(f)}: ${f.message}\n`);
      }
    }
    return;
  }

  for (const f of result.findings) {
    const tag = f.level === "error" ? "ERROR" : "WARN ";
    console.log(`${tag} ${locate(f)}: ${f.message}`);
  }
  if (result.specTests) {
    console.log(`\n${describeSpecTests(result.specTests)}`);
  }
  if (result.errorCount > 0) {
    console.error(`\n${result.errorCount} error(s) found.`);
    process.exit(1);
  }
  console.log("\nOK — capability matrix is valid.");
}

// Run main only when invoked directly (not when imported by tests).
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
