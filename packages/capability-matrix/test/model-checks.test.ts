import { describe, expect, it } from "bun:test";
import {
  findUnmatchedDiagrams,
  findUnmatchedModels,
  judge,
  type ModelCheck,
  quintRunArgs,
} from "../src/model-checks";

const holds: ModelCheck = {
  file: "auth/session/x.qnt",
  main: "m",
  invariant: "inv",
  expect: "holds",
};
const violates: ModelCheck = { ...holds, expect: "violates" };

const OK = "[ok] No violation found (979ms).";
const VIOLATION =
  "[violation] Found an issue (198ms).\nerror: Invariant violated";
const PARSE_ERROR = "x.qnt:3:1 - error: [QNT404] Name 'foo' not found";

describe("judge", () => {
  it("accepts a passing run when the invariant must hold", () => {
    expect(judge(holds, 0, OK)).toBeNull();
  });

  it("rejects a violation when the invariant must hold", () => {
    expect(judge(holds, 1, VIOLATION)).toContain("expected the invariant");
  });

  it("accepts a violation when one is expected", () => {
    expect(judge(violates, 1, VIOLATION)).toBeNull();
  });

  it("rejects a passing run when a violation is expected", () => {
    expect(judge(violates, 0, OK)).toContain("expected a violation");
  });

  it("rejects a parse error under either expectation", () => {
    expect(judge(holds, 1, PARSE_ERROR)).not.toBeNull();
    expect(judge(violates, 1, PARSE_ERROR)).not.toBeNull();
  });
});

describe("findUnmatchedModels", () => {
  it("reports model files without a check and checks without a file", () => {
    const result = findUnmatchedModels(
      ["auth/session/x.qnt", "realtime/a/b.qnt"],
      [holds, { ...holds, file: "gone/a/b.qnt" }],
    );
    expect(result).toEqual({
      unchecked: ["realtime/a/b.qnt"],
      missing: ["gone/a/b.qnt"],
    });
  });

  it("reports nothing when files and checks match", () => {
    expect(
      findUnmatchedModels(["auth/session/x.qnt"], [holds, violates]),
    ).toEqual({ unchecked: [], missing: [] });
  });
});

describe("quintRunArgs", () => {
  it("pins the seed and the backend", () => {
    const args = quintRunArgs(holds, "/m/x.qnt");
    expect(args).toContain("--seed=0x1");
    expect(args).toContain("--backend=rust");
    expect(args.at(-1)).toBe("/m/x.qnt");
  });
});

describe("findUnmatchedDiagrams", () => {
  const diagram = {
    spec: "realtime/a/b.md",
    model: "models/realtime/a/b.qnt",
    main: "m",
  };

  it("reports a listed diagram whose block was not found", () => {
    expect(findUnmatchedDiagrams([], [diagram])).toEqual({
      unlisted: [],
      missing: [diagram],
    });
  });

  it("reports a block that is not listed", () => {
    expect(findUnmatchedDiagrams([diagram], [])).toEqual({
      unlisted: [diagram],
      missing: [],
    });
  });

  it("treats another module as another diagram", () => {
    const other = { ...diagram, main: "other" };
    expect(findUnmatchedDiagrams([other], [diagram])).toEqual({
      unlisted: [other],
      missing: [diagram],
    });
  });

  it("reports nothing when blocks and the list match", () => {
    expect(findUnmatchedDiagrams([diagram], [diagram])).toEqual({
      unlisted: [],
      missing: [],
    });
  });
});
