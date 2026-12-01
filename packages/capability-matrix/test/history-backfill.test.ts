import { describe, it, expect } from "bun:test";
import { lenientCompliance, planBackfill } from "../src/history/backfill";
import type { RegistryVersion } from "../src/history/backfill";
import { buildDayState } from "../src/history/record";
import type { LoadedArea } from "../src/types";

function registry(date: string, sha: string, ids: string[]): RegistryVersion {
  const areas: LoadedArea[] = [
    {
      file: "auth.yaml",
      area: {
        area: "auth",
        title: "Auth",
        description: "",
        features: ids.map((id) => ({ id, name: id, description: "" })),
      },
    },
  ];
  return { date, sha, areas };
}

const yaml = (features: Record<string, string>) =>
  `sdk: javascript\nfeatures:\n${Object.entries(features)
    .map(([id, status]) => `  ${id}: ${status}`)
    .join("\n")}\n`;

describe("planBackfill", () => {
  const reg = [
    registry("2026-06-05T10:00:00+02:00", "r1", ["auth.a.one", "auth.a.two"]),
  ];

  it("plans one day per UTC date from the first report through the end date", () => {
    const { states } = planBackfill(
      reg,
      {
        javascript: [
          {
            date: "2026-06-17T23:30:00Z",
            sha: "a",
            content: yaml({ "auth.a.one": "implemented" }),
          },
        ],
      },
      "2026-06-19",
    );
    expect(states.map((s) => s.day)).toEqual([
      "2026-06-17",
      "2026-06-18",
      "2026-06-19",
    ]);
    expect(states.every((s) => s.origin === "backfilled")).toBe(true);
    expect(states[0].registry_sha).toBe("r1");
  });

  it("uses the last commit by the end of each UTC day", () => {
    const { states } = planBackfill(
      reg,
      {
        javascript: [
          {
            date: "2026-06-18T09:00:00Z",
            sha: "b",
            content: yaml({ "auth.a.one": "implemented" }),
          },
          {
            date: "2026-06-17T08:00:00Z",
            sha: "a",
            content: yaml({ "auth.a.one": "not_implemented" }),
          },
          // 00:30 in UTC+2 is still the 17th in UTC.
          {
            date: "2026-06-18T00:30:00+02:00",
            sha: "a2",
            content: yaml({ "auth.a.one": "partially_implemented" }),
          },
        ],
      },
      "2026-06-18",
    );
    expect(states[0].sdks.javascript?.commit).toBe("a2");
    expect(states[1].sdks.javascript?.commit).toBe("b");
    expect(states[1].sdks.javascript?.cells["auth.a.one"][0]).toBe(
      "implemented",
    );
  });

  it("leaves out an SDK before its first report, or when its file is gone or unreadable", () => {
    const { states, problems } = planBackfill(
      reg,
      {
        javascript: [
          { date: "2026-06-17T08:00:00Z", sha: "a", content: yaml({}) },
        ],
        flutter: [
          {
            date: "2026-06-18T08:00:00Z",
            sha: "f1",
            content: "features: [unclosed",
          },
          { date: "2026-06-19T08:00:00Z", sha: "f2", content: null },
        ],
      },
      "2026-06-19",
    );
    expect(states.map((s) => Object.keys(s.sdks))).toEqual([
      ["javascript"],
      ["javascript"],
      ["javascript"],
    ]);
    expect(problems).toEqual([
      expect.stringMatching(/^flutter f1: YAML parse error/),
      "flutter f2: file deleted, previous day carried forward",
    ]);
  });

  it("plans nothing when no SDK has reported", () => {
    expect(planBackfill(reg, {}, "2026-06-19")).toEqual({
      states: [],
      problems: [],
    });
  });
});

describe("lenientCompliance", () => {
  it("drops unknown feature IDs and statuses instead of rejecting the file", () => {
    const { map, dropped } = lenientCompliance(
      {
        sdk: "kotlin",
        features: {
          "auth.a.one": { status: "implemented", symbols: ["Auth.one"] },
          "auth.a.two": "not-implemented",
          Auth: "implemented",
        },
      },
      new Set(["auth.a.one", "auth.a.two"]),
    );
    expect(map).toEqual({
      "auth.a.one": { status: "implemented", symbols: ["Auth.one"] },
    });
    expect(dropped).toEqual([
      '"auth.a.two" with unknown status "not-implemented"',
      'unknown feature id "Auth"',
    ]);
  });
});

describe("buildDayState", () => {
  it("sends status, symbol count and note for listed features only", () => {
    const state = buildDayState({
      areas: reg(),
      compliance: {
        swift: {
          "auth.a.one": {
            status: "partially_implemented",
            note: "TOTP only",
            symbols: ["A", "B"],
          },
          "auth.a.two": { status: "implemented" },
        },
      },
      commits: { swift: "abc" },
      parity: {
        overall: 0,
        perArea: {},
        perLanguage: {} as never,
        coverageScope: 0,
      },
      registrySha: null,
      day: null,
      origin: "recorded",
    });
    expect(state.features).toEqual(["auth.a.one", "auth.a.two"]);
    expect(state.sdks).toEqual({
      swift: {
        commit: "abc",
        cells: {
          "auth.a.one": ["partially_implemented", 2, "TOTP only"],
          "auth.a.two": ["implemented", 0, null],
        },
      },
    });
  });

  function reg(): LoadedArea[] {
    return registry("2026-06-05T00:00:00Z", "r", ["auth.a.one", "auth.a.two"])
      .areas;
  }
});
