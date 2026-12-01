// Shapes that cross a boundary: the record_matrix_day argument, the
// export_matrix_history result, and history.json. Imported by the CLIs and by
// the browser bundle, so nothing here may touch Node or the DOM.
import { STATUSES } from "../types.js";
import type { Language, ParityReport, Status } from "../types.js";

/** One cell as record_matrix_day takes it: status, symbol count, note. */
export type CellState = [
  status: Status,
  symbolCount: number,
  note: string | null,
];

export interface SdkDay {
  /** Last commit of the SDK's sdk-compliance.yaml, when known. */
  commit: string | null;
  /** Listed features only; the database stores the rest as not_implemented. */
  cells: Record<string, CellState>;
}

/** The argument of the record_matrix_day database function. */
export interface DayState {
  /** UTC date. Null lets the database use its own date. */
  day: string | null;
  origin: "recorded" | "backfilled";
  registry_sha: string | null;
  features: string[];
  /** Only the SDKs whose compliance file loaded. */
  sdks: Partial<Record<Language, SdkDay>>;
  parity: ParityReport;
}

/** What export_matrix_history returns, after parsing. Dates are UTC days. */
export interface ExportRows {
  languages: [id: number, slug: string][];
  features: [id: number, key: string][];
  registry: [day: string, featureId: number, added: boolean][];
  cells: [
    day: string,
    featureId: number,
    languageId: number,
    status: Status,
    symbolCount: number,
  ][];
  carried: [day: string, languageId: number][];
  backfilled_until: string | null;
  last_day: string | null;
}

/** The file the History page loads. */
export interface HistoryFile {
  version: 1;
  /** ISO timestamp of the export. */
  generatedAt: string;
  /** UTC date of day 0. */
  epoch: string;
  /** The last day with data. */
  lastDay: number;
  /** Index i is bit i in the browser's masks. */
  languages: string[];
  core: string[];
  /** Matrix page order. */
  areas: [id: string, title: string][];
  features: [key: string, area: number][];
  /** Per language: the first day with data, -1 if none. */
  firstReported: number[];
  /** The last day reconstructed from git, if any. */
  backfilledUntil: number | null;
  // Flat integer streams sorted by day. The day is a delta from the previous
  // entry, so most are 0.
  /** dayDelta, feature, 1 = added | 0 = removed */
  registry: number[];
  /** dayDelta, feature, language, code (see packCell) */
  cells: number[];
  /** dayDelta, language: that SDK's state was copied from the day before. */
  carried: number[];
}

/** Packs a cell into 0–7: status index × 2, plus 1 if symbols are registered. */
export function packCell(status: Status, hasSymbols: boolean): number {
  return STATUSES.indexOf(status) * 2 + (hasSymbols ? 1 : 0);
}

export function unpackCell(code: number): {
  status: Status;
  hasSymbols: boolean;
} {
  return { status: STATUSES[code >> 1], hasSymbols: (code & 1) === 1 };
}

const DAY_MS = 86_400_000;

/** Days from `epoch` to `date`, both "YYYY-MM-DD" in UTC. */
export function dayNumber(date: string, epoch: string): number {
  return Math.round((Date.parse(date) - Date.parse(epoch)) / DAY_MS);
}

/** The "YYYY-MM-DD" UTC date `day` days after `epoch`. */
export function dayDate(day: number, epoch: string): string {
  return new Date(Date.parse(epoch) + day * DAY_MS).toISOString().slice(0, 10);
}
