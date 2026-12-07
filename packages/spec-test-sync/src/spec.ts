import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { SpecTest as ParsedTest } from "@supabase/capability-matrix-validator/src/spec-tests/model";
import { parseSpecTests } from "@supabase/capability-matrix-validator/src/spec-tests/parse";
import { listSpecFiles } from "@supabase/capability-matrix-validator/src/structural";
import { SyncError } from "./errors";
import type { SpecCapability, SpecEntry, SpecTest } from "./model";

/** Where the spec files are, from the root of supabase/sdk. */
const SPECS = "packages/capability-matrix/specs";

/** The checkout of supabase/sdk the specs are read from. */
export interface SpecCheckout {
  /** Absolute path of the root of the checkout. */
  readonly root: string;
  /** The full SHA of its `HEAD`. The links in the test files name it. */
  readonly commit: string;
  /**
   * Whether a spec file differs from that commit. The links then name a
   * commit whose lines the tests were not read from.
   */
  readonly dirty: boolean;
}

/** A permalink to a line of a spec file, in the Markdown source. */
export function specLink(
  commit: string,
  specPath: string,
  line: number,
): string {
  // GitHub needs `?plain=1` for a line anchor in a Markdown file.
  return `https://github.com/supabase/sdk/blob/${commit}/${specPath}?plain=1#L${line}`;
}

/**
 * The entries of a spec: its scenarios and scenario templates, in order. The
 * parser hands back one test per scenario and per row; rows that name the
 * same template line are one scenario template again.
 */
function toEntries(
  tests: readonly ParsedTest[],
  link: (line: number) => string,
): SpecEntry[] {
  const entries: SpecEntry[] = [];
  let template: { line: number; examples: SpecTest[] } | undefined;
  for (const parsed of tests) {
    const test: SpecTest = {
      id: parsed.id,
      slug: parsed.slug,
      link: link(parsed.line),
      backend: parsed.backend,
    };
    if (parsed.templateLine === undefined) {
      template = undefined;
      entries.push({ kind: "scenario", test });
      continue;
    }
    if (template?.line !== parsed.templateLine) {
      template = { line: parsed.templateLine, examples: [] };
      entries.push({ kind: "template", examples: template.examples });
    }
    template.examples.push(test);
  }
  return entries;
}

/**
 * Reads every spec file of `checkout` that has a `## Tests` section, as the
 * capabilities a generator visits. An invalid section stops the run: the test
 * checker of capability-matrix rejects it before it reaches a release.
 */
export function loadCapabilities(checkout: SpecCheckout): SpecCapability[] {
  const specsDir = join(checkout.root, SPECS);
  if (!existsSync(specsDir)) {
    throw new SyncError(
      `There are no specs at ${specsDir}. This package has to run from a checkout of supabase/sdk.`,
    );
  }
  const capabilities: SpecCapability[] = [];
  const problems: string[] = [];
  for (const { id, file } of listSpecFiles(specsDir)) {
    const specPath = relative(checkout.root, file).split(sep).join("/");
    const result = parseSpecTests(readFileSync(file, "utf8"), id);
    if (result.status === "invalid") {
      for (const { line, message } of result.problems) {
        problems.push(`${specPath}:${line}: ${message}`);
      }
    } else if (result.status === "valid") {
      const [area = "", group = "", ...method] = id.split(".");
      capabilities.push({
        id,
        area,
        group,
        method: method.join("."),
        entries: toEntries(result.tests.tests, (line) =>
          specLink(checkout.commit, specPath, line),
        ),
      });
    }
  }
  if (problems.length > 0) {
    throw new SyncError(
      "The specs have invalid tests. Run `bun run validate` in packages/capability-matrix.",
      problems,
    );
  }
  return capabilities;
}

/** Reads the commit and the state of the checkout at `root` with git. */
export function readCheckout(root: string): SpecCheckout {
  const git = (...args: string[]): string =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    return {
      root,
      commit: git("rev-parse", "HEAD"),
      dirty: git("status", "--porcelain", "--", SPECS) !== "",
    };
  } catch {
    throw new SyncError(
      `Cannot read the commit of ${root}. This package has to run from a git checkout of supabase/sdk.`,
    );
  }
}
