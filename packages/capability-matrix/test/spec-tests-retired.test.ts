import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  checkRetiredTests,
  loadRetiredTests,
  RETIRED_TESTS_FILE,
} from "../src/spec-tests/retired";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

/** A specs directory whose retired list has the given text. */
function specsWith(yaml?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "retired-tests-"));
  folders.push(dir);
  if (yaml !== undefined) writeFileSync(join(dir, RETIRED_TESTS_FILE), yaml);
  return dir;
}

const messagesOf = (yaml: string): string[] =>
  loadRetiredTests(specsWith(yaml)).findings.map((f) => f.message);

describe("loadRetiredTests", () => {
  it("has no retired test when the file is missing or its list is empty", () => {
    expect(loadRetiredTests(specsWith())).toEqual({
      retired: [],
      findings: [],
    });
    expect(loadRetiredTests(specsWith("retired: []\n"))).toEqual({
      retired: [],
      findings: [],
    });
  });

  it("reads the id, the day and the replacement of each entry", () => {
    const yaml = [
      "retired:",
      "  - id: auth.session.sign_out.default_scope_is_sent",
      "    date: 2026-12-08",
      "    replaced_by: auth.session.sign_out.default_scope_is_global",
      "  - id: auth.session.sign_out.local_404",
      '    date: "2027-01-15"',
      "",
    ].join("\n");
    expect(loadRetiredTests(specsWith(yaml))).toEqual({
      retired: [
        {
          id: "auth.session.sign_out.default_scope_is_sent",
          date: "2026-12-08",
          replacedBy: "auth.session.sign_out.default_scope_is_global",
        },
        { id: "auth.session.sign_out.local_404", date: "2027-01-15" },
      ],
      findings: [],
    });
  });

  it("names the file in a finding", () => {
    const dir = specsWith("retired: {}\n");
    expect(loadRetiredTests(dir).findings).toEqual([
      {
        level: "error",
        file: join(dir, RETIRED_TESTS_FILE),
        message: 'the file must hold one key, "retired", with a list',
      },
    ]);
  });

  it("rejects a file that is not YAML", () => {
    expect(messagesOf("retired: [\n")[0]).toStartWith("YAML parse error: ");
  });

  it("lists every problem of an entry, and leaves the entry out", () => {
    const yaml = [
      "retired:",
      "  - id: sign_out.local_404",
      "    date: 8 December",
      "    replaced_by: local_500",
      "    reason: wrong answer",
      "  - local_500",
      "  - id: auth.session.sign_out.local_404",
      "    date: 2026-02-30",
      "",
    ].join("\n");
    const { retired, findings } = loadRetiredTests(specsWith(yaml));
    expect(retired).toEqual([]);
    expect(findings.map((f) => f.message)).toEqual([
      'retired[0] has the unknown key "reason"',
      "retired[0].id must be a qualified test id, <area>.<group>.<method>.<slug>",
      "retired[0].date must be a day, as YYYY-MM-DD",
      "retired[0].replaced_by must be a qualified test id",
      'retired[1] must be a map with "id" and "date"',
      "retired[2].date must be a day, as YYYY-MM-DD",
    ]);
  });

  it("rejects an id that is listed twice, or that replaces itself", () => {
    const entry =
      "  - id: auth.session.sign_out.local_404\n    date: 2026-12-08\n";
    expect(messagesOf(`retired:\n${entry}${entry}`)).toEqual([
      'retired[1].id "auth.session.sign_out.local_404" is listed twice',
    ]);
    expect(
      messagesOf(
        `retired:\n${entry}    replaced_by: auth.session.sign_out.local_404\n`,
      ),
    ).toEqual(["retired[0].replaced_by names the retired id itself"]);
  });
});

describe("checkRetiredTests", () => {
  const live = [
    { id: "auth.session.sign_out.local_500", file: "sign_out.md", line: 30 },
  ];

  it("passes a retired id that no spec uses, replaced by a test that exists", () => {
    expect(
      checkRetiredTests(
        [
          {
            id: "auth.session.sign_out.local_404",
            date: "2026-12-08",
            replacedBy: "auth.session.sign_out.local_500",
          },
        ],
        live,
        "retired-tests.yaml",
      ),
    ).toEqual([]);
  });

  it("fails a spec that uses a retired id, on the line of the test", () => {
    expect(
      checkRetiredTests(
        [{ id: "auth.session.sign_out.local_500", date: "2026-12-08" }],
        live,
        "retired-tests.yaml",
      ),
    ).toEqual([
      {
        level: "error",
        file: "sign_out.md",
        line: 30,
        message:
          'test id "auth.session.sign_out.local_500" is retired (retired-tests.yaml). A retired id is never used again: give the test a new id',
      },
    ]);
  });

  it("accepts a replacement that is retired itself, and rejects one that never existed", () => {
    const first = {
      id: "auth.session.sign_out.a",
      date: "2026-12-08",
      replacedBy: "auth.session.sign_out.b",
    };
    const second = { id: "auth.session.sign_out.b", date: "2027-01-15" };
    expect(
      checkRetiredTests([first, second], [], "retired-tests.yaml"),
    ).toEqual([]);
    expect(checkRetiredTests([first], [], "retired-tests.yaml")).toEqual([
      {
        level: "error",
        file: "retired-tests.yaml",
        message:
          '"auth.session.sign_out.a" is replaced by "auth.session.sign_out.b", which no spec has and which is not retired either',
      },
    ]);
  });
});
