// Writes site/history.json from the history database.
//
//   bun run history:export [--local] [site/history.json]
//   bun run history:export --from-deployed [site/history.json]
//
// History must never block the matrix deploy: when the database fails or isn't
// configured, it copies the history.json already deployed, and when that fails
// too it writes nothing and the page shows its empty state.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadAreas } from "../load.js";
import { CORE_LANGUAGES } from "../types.js";
import { historyDb, resolveConnection } from "./db.js";
import { encodeHistory } from "./encode.js";
import type { HistoryFile } from "./payload.js";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const DEPLOYED_HISTORY_URL =
  "https://supabase.github.io/sdk/history.json";

/**
 * The history to publish: from the database when `fromDb` is given and
 * succeeds, otherwise the deployed copy. Null when neither is available.
 * Failures go to `warn`; nothing here throws.
 */
export async function resolveHistory(
  fromDb: (() => Promise<HistoryFile>) | null,
  fetchImpl: (url: string) => Promise<Response>,
  warn: (message: string) => void,
): Promise<{ history: HistoryFile; source: string } | null> {
  if (fromDb) {
    try {
      return { history: await fromDb(), source: "the database" };
    } catch (e) {
      warn(`History export failed: ${(e as Error).message}`);
    }
  }
  try {
    const response = await fetchImpl(DEPLOYED_HISTORY_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = (await response.json()) as { version?: unknown };
    if (json?.version !== 1) {
      throw new Error(`unknown format version ${String(json?.version)}`);
    }
    return { history: json as HistoryFile, source: DEPLOYED_HISTORY_URL };
  } catch (e) {
    warn(
      `No history published, deployed copy unavailable: ${(e as Error).message}`,
    );
    return null;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      local: { type: "boolean", default: false },
      "from-deployed": { type: "boolean", default: false },
    },
  });
  const out = resolve(positionals[0] ?? join(packageRoot, "site/history.json"));

  const warn = (message: string) => console.log(`::warning::${message}`);
  let fromDb: (() => Promise<HistoryFile>) | null = null;
  if (!values["from-deployed"]) {
    const connection = resolveConnection(process.env, values.local);
    if (connection) {
      fromDb = async () => {
        const rows = await historyDb(connection).exportRows();
        const { areas } = loadAreas(join(packageRoot, "capabilities"));
        return encodeHistory(rows, {
          areas: areas.map(({ area }) => [area.area, area.title]),
          core: CORE_LANGUAGES,
          generatedAt: new Date().toISOString(),
        });
      };
    } else {
      // Still publish the deployed copy: the deploy replaces the whole site,
      // so writing nothing would take the published history down.
      warn(
        "No history database configured (set SDK_MATRIX_SUPABASE_URL and SDK_MATRIX_SECRET_KEY, or pass --local); using the deployed history.json",
      );
    }
  }

  const result = await resolveHistory(fromDb, fetch, warn);
  if (!result) return;

  const json = JSON.stringify(result.history);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  console.log(
    `History written from ${result.source} → ${out} (${(json.length / 1024).toFixed(1)} KB, ${result.history.cells.length / 4} cell changes)`,
  );
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
