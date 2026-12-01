import { collectFeatureIds } from "../compliance.js";
import type {
  ComplianceMap,
  Language,
  LoadedArea,
  ParityReport,
} from "../types.js";
import type { CellState, DayState, SdkDay } from "./payload.js";

export interface DayInput {
  areas: LoadedArea[];
  /** Only the SDKs whose compliance file loaded. */
  compliance: Partial<Record<Language, ComplianceMap>>;
  commits: Partial<Record<Language, string>>;
  parity: ParityReport;
  registrySha: string | null;
  day: string | null;
  origin: DayState["origin"];
}

/** Builds the record_matrix_day argument for one day's state of the matrix. */
export function buildDayState(input: DayInput): DayState {
  const sdks: Partial<Record<Language, SdkDay>> = {};
  for (const [language, map] of Object.entries(input.compliance) as [
    Language,
    ComplianceMap,
  ][]) {
    const cells: Record<string, CellState> = {};
    for (const [id, entry] of Object.entries(map)) {
      // A non-empty symbols list is what computeParity counts for coverage.
      cells[id] = [
        entry.status,
        entry.symbols?.length ?? 0,
        entry.note ?? null,
      ];
    }
    sdks[language] = { commit: input.commits[language] ?? null, cells };
  }
  return {
    day: input.day,
    origin: input.origin,
    registry_sha: input.registrySha,
    features: [...collectFeatureIds(input.areas)],
    sdks,
    parity: input.parity,
  };
}
