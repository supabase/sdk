// The database boundary: the only module that talks to Supabase. Results are
// parsed here into typed shapes, so nothing past this file re-checks them.
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { STATUSES } from "../types.js";
import type { Status } from "../types.js";
import type { DayState, ExportRows } from "./payload.js";

// The Supabase project (supabase/) sits at the repo root, shared by every
// package.
const repoRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

export interface Connection {
  url: string;
  key: string;
}

export interface HistoryDb {
  recordDay(state: DayState): Promise<unknown>;
  exportRows(): Promise<ExportRows>;
}

/**
 * The database to use: the local stack when `local` is set (read from
 * `supabase status` at the repo root), otherwise SDK_MATRIX_SUPABASE_URL
 * and SDK_MATRIX_SECRET_KEY. Null when neither is configured.
 */
export function resolveConnection(
  env: Record<string, string | undefined>,
  local: boolean,
): Connection | null {
  if (local) {
    const status = spawnSync("supabase", ["status", "-o", "json"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    if (status.status !== 0) {
      throw new Error(
        `supabase status failed; is the local stack running (supabase start at the repo root)?\n${status.stderr}`,
      );
    }
    const parsed = JSON.parse(status.stdout) as Record<string, string>;
    return { url: parsed.API_URL, key: parsed.SECRET_KEY };
  }
  const url = env.SDK_MATRIX_SUPABASE_URL;
  const key = env.SDK_MATRIX_SECRET_KEY;
  return url && key ? { url, key } : null;
}

export function historyDb({ url, key }: Connection): HistoryDb {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async recordDay(state) {
      const { data, error } = await client.rpc("record_matrix_day", {
        state,
      });
      if (error)
        throw new Error(
          `record_matrix_day(${state.day ?? "today"}): ${error.message}`,
        );
      return data;
    },
    async exportRows() {
      const { data, error } = await client.rpc("export_matrix_history");
      if (error) throw new Error(`export_matrix_history: ${error.message}`);
      return parseExportRows(data);
    },
  };
}

export function parseExportRows(data: unknown): ExportRows {
  const json = data as Record<string, unknown>;
  const list = (name: string): unknown[][] => {
    const value = json?.[name] ?? [];
    if (!Array.isArray(value) || !value.every(Array.isArray)) {
      throw new Error(`export_matrix_history: "${name}" is not a list of rows`);
    }
    return value as unknown[][];
  };
  const day = (value: unknown): string => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error(`export_matrix_history: bad date ${String(value)}`);
    }
    return value;
  };
  const status = (value: unknown): Status => {
    if (!STATUSES.includes(value as Status)) {
      throw new Error(`export_matrix_history: bad status ${String(value)}`);
    }
    return value as Status;
  };
  const optionalDay = (value: unknown) => (value == null ? null : day(value));
  return {
    languages: list("languages").map(([id, slug]) => [
      Number(id),
      String(slug),
    ]),
    features: list("features").map(([id, key]) => [Number(id), String(key)]),
    registry: list("registry").map(([d, feature, added]) => [
      day(d),
      Number(feature),
      added === true,
    ]),
    cells: list("cells").map(([d, feature, language, s, symbols]) => [
      day(d),
      Number(feature),
      Number(language),
      status(s),
      Number(symbols),
    ]),
    carried: list("carried").map(([d, language]) => [day(d), Number(language)]),
    backfilled_until: optionalDay(json.backfilled_until),
    last_day: optionalDay(json.last_day),
  };
}
