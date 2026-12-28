import { parse } from "yaml";
import { LANGUAGES, STATUSES } from "./types.js";
import type { ComplianceMap, Language, LoadedArea, Status } from "./types.js";

export interface ComplianceFinding {
  level: "error";
  message: string;
}

type RawValue =
  | string
  | {
      status?: string;
      note?: string;
      symbols?: string[];
      supporting_symbols?: string[];
      no_public_symbols?: boolean;
    };

export interface RawCompliance {
  sdk: string;
  api_coverage?: ApiCoverageMode;
  features: Record<string, RawValue>;
  supporting_symbols?: string[];
}

const API_COVERAGE_MODES = ["additions", "full"] as const;
export type ApiCoverageMode = (typeof API_COVERAGE_MODES)[number];

export function getApiCoverageMode(raw: RawCompliance): ApiCoverageMode {
  const mode: unknown = raw.api_coverage ?? "additions";
  if (!API_COVERAGE_MODES.includes(mode as ApiCoverageMode)) {
    throw new Error(`unknown api_coverage "${String(mode)}"`);
  }
  return mode as ApiCoverageMode;
}

// Pseudo feature ID reported for symbols registered in the top-level
// supporting_symbols list, which belong to no single capability.
export const TOP_LEVEL_SUPPORTING = "supporting_symbols";

function checkSymbolList(
  value: unknown,
  label: string,
  context: string,
  findings: ComplianceFinding[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.some((s) => typeof s !== "string")) {
    findings.push({
      level: "error",
      message: `${context}: ${label} must be an array of strings`,
    });
  }
}

function checkNoPublicSymbols(
  id: string,
  value: Exclude<RawValue, string>,
  findings: ComplianceFinding[],
): void {
  const flag: unknown = value.no_public_symbols;
  if (flag === undefined) return;
  if (typeof flag !== "boolean") {
    findings.push({
      level: "error",
      message: `"${id}": no_public_symbols must be a boolean`,
    });
    return;
  }
  if (!flag) return;
  if (!value.note) {
    findings.push({
      level: "error",
      message: `"${id}": no_public_symbols requires a note explaining how the capability is exposed`,
    });
  }
  if (Array.isArray(value.symbols) && value.symbols.length > 0) {
    findings.push({
      level: "error",
      message: `"${id}": no_public_symbols cannot be combined with symbols`,
    });
  }
}

function validateEntry(
  id: string,
  value: RawValue,
  knownIds: Set<string>,
): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];
  if (!knownIds.has(id)) {
    findings.push({ level: "error", message: `unknown feature id "${id}"` });
    return findings;
  }

  let status: string;
  let note: string | undefined;

  if (typeof value === "string") {
    status = value;
  } else if (typeof value === "object" && value !== null) {
    status = value.status ?? "";
    note = value.note;
  } else {
    findings.push({
      level: "error",
      message: `"${id}": invalid entry — must be a status string or {status, note} object`,
    });
    return findings;
  }

  if (!STATUSES.includes(status as Status)) {
    findings.push({
      level: "error",
      message: `"${id}": unknown status "${status}"`,
    });
  }

  if (status === "partially_implemented" && !note) {
    findings.push({
      level: "error",
      message: `"${id}": partially_implemented requires a note`,
    });
  }

  if (typeof value === "object" && value !== null) {
    checkNoPublicSymbols(id, value, findings);
    checkSymbolList(value.symbols, "symbols", `"${id}"`, findings);
    checkSymbolList(
      value.supporting_symbols,
      "supporting_symbols",
      `"${id}"`,
      findings,
    );
  }
  return findings;
}

export function validateCompliance(
  raw: RawCompliance,
  knownIds: Set<string>,
): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];

  if (!LANGUAGES.includes(raw.sdk as Language)) {
    findings.push({ level: "error", message: `unknown sdk "${raw.sdk}"` });
  }

  if (
    raw.api_coverage !== undefined &&
    !API_COVERAGE_MODES.includes(raw.api_coverage as ApiCoverageMode)
  ) {
    findings.push({
      level: "error",
      message: `unknown api_coverage "${raw.api_coverage}"`,
    });
  }

  checkSymbolList(
    raw.supporting_symbols,
    "supporting_symbols",
    "top level",
    findings,
  );

  for (const [id, value] of Object.entries(raw.features ?? {})) {
    findings.push(...validateEntry(id, value, knownIds));
  }

  return findings;
}

export function normalizeCompliance(raw: RawCompliance): ComplianceMap {
  const map: ComplianceMap = {};
  for (const [id, value] of Object.entries(raw.features ?? {})) {
    if (typeof value === "string") {
      map[id] = { status: value as Status };
    } else {
      map[id] = {
        status: (value.status ?? "not_implemented") as Status,
        ...(value.note !== undefined ? { note: value.note } : {}),
        ...(value.symbols !== undefined ? { symbols: value.symbols } : {}),
        ...(value.supporting_symbols !== undefined
          ? { supporting_symbols: value.supporting_symbols }
          : {}),
      };
    }
  }
  return map;
}

/**
 * Normalizes a compliance file, dropping the entries a strict validation
 * would reject the whole file for.
 */
export function lenientCompliance(
  raw: RawCompliance,
  knownIds: Set<string>,
): { map: ComplianceMap; dropped: string[] } {
  const features: RawCompliance["features"] = {};
  const dropped: string[] = [];
  for (const [id, value] of Object.entries(raw.features ?? {})) {
    const findings = validateEntry(id, value, knownIds);
    if (findings.length > 0) dropped.push(...findings.map((f) => f.message));
    else features[id] = value;
  }
  return { map: normalizeCompliance({ ...raw, features }), dropped };
}

/** Parses a compliance file, or returns why it cannot be read at all. */
export function parseCompliance(content: string): RawCompliance | string {
  let doc: unknown;
  try {
    doc = parse(content);
  } catch (e) {
    return `YAML parse error: ${(e as Error).message.split("\n")[0]}`;
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    return "not a YAML mapping";
  }
  // An empty `features:` parses as null; validateCompliance reads it as {}.
  const features = (doc as RawCompliance).features ?? {};
  if (typeof features !== "object" || Array.isArray(features)) {
    return "features is not a map";
  }
  return { ...(doc as RawCompliance), features };
}

export function collectFeatureIds(areas: LoadedArea[]): Set<string> {
  const ids = new Set<string>();
  for (const { area } of areas) {
    for (const f of area.features ?? []) {
      if (f.id) ids.add(f.id);
    }
  }
  return ids;
}

export function findMissingFeatureIds(
  raw: RawCompliance,
  knownIds: Set<string>,
): string[] {
  const declared = new Set(Object.keys(raw.features ?? {}));
  return [...knownIds].filter((id) => !declared.has(id)).sort();
}

export function findUnknownFeatureIds(
  raw: RawCompliance,
  knownIds: Set<string>,
): string[] {
  return Object.keys(raw.features ?? {})
    .filter((id) => !knownIds.has(id))
    .sort();
}

// Returns a map from SDK symbol name → capability matrix feature ID, covering
// every symbol the compliance file accounts for: entry points (`symbols`) and
// the supporting public API around them (`supporting_symbols`, per feature or
// top level). Used by the new-symbol check, which only asks whether a symbol is
// accounted for at all. Entry points are indexed last so that a symbol listed
// both ways is attributed to the capability it implements rather than to the
// supporting bucket.
export function buildSymbolIndex(raw: RawCompliance): Map<string, string> {
  const index = new Map<string, string>();

  for (const sym of raw.supporting_symbols ?? []) {
    if (typeof sym === "string") index.set(sym, TOP_LEVEL_SUPPORTING);
  }

  const entries = Object.entries(raw.features ?? {}).filter(
    (entry): entry is [string, Exclude<RawValue, string>] =>
      typeof entry[1] === "object" && entry[1] !== null,
  );

  for (const [featureId, value] of entries) {
    if (!Array.isArray(value.supporting_symbols)) continue;
    for (const sym of value.supporting_symbols) {
      if (typeof sym === "string") index.set(sym, featureId);
    }
  }

  for (const [featureId, value] of entries) {
    if (!Array.isArray(value.symbols)) continue;
    for (const sym of value.symbols) {
      if (typeof sym === "string") index.set(sym, featureId);
    }
  }

  return index;
}
