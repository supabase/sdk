import { parse } from "yaml";
import { collectFeatureIds, normalizeCompliance } from "../compliance.js";
import type { RawCompliance } from "../compliance.js";
import { computeParity } from "../report.js";
import { STATUSES } from "../types.js";
import type { ComplianceMap, Language, LoadedArea, Status } from "../types.js";
import { dayDate, dayNumber } from "./payload.js";
import type { DayState } from "./payload.js";
import { buildDayState } from "./record.js";

export interface RegistryVersion {
  /** Committer date, ISO 8601. */
  date: string;
  sha: string;
  areas: LoadedArea[];
}

export interface ComplianceVersion {
  /** Committer date, ISO 8601. */
  date: string;
  sha: string;
  /** Null when the commit deleted the file. */
  content: string | null;
}

export interface BackfillPlan {
  states: DayState[];
  /** One line per (SDK, commit) whose file was trimmed or skipped. */
  problems: string[];
}

function utcDay(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/**
 * Plans one record_matrix_day call per UTC day, from the day the first SDK
 * reported through `through`. Each day takes the last registry version and
 * each SDK's last compliance file committed by the end of that day.
 */
export function planBackfill(
  registry: RegistryVersion[],
  sdks: Partial<Record<Language, ComplianceVersion[]>>,
  through: string,
): BackfillPlan {
  const byDate = <T extends { date: string }>(xs: T[]) =>
    [...xs].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const registryVersions = byDate(registry);
  const sdkVersions = Object.entries(sdks).map(
    ([language, versions]) => [language as Language, byDate(versions)] as const,
  );
  const allVersions = sdkVersions.flatMap(([, versions]) => versions);
  if (allVersions.length === 0) return { states: [], problems: [] };

  const first = utcDay(byDate(allVersions)[0].date);
  const problems = new Set<string>();
  const parsed = new Map<string, RawCompliance | string>();
  const states: DayState[] = [];

  for (let n = 0; n <= dayNumber(through, first); n++) {
    const day = dayDate(n, first);
    const reg = lastBy(registryVersions, day);
    if (!reg) continue;
    const knownIds = collectFeatureIds(reg.areas);
    const compliance: Partial<Record<Language, ComplianceMap>> = {};
    const commits: Partial<Record<Language, string>> = {};

    for (const [language, versions] of sdkVersions) {
      const version = lastBy(versions, day);
      if (!version) continue; // hasn't reported yet
      const where = `${language} ${version.sha.slice(0, 7)}`;
      if (version.content === null) {
        problems.add(`${where}: file deleted, previous day carried forward`);
        continue;
      }
      if (!parsed.has(version.sha))
        parsed.set(version.sha, parseRaw(version.content));
      const raw = parsed.get(version.sha)!;
      if (typeof raw === "string") {
        problems.add(`${where}: ${raw}, previous day carried forward`);
        continue;
      }
      const { map, dropped } = lenientCompliance(raw, knownIds);
      for (const reason of dropped) problems.add(`${where}: dropped ${reason}`);
      compliance[language] = map;
      commits[language] = version.sha;
    }

    states.push(
      buildDayState({
        areas: reg.areas,
        compliance,
        commits,
        parity: computeParity(reg.areas, compliance),
        registrySha: reg.sha,
        day,
        origin: "backfilled",
      }),
    );
  }
  return { states, problems: [...problems] };
}

/** The last version committed by the end of `day`. */
function lastBy<T extends { date: string }>(
  sorted: T[],
  day: string,
): T | undefined {
  let found: T | undefined;
  for (const v of sorted) {
    if (utcDay(v.date) > day) break;
    found = v;
  }
  return found;
}

function parseRaw(content: string): RawCompliance | string {
  let doc: unknown;
  try {
    doc = parse(content);
  } catch (e) {
    return `YAML parse error: ${(e as Error).message.split("\n")[0]}`;
  }
  if (typeof doc !== "object" || doc === null) return "not a YAML mapping";
  // An empty `features:` parses as null; validateCompliance reads it as {}.
  const features = (doc as RawCompliance).features ?? {};
  if (typeof features !== "object" || Array.isArray(features)) {
    return "features is not a map";
  }
  return { ...(doc as RawCompliance), features };
}

/**
 * Normalizes a compliance file, dropping the entries a strict validation
 * would reject the whole file for: unknown feature IDs and unknown statuses.
 */
export function lenientCompliance(
  raw: RawCompliance,
  knownIds: Set<string>,
): { map: ComplianceMap; dropped: string[] } {
  const features: RawCompliance["features"] = {};
  const dropped: string[] = [];
  for (const [id, value] of Object.entries(raw.features ?? {})) {
    if (!knownIds.has(id)) {
      dropped.push(`unknown feature id "${id}"`);
      continue;
    }
    const status = typeof value === "string" ? value : value?.status;
    if (!STATUSES.includes(status as Status)) {
      dropped.push(`"${id}" with unknown status "${String(status)}"`);
      continue;
    }
    features[id] = value;
  }
  return { map: normalizeCompliance({ ...raw, features }), dropped };
}
