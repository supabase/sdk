import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { changedSpecTests } from "@supabase/capability-matrix-validator/src/spec-tests/compare";
import type {
  SpecTest as ParsedTest,
  SpecTests,
} from "@supabase/capability-matrix-validator/src/spec-tests/model";
import { parseSpecTests } from "@supabase/capability-matrix-validator/src/spec-tests/parse";
import { loadRetiredTests } from "@supabase/capability-matrix-validator/src/spec-tests/retired";
import { listSpecFiles } from "@supabase/capability-matrix-validator/src/structural";
import { SyncError } from "./errors";
import type { SpecCapability, SpecEntry, SpecTest } from "./model";
import type { ChangedSince, RetiredTest } from "./sync";

/** Where the spec files are, from the root of supabase/sdk. */
const SPECS = "packages/capability-matrix/specs";

/** The checkout of supabase/sdk the specs are read from. */
export interface SpecCheckout {
  /** Absolute path of the root of the checkout. */
  readonly root: string;
  /** The full SHA of its `HEAD`. The links in the test files name it. */
  readonly commit: string;
  /** `true` if a spec file differs from the defined commit. */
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

/** What sync and check need of the specs of a checkout. */
export interface LoadedSpecs {
  /** The capabilities whose spec has tests, in the order of their paths. */
  readonly capabilities: SpecCapability[];
  /** The retired tests, by id. */
  readonly retired: ReadonlyMap<string, RetiredTest>;
  /** What changed in a spec file since a commit of the checkout. */
  readonly changedSince: ChangedSince;
}

/** The capability id that the path of a spec file gives, or `undefined`. */
function capabilityIdOf(specPath: string): string | undefined {
  const prefix = `${SPECS}/`;
  return specPath.startsWith(prefix) && specPath.endsWith(".md")
    ? specPath.slice(prefix.length, -".md".length).split("/").join(".")
    : undefined;
}

/**
 * Reads the tests of a spec file as they were at `commit`, with git. A commit
 * that is not in the checkout, a file that was not there, or a section that
 * was invalid then all give `undefined`.
 */
function specTestsAt(
  root: string,
  commit: string,
  specPath: string,
): SpecTests | undefined {
  const id = capabilityIdOf(specPath);
  if (id === undefined || !/^[0-9a-f]{40}$/.test(commit)) {
    return undefined;
  }
  let markdown: string;
  try {
    markdown = execFileSync(
      "git",
      ["-C", root, "show", `${commit}:${specPath}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
  } catch {
    return undefined;
  }
  const result = parseSpecTests(markdown, id);
  return result.status === "valid" ? result.tests : undefined;
}

/**
 * Reads the specs of `checkout`: every spec file that has a `## Tests`
 * section, as the capabilities a generator visits, and the retired tests. An
 * invalid section or an invalid retired list stops the run: the test checker
 * of capability-matrix rejects both before they reach a release.
 */
export function loadSpecs(checkout: SpecCheckout): LoadedSpecs {
  const specsDir = join(checkout.root, SPECS);
  if (!existsSync(specsDir)) {
    throw new SyncError(
      `There are no specs at ${specsDir}. This package has to run from a checkout of supabase/sdk.`,
    );
  }
  const capabilities: SpecCapability[] = [];
  const parsed = new Map<string, SpecTests>();
  const problems: string[] = [];
  for (const { id, file } of listSpecFiles(specsDir)) {
    const specPath = relative(checkout.root, file).split(sep).join("/");
    const result = parseSpecTests(readFileSync(file, "utf8"), id);
    if (result.status === "invalid") {
      for (const { line, message } of result.problems) {
        problems.push(`${specPath}:${line}: ${message}`);
      }
    } else if (result.status === "valid") {
      parsed.set(specPath, result.tests);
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

  const retiredList = loadRetiredTests(specsDir);
  for (const finding of retiredList.findings) {
    const file = relative(checkout.root, finding.file).split(sep).join("/");
    problems.push(`${file}: ${finding.message}`);
  }
  if (problems.length > 0) {
    throw new SyncError(
      "The specs are invalid. Run `bun run validate` in packages/capability-matrix.",
      problems,
    );
  }

  const changes = new Map<string, ReadonlySet<string> | undefined>();
  const changedSince: ChangedSince = (commit, specPath) => {
    const key = `${commit}:${specPath}`;
    if (!changes.has(key)) {
      const now = parsed.get(specPath);
      const then = now && specTestsAt(checkout.root, commit, specPath);
      changes.set(
        key,
        now && then
          ? new Set([
              ...changedSpecTests(then, now),
              // A test the file did not have then cannot follow that version.
              ...now.tests
                .filter((test) => !then.tests.some((old) => old.id === test.id))
                .map((test) => test.id),
            ])
          : undefined,
      );
    }
    return changes.get(key);
  };

  return {
    capabilities,
    retired: new Map(retiredList.retired.map((test) => [test.id, test])),
    changedSince,
  };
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
