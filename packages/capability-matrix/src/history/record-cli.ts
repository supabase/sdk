// Records today's state of the matrix from the aggregate output.
//
//   bun run history:record [--local] [site/compliance.json]
//
// History must never block the matrix deploy: without a configured database
// it skips, and on a database error it warns and exits 0.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadAreas } from "../load.js";
import type { ComplianceFile } from "../types.js";
import { historyDb, resolveConnection } from "./db.js";
import { buildDayState } from "./record.js";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { local: { type: "boolean", default: false } },
  });
  const connection = resolveConnection(process.env, values.local);
  if (!connection) {
    console.log(
      "No history database configured (pass --local, or set SDK_MATRIX_SUPABASE_URL and SDK_MATRIX_SECRET_KEY); skipping",
    );
    return;
  }

  const file = JSON.parse(
    readFileSync(
      resolve(positionals[0] ?? join(packageRoot, "site/compliance.json")),
      "utf8",
    ),
  ) as ComplianceFile;
  const { areas } = loadAreas(join(packageRoot, "capabilities"));
  const state = buildDayState({
    areas,
    compliance: file.compliance,
    // aggregate doesn't record the compliance commit per SDK yet.
    commits: {},
    parity: file.parity,
    registrySha: process.env.GITHUB_SHA ?? null,
    day: null,
    origin: "recorded",
  });

  try {
    const result = await historyDb(connection).recordDay(state);
    console.log(`History recorded: ${JSON.stringify(result)}`);
  } catch (e) {
    console.log(`::warning::History not recorded: ${(e as Error).message}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
