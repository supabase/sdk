// Reconstructs the matrix history from git and records one day at a time.
//
//   bun run history:backfill --local [--through 2026-11-26] [--dry-run]
//
// Both histories are read first-parent, so a change counts from the day it
// reached the default branch, not the day it was committed on a branch merged
// later. The registry comes from this repo; each SDK's compliance file comes
// from a blobless clone of its repository, kept under .cache/sdk-repos so
// re-runs fetch only new commits.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import { REPOS } from "../repos.js";
import type { AreaFile, Language } from "../types.js";
import type { ComplianceVersion, RegistryVersion } from "./backfill.js";
import { planBackfill } from "./backfill.js";
import { historyDb, resolveConnection } from "./db.js";

// The registry moved here from the repository root on 2026-08-26.
const REGISTRY_DIRS = [
  "packages/capability-matrix/capabilities",
  "capabilities",
];

const COMPLIANCE_FILE = "sdk-compliance.yaml";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function git(args: string[], cwd: string, input?: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function registryVersions(ref: string): RegistryVersion[] {
  const repoRoot = git(["rev-parse", "--show-toplevel"], packageRoot).trim();
  const log = git(
    ["log", "--first-parent", "--format=%H %cI", ref, "--", ...REGISTRY_DIRS],
    repoRoot,
  );
  const versions: RegistryVersion[] = [];
  for (const line of log.trim().split("\n")) {
    const [sha, date] = line.split(" ");
    for (const dir of REGISTRY_DIRS) {
      let listing: string;
      try {
        listing = git(["ls-tree", "--name-only", `${sha}:${dir}`], repoRoot);
      } catch {
        continue; // not at this path in this commit
      }
      const areas = listing
        .split("\n")
        .filter((name) => name.endsWith(".yaml"))
        .sort()
        .map((name) => ({
          file: `${dir}/${name}`,
          area: parse(
            git(["show", `${sha}:${dir}/${name}`], repoRoot),
          ) as AreaFile,
        }));
      versions.push({ date, sha, areas });
      break;
    }
  }
  return versions;
}

/** A blobless clone of the SDK repository, fetched up to date. */
function sdkClone(slug: string): string {
  const dir = join(packageRoot, ".cache/sdk-repos", slug.replace("/", "__"));
  if (existsSync(dir)) {
    git(["fetch", "--quiet", "origin"], dir);
  } else {
    mkdirSync(dirname(dir), { recursive: true });
    git(
      [
        "clone",
        "--quiet",
        "--filter=blob:none",
        "--no-checkout",
        `https://github.com/${slug}.git`,
        dir,
      ],
      packageRoot,
    );
  }
  return dir;
}

/** The file's blob at `sha`, or null when that commit deleted it. */
function complianceBlob(sha: string, dir: string): string | null {
  try {
    return git(
      ["rev-parse", "--verify", "--quiet", `${sha}:${COMPLIANCE_FILE}`],
      dir,
    ).trim();
  } catch {
    return null;
  }
}

function complianceVersions(): Partial<Record<Language, ComplianceVersion[]>> {
  const result: Partial<Record<Language, ComplianceVersion[]>> = {};
  for (const { slug, language } of REPOS) {
    const dir = sdkClone(slug);
    const log = git(
      [
        "log",
        "--first-parent",
        "--format=%H %cI",
        "origin/HEAD",
        "--",
        COMPLIANCE_FILE,
      ],
      dir,
    );
    const commits = log
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, date] = line.split(" ");
        return { sha, date, blob: complianceBlob(sha, dir) };
      });
    // The clone has no file contents yet, and git would fetch each one in a
    // request of its own (minutes for a long history), so ask for all at once.
    const blobs = [...new Set(commits.flatMap((c) => c.blob ?? []))];
    if (blobs.length > 0) {
      git(
        [
          "-c",
          "fetch.negotiationAlgorithm=noop",
          "fetch",
          "--quiet",
          "--no-tags",
          "--no-write-fetch-head",
          "--recurse-submodules=no",
          "--filter=blob:none",
          "--stdin",
          "origin",
        ],
        dir,
        blobs.join("\n"),
      );
    }
    result[language] = commits.map(({ sha, date, blob }) => ({
      sha,
      date,
      content: blob === null ? null : git(["cat-file", "blob", blob], dir),
    }));
    console.log(`${language}: ${commits.length} compliance commits`);
  }
  return result;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      local: { type: "boolean", default: false },
      through: { type: "string" },
      ref: { type: "string", default: "main" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const yesterday = new Date(Date.now() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const through = values.through ?? yesterday;

  const connection = resolveConnection(process.env, values.local);
  if (!connection && !values["dry-run"]) {
    throw new Error(
      "No database: pass --local, or set SDK_MATRIX_SUPABASE_URL and SDK_MATRIX_SECRET_KEY",
    );
  }

  const registry = registryVersions(values.ref);
  console.log(`registry: ${registry.length} versions on ${values.ref}`);
  const sdks = complianceVersions();
  const { states, problems } = planBackfill(registry, sdks, through);

  for (const problem of problems) console.warn(`warning: ${problem}`);
  console.log(
    `${states.length} days, ${states[0]?.day ?? "-"} to ${states.at(-1)?.day ?? "-"}`,
  );
  if (values["dry-run"] || !connection) return;

  const db = historyDb(connection);
  for (const state of states) {
    const result = await db.recordDay(state);
    console.log(`${state.day}: ${JSON.stringify(result)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
