// Reconstructs the matrix history from git and records one day at a time.
//
//   bun run history:backfill --local [--through 2026-11-26] [--dry-run]
//
// The registry comes from this repo's first-parent history; each SDK's
// compliance files come from the GitHub API (GITHUB_TOKEN), cached under
// .cache/history-backfill so re-runs fetch only new commits.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import {
  fetchComplianceCommits,
  fetchComplianceFile,
} from "../fetch-compliance.js";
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

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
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

async function cachedComplianceFile(
  slug: string,
  sha: string,
  token: string,
): Promise<string | null> {
  const file = join(
    packageRoot,
    ".cache/history-backfill",
    slug.replace("/", "__"),
    `${sha}.yaml`,
  );
  if (existsSync(file)) return readFileSync(file, "utf8");
  if (existsSync(`${file}.missing`)) return null;
  const content = await fetchComplianceFile(slug, token, fetch, sha);
  mkdirSync(dirname(file), { recursive: true });
  if (content === null) writeFileSync(`${file}.missing`, "");
  else writeFileSync(file, content);
  return content;
}

async function complianceVersions(
  token: string,
): Promise<Partial<Record<Language, ComplianceVersion[]>>> {
  const result: Partial<Record<Language, ComplianceVersion[]>> = {};
  for (const { slug, language } of REPOS) {
    const commits = await fetchComplianceCommits(slug, token);
    const versions: ComplianceVersion[] = [];
    // A few requests at a time keeps well inside GitHub's secondary limits.
    for (let i = 0; i < commits.length; i += 8) {
      const batch = commits.slice(i, i + 8);
      const contents = await Promise.all(
        batch.map((c) => cachedComplianceFile(slug, c.sha, token)),
      );
      batch.forEach((c, j) =>
        versions.push({ date: c.date, sha: c.sha, content: contents[j] }),
      );
    }
    console.log(`${language}: ${versions.length} compliance commits`);
    result[language] = versions;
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
  const sdks = await complianceVersions(process.env.GITHUB_TOKEN ?? "");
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
