import { LANGUAGES } from "../types.js";
import { dayNumber, packCell } from "./payload.js";
import type { ExportRows, HistoryFile } from "./payload.js";

export interface EncodeOptions {
  /** [id, title] in matrix page order. */
  areas: [string, string][];
  core: readonly string[];
  generatedAt: string;
}

/** Turns export_matrix_history rows into the compact file the page loads. */
export function encodeHistory(
  rows: ExportRows,
  options: EncodeOptions,
): HistoryFile {
  const known = LANGUAGES as readonly string[];
  const order = (slug: string) =>
    known.includes(slug) ? known.indexOf(slug) : known.length;
  const languages = [...rows.languages].sort(
    (a, b) => order(a[1]) - order(b[1]) || a[0] - b[0],
  );
  const languageIndex = new Map(languages.map(([id], i) => [id, i]));

  const areas = [...options.areas];
  const areaIndex = new Map(areas.map(([id], i) => [id, i]));
  const features = [...rows.features].sort((a, b) => a[0] - b[0]);
  const featureIndex = new Map(features.map(([id], i) => [id, i]));
  const encodedFeatures = features.map(([, key]): [string, number] => {
    const area = key.split(".")[0];
    if (!areaIndex.has(area)) {
      // An area that has since left the registry keeps its id as title.
      areaIndex.set(area, areas.length);
      areas.push([area, area]);
    }
    return [key, areaIndex.get(area)!];
  });

  const days = [
    ...rows.registry.map(([d]) => d),
    ...rows.cells.map(([d]) => d),
    ...rows.carried.map(([d]) => d),
  ].sort();
  const epoch = days[0] ?? options.generatedAt.slice(0, 10);
  const day = (date: string) => dayNumber(date, epoch);

  const firstReported = languages.map(() => -1);
  for (const [d, , languageId] of rows.cells) {
    const i = languageIndex.get(languageId)!;
    const n = day(d);
    if (firstReported[i] === -1 || n < firstReported[i]) firstReported[i] = n;
  }

  // Keep a cell row only when what the charts see changes: the status or
  // whether any symbol is registered. Note and count changes are dropped.
  const cellRows = [...rows.cells].sort(
    (a, b) => a[1] - b[1] || a[2] - b[2] || a[0].localeCompare(b[0]),
  );
  const lastCode = new Map<string, number>();
  const cells: number[][] = [];
  for (const [d, featureId, languageId, status, symbolCount] of cellRows) {
    const key = `${featureId}:${languageId}`;
    const code = packCell(status, symbolCount > 0);
    if (lastCode.get(key) === code) continue;
    lastCode.set(key, code);
    cells.push([
      day(d),
      featureIndex.get(featureId)!,
      languageIndex.get(languageId)!,
      code,
    ]);
  }

  return {
    version: 1,
    generatedAt: options.generatedAt,
    epoch,
    lastDay: rows.last_day ? day(rows.last_day) : 0,
    languages: languages.map(([, slug]) => slug),
    core: [...options.core],
    areas,
    features: encodedFeatures,
    firstReported,
    backfilledUntil: rows.backfilled_until ? day(rows.backfilled_until) : null,
    registry: deltaEncode(
      rows.registry.map(([d, featureId, added]) => [
        day(d),
        featureIndex.get(featureId)!,
        added ? 1 : 0,
      ]),
    ),
    cells: deltaEncode(cells),
    carried: deltaEncode(
      rows.carried.map(([d, languageId]) => [
        day(d),
        languageIndex.get(languageId)!,
      ]),
    ),
  };
}

/** Sorts entries by their first field (the day), delta-encodes it, flattens. */
function deltaEncode(entries: number[][]): number[] {
  const sorted = [...entries].sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  let previous = 0;
  for (const [d, ...rest] of sorted) {
    out.push(d - previous, ...rest);
    previous = d;
  }
  return out;
}

/** Reverses deltaEncode: yields each entry with its absolute day first. */
export function* decodeStream(
  stream: readonly number[],
  width: number,
): Generator<number[]> {
  let d = 0;
  for (let i = 0; i < stream.length; i += width) {
    d += stream[i];
    yield [d, ...stream.slice(i + 1, i + width)];
  }
}
