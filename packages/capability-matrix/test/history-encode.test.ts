import { describe, it, expect } from "bun:test";
import { decodeStream, encodeHistory } from "../src/history/encode";
import { parseExportRows } from "../src/history/db";
import {
  dayDate,
  dayNumber,
  packCell,
  unpackCell,
} from "../src/history/payload";
import type { ExportRows } from "../src/history/payload";

function rows(overrides: Partial<ExportRows> = {}): ExportRows {
  return {
    languages: [
      [7, "kotlin"],
      [1, "javascript"],
    ],
    features: [
      [10, "auth.a.one"],
      [12, "legacy.a.gone"],
    ],
    registry: [
      ["2026-06-17", 10, true],
      ["2026-06-17", 12, true],
      ["2026-06-20", 12, false],
    ],
    cells: [],
    carried: [],
    backfilled_until: "2026-06-18",
    last_day: "2026-06-20",
    ...overrides,
  };
}

const options = {
  areas: [["auth", "Auth"]] as [string, string][],
  core: ["javascript"],
  generatedAt: "2026-06-21T02:00:00.000Z",
};

describe("encodeHistory", () => {
  it("orders languages like LANGUAGES and maps database ids to indexes", () => {
    const h = encodeHistory(
      rows({ cells: [["2026-06-18", 10, 7, "implemented", 1]] }),
      options,
    );
    expect(h.languages).toEqual(["javascript", "kotlin"]);
    expect([...decodeStream(h.cells, 4)]).toEqual([
      [1, 0, 1, packCell("implemented", true)],
    ]);
    expect(h.firstReported).toEqual([-1, 1]);
  });

  it("keeps an area that left the registry, titled with its id", () => {
    const h = encodeHistory(rows(), options);
    expect(h.areas).toEqual([
      ["auth", "Auth"],
      ["legacy", "legacy"],
    ]);
    expect(h.features).toEqual([
      ["auth.a.one", 0],
      ["legacy.a.gone", 1],
    ]);
  });

  it("drops changes the charts can't see: the note or the symbol count", () => {
    const h = encodeHistory(
      rows({
        cells: [
          ["2026-06-17", 10, 1, "implemented", 1],
          ["2026-06-18", 10, 1, "implemented", 3],
          ["2026-06-19", 10, 1, "implemented", 0],
        ],
      }),
      options,
    );
    expect(
      [...decodeStream(h.cells, 4)].map(([d, , , code]) => [d, code]),
    ).toEqual([
      [0, packCell("implemented", true)],
      [2, packCell("implemented", false)],
    ]);
  });

  it("delta-encodes days so the streams decode back to absolute days", () => {
    const h = encodeHistory(rows(), options);
    expect(h.epoch).toBe("2026-06-17");
    expect(h.lastDay).toBe(3);
    expect(h.backfilledUntil).toBe(1);
    expect([...decodeStream(h.registry, 3)]).toEqual([
      [0, 0, 1],
      [0, 1, 1],
      [3, 1, 0],
    ]);
    expect(h.registry.slice(0, 3)).toEqual([0, 0, 1]);
  });

  it("handles an empty database", () => {
    const h = encodeHistory(
      {
        languages: [],
        features: [],
        registry: [],
        cells: [],
        carried: [],
        backfilled_until: null,
        last_day: null,
      },
      options,
    );
    expect(h.epoch).toBe("2026-06-21");
    expect(h.lastDay).toBe(0);
    expect(h.features).toEqual([]);
  });
});

describe("payload helpers", () => {
  it("round-trips every cell code", () => {
    for (let code = 0; code < 8; code++) {
      const { status, hasSymbols } = unpackCell(code);
      expect(packCell(status, hasSymbols)).toBe(code);
    }
  });

  it("converts between dates and day numbers across a month boundary", () => {
    expect(dayNumber("2026-07-01", "2026-06-17")).toBe(14);
    expect(dayDate(14, "2026-06-17")).toBe("2026-07-01");
  });
});

describe("parseExportRows", () => {
  it("parses the export function's JSON", () => {
    const parsed = parseExportRows({
      languages: [[1, "javascript"]],
      features: [[1, "auth.a.one"]],
      registry: [["2026-06-17", 1, true]],
      cells: [["2026-06-17", 1, 1, "implemented", 2]],
      carried: [],
      backfilled_until: null,
      last_day: "2026-06-17",
    });
    expect(parsed.cells).toEqual([["2026-06-17", 1, 1, "implemented", 2]]);
    expect(parsed.carried).toEqual([]);
  });

  it("rejects a status the database shouldn't be able to hold", () => {
    expect(() =>
      parseExportRows({ cells: [["2026-06-17", 1, 1, "done", 0]] }),
    ).toThrow(/bad status done/);
  });

  it("rejects a malformed date", () => {
    expect(() =>
      parseExportRows({ registry: [["17/06/2026", 1, true]] }),
    ).toThrow(/bad date/);
  });
});
