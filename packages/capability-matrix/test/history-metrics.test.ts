import { describe, it, expect } from "bun:test";
import { join } from "node:path";
import { loadAreas } from "../src/load";
import { computeParity } from "../src/report";
import { CORE_LANGUAGES, LANGUAGES, STATUSES } from "../src/types";
import type { ComplianceMap, Language, LoadedArea } from "../src/types";
import { encodeHistory } from "../src/history/encode";
import { computeSeries, ratioValue } from "../src/history/metrics";
import type { ExportRows } from "../src/history/payload";

/** The rows export_matrix_history would return for one recorded day. */
function rowsForDay(
  areas: LoadedArea[],
  compliance: Partial<Record<Language, ComplianceMap>>,
  day = "2026-11-26",
): ExportRows {
  const keys = areas.flatMap(({ area }) => area.features.map((f) => f.id));
  const languages = Object.keys(compliance) as Language[];
  return {
    languages: languages.map((l, i) => [i + 1, l]),
    features: keys.map((k, i) => [i + 1, k]),
    registry: keys.map((_, i) => [day, i + 1, true]),
    cells: languages.flatMap((l, li) =>
      keys.map((k, fi): ExportRows["cells"][number] => {
        const entry = compliance[l]?.[k];
        return [
          day,
          fi + 1,
          li + 1,
          entry?.status ?? "not_implemented",
          entry?.symbols?.length ?? 0,
        ];
      }),
    ),
    carried: [],
    backfilled_until: null,
    last_day: day,
  };
}

function encode(areas: LoadedArea[], rows: ExportRows) {
  return encodeHistory(rows, {
    areas: areas.map(({ area }) => [area.area, area.title]),
    core: CORE_LANGUAGES,
    generatedAt: "2026-11-27T00:00:00.000Z",
  });
}

/** Deterministic pseudo-random compliance for every SDK and feature. */
function randomCompliance(
  areas: LoadedArea[],
  seed: number,
): Partial<Record<Language, ComplianceMap>> {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
  const result: Partial<Record<Language, ComplianceMap>> = {};
  for (const l of LANGUAGES) {
    const map: ComplianceMap = {};
    for (const { area } of areas) {
      for (const f of area.features) {
        // Mostly implemented, like the real matrix, so pass counts are non-trivial.
        const roll = next();
        const status =
          roll < 0.75 ? "implemented" : STATUSES[1 + Math.floor(next() * 3)];
        map[f.id] = {
          status,
          ...(next() < 0.8 ? { symbols: ["S"] } : {}),
        };
      }
    }
    result[l] = map;
  }
  return result;
}

const realAreas = loadAreas(join(import.meta.dir, "../capabilities")).areas;

describe("computeSeries against computeParity", () => {
  for (const seed of [1, 2, 3]) {
    it(`matches every headline number on the real registry (seed ${seed})`, () => {
      const compliance = randomCompliance(realAreas, seed);
      const history = encode(realAreas, rowsForDay(realAreas, compliance));
      const parity = computeParity(realAreas, compliance);
      const index = (l: string) => history.languages.indexOf(l);
      const day = history.lastDay;

      const core = computeSeries(history, CORE_LANGUAGES.map(index));
      expect(ratioValue(core.combined.parity[day])).toBeCloseTo(
        parity.overall,
        12,
      );
      expect(ratioValue(core.combined.coverage[day])).toBeCloseTo(
        parity.coverageScope,
        12,
      );
      history.areas.forEach(([id], a) =>
        expect(ratioValue(core.combined.areas[a][day])).toBeCloseTo(
          parity.perArea[id],
          12,
        ),
      );
      for (const l of LANGUAGES) {
        const one = computeSeries(history, [index(l)]);
        expect(ratioValue(one.combined.parity[day])).toBeCloseTo(
          parity.perLanguage[l],
          12,
        );
      }
    });
  }
});

const tinyAreas: LoadedArea[] = [
  {
    file: "auth.yaml",
    area: {
      area: "auth",
      title: "Auth",
      description: "",
      features: [
        { id: "auth.a.one", name: "One", description: "" },
        { id: "auth.a.two", name: "Two", description: "" },
      ],
    },
  },
];

describe("computeSeries", () => {
  it("leaves out features every selected SDK marks not applicable", () => {
    const history = encode(
      tinyAreas,
      rowsForDay(tinyAreas, {
        javascript: {
          "auth.a.one": { status: "implemented" },
          "auth.a.two": { status: "not_applicable" },
        },
      }),
    );
    const s = computeSeries(history, [0]);
    expect(s.combined.parity[0]).toEqual({ num: 1, den: 1 });
  });

  it("starts the combined line when the last selected SDK first reports", () => {
    const rows = rowsForDay(tinyAreas, {
      javascript: { "auth.a.one": { status: "implemented" } },
    });
    // Flutter reports two days after JavaScript.
    rows.languages.push([2, "flutter"]);
    rows.cells.push(["2026-11-28", 1, 2, "implemented", 1]);
    rows.cells.push(["2026-11-28", 2, 2, "not_implemented", 0]);
    rows.last_day = "2026-11-28";
    const history = encode(tinyAreas, rows);

    const both = computeSeries(history, [0, 1]);
    expect(both.combinedStart).toBe(2);
    expect(both.combined.parity.slice(0, 2)).toEqual([null, null]);
    expect(both.perSdk.get(0)!.parity[0]).toEqual({ num: 1, den: 2 });
    expect(both.perSdk.get(1)!.parity[0]).toBeNull();
    expect(both.perSdk.get(1)!.parity[2]).toEqual({ num: 1, den: 2 });
  });

  it("drops removed features from the registry and the denominator", () => {
    const rows = rowsForDay(tinyAreas, {
      javascript: { "auth.a.one": { status: "implemented" } },
    });
    rows.registry.push(["2026-11-27", 2, false]);
    rows.last_day = "2026-11-27";
    const s = computeSeries(encode(tinyAreas, rows), [0]);
    expect(s.registrySize).toEqual([2, 1]);
    expect(s.registryDelta).toEqual([2, -1]);
    expect(s.combined.parity[1]).toEqual({ num: 1, den: 1 });
  });

  it("has no combined series for an empty selection", () => {
    const history = encode(
      tinyAreas,
      rowsForDay(tinyAreas, { javascript: {} }),
    );
    const s = computeSeries(history, []);
    expect(s.combinedStart).toBeNull();
    expect(s.combined.parity).toEqual([null]);
  });
});

describe("per-SDK series", () => {
  it("match selecting each SDK on its own, per service too", () => {
    const compliance = randomCompliance(realAreas, 4);
    const history = encode(realAreas, rowsForDay(realAreas, compliance));
    const all = LANGUAGES.map((l) => history.languages.indexOf(l));
    const together = computeSeries(history, all);
    for (const l of all) {
      const alone = computeSeries(history, [l]).combined;
      const own = together.perSdk.get(l)!;
      expect(own.areas).toEqual(alone.areas);
      expect(own.parity).toEqual(alone.parity);
      expect(own.coverage).toEqual(alone.coverage);
    }
  });
});
