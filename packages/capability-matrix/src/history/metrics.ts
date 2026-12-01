// Replays history.json into chart series for a selection of SDKs. Pure and
// DOM-free: the browser bundle and bun test run the same code.
import { decodeStream } from "./encode.js";
import type { HistoryFile } from "./payload.js";

export interface Ratio {
  num: number;
  den: number;
}

interface MetricSeries {
  /** Per day; null where a selected SDK hadn't reported yet. */
  parity: (Ratio | null)[];
  coverage: (Ratio | null)[];
  /** Parity within each area: areas[area][day]. */
  areas: (Ratio | null)[][];
}

export interface HistorySeries {
  /** Day numbers from 0 to lastDay. */
  days: number[];
  combined: MetricSeries;
  /** Keyed by language index, for every selected SDK. */
  perSdk: Map<number, MetricSeries>;
  /** Features in the registry on each day, and the change from the day before. */
  registrySize: number[];
  registryDelta: number[];
  /** Language indexes whose state was carried forward, per day. */
  carried: number[][];
  /** The first day the combined series has data, or null if never. */
  combinedStart: number | null;
}

// Status indexes in STATUSES order, as packed by packCell.
const IMPLEMENTED = 0;
const NOT_APPLICABLE = 3;

export function ratioValue(r: Ratio | null): number | null {
  return r && r.den > 0 ? r.num / r.den : null;
}

function popcount(x: number): number {
  let n = 0;
  for (let v = x; v; v &= v - 1) n++;
  return n;
}

/**
 * Computes every series the page draws for the SDKs in `selected` (language
 * indexes). Parity follows computeParity, generalized to any selection: a
 * feature passes when every selected SDK that doesn't mark it not applicable
 * implements it, and features that all selected SDKs mark not applicable are
 * left out.
 */
export function computeSeries(
  history: HistoryFile,
  selected: readonly number[],
): HistorySeries {
  const featureCount = history.features.length;
  const areaCount = history.areas.length;
  const area = Int32Array.from(history.features, ([, a]) => a);
  const present = new Uint8Array(featureCount);
  // Bit l of each mask is language l.
  const impl = new Uint32Array(featureCount);
  const na = new Uint32Array(featureCount);
  const sym = new Uint32Array(featureCount);

  const byDay = <T>(stream: number[], width: number) => {
    const map = new Map<number, number[][]>();
    for (const entry of decodeStream(stream, width)) {
      const list = map.get(entry[0]) ?? [];
      list.push(entry);
      map.set(entry[0], list);
    }
    return map as Map<number, T>;
  };
  const registryEvents = byDay<number[][]>(history.registry, 3);
  const cellEvents = byDay<number[][]>(history.cells, 4);
  const carriedEvents = byDay<number[][]>(history.carried, 2);

  const selectedMask = selected.reduce((m, l) => m | (1 << l), 0);
  const empty = () => [] as (Ratio | null)[];
  const emptySeries = (): MetricSeries => ({
    parity: empty(),
    coverage: empty(),
    areas: Array.from({ length: areaCount }, empty),
  });
  const series: HistorySeries = {
    days: [],
    combined: emptySeries(),
    perSdk: new Map(selected.map((l) => [l, emptySeries()])),
    registrySize: [],
    registryDelta: [],
    carried: [],
    combinedStart: null,
  };

  let registrySize = 0;
  for (let day = 0; day <= history.lastDay; day++) {
    let delta = 0;
    for (const [, feature, added] of registryEvents.get(day) ?? []) {
      present[feature] = added;
      delta += added ? 1 : -1;
    }
    registrySize += delta;
    for (const [, feature, language, code] of cellEvents.get(day) ?? []) {
      const bit = 1 << language;
      const status = code >> 1;
      impl[feature] =
        status === IMPLEMENTED ? impl[feature] | bit : impl[feature] & ~bit;
      na[feature] =
        status === NOT_APPLICABLE ? na[feature] | bit : na[feature] & ~bit;
      sym[feature] =
        status === IMPLEMENTED && code & 1
          ? sym[feature] | bit
          : sym[feature] & ~bit;
    }

    const reported = history.firstReported.reduce(
      (m, first, l) => (first >= 0 && first <= day ? m | (1 << l) : m),
      0,
    );
    const measure = (mask: number) => {
      // Index areaCount holds the total across areas.
      const pass = new Int32Array(areaCount + 1);
      const den = new Int32Array(areaCount + 1);
      let done = 0;
      let withSymbols = 0;
      for (let f = 0; f < featureCount; f++) {
        if (!present[f]) continue;
        const applicable = mask & ~na[f];
        if (applicable !== 0) {
          const passes = (impl[f] & applicable) === applicable ? 1 : 0;
          den[areaCount]++;
          pass[areaCount] += passes;
          den[area[f]]++;
          pass[area[f]] += passes;
        }
        done += popcount(impl[f] & mask);
        withSymbols += popcount(sym[f] & mask);
      }
      return {
        parity: { num: pass[areaCount], den: den[areaCount] },
        coverage: { num: withSymbols, den: done },
        areas: Array.from(den.subarray(0, areaCount), (d, a) => ({
          num: pass[a],
          den: d,
        })),
      };
    };

    const push = (s: MetricSeries, m: ReturnType<typeof measure> | null) => {
      s.parity.push(m?.parity ?? null);
      s.coverage.push(m?.coverage ?? null);
      s.areas.forEach((list, a) => list.push(m?.areas[a] ?? null));
    };

    const combinedReady =
      selectedMask !== 0 && (selectedMask & ~reported) === 0;
    const combined = combinedReady ? measure(selectedMask) : null;
    if (combined && series.combinedStart === null) series.combinedStart = day;
    push(series.combined, combined);

    for (const [language, s] of series.perSdk) {
      push(s, reported & (1 << language) ? measure(1 << language) : null);
    }

    series.days.push(day);
    series.registrySize.push(registrySize);
    series.registryDelta.push(delta);
    series.carried.push((carriedEvents.get(day) ?? []).map(([, l]) => l));
  }
  return series;
}
