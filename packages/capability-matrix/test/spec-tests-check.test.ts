import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { checkSpecTests, type SpecSource } from "../src/spec-tests/check";
import { parseSpecTests } from "../src/spec-tests/parse";
import { listSpecFiles } from "../src/structural";

const specsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "specs");

function source(id: string, body: string): SpecSource {
  return { id, file: `/specs/${id.replaceAll(".", "/")}.md`, markdown: body };
}

function withTests(id: string, scenarios: string): string {
  return `# Spec\n\n## Tests\n\n\`\`\`gherkin\nFeature: ${id}\n${scenarios}\`\`\`\n`;
}

const plain = source("auth.session.get_session", "# Get Session\n\nProse.\n");
const tested = source(
  "auth.session.sign_out",
  withTests(
    "auth.session.sign_out",
    "  @id:a\n  Scenario: A\n    Given a\n  @id:b @mock\n  Scenario: B\n    Given b\n",
  ),
);
const broken = source(
  "auth.session.refresh_session",
  withTests("auth.session.refresh_session", "  Scenario: A\n    Given a\n"),
);

describe("checkSpecTests", () => {
  it("passes a spec file that has no Tests section", () => {
    const { findings, summary } = checkSpecTests([plain], {
      requireTests: false,
    });
    expect(findings).toEqual([]);
    expect(summary).toEqual({
      specFiles: 1,
      withTests: 0,
      tests: 0,
      mockTests: 0,
    });
  });

  it("counts the files with tests, the tests and the mocked ones", () => {
    const { findings, summary } = checkSpecTests([plain, tested], {
      requireTests: false,
    });
    expect(findings).toEqual([]);
    expect(summary).toEqual({
      specFiles: 2,
      withTests: 1,
      tests: 2,
      mockTests: 1,
    });
  });

  it("counts each Examples row of a scenario template as a test", () => {
    const outlined = source(
      "auth.session.sign_out",
      withTests(
        "auth.session.sign_out",
        [
          "  Scenario Template: A <answer>",
          "    Given <answer>",
          "    Examples:",
          "      | id | answer |",
          "      | a  | 204    |",
          "    @mock",
          "    Examples:",
          "      | id | answer |",
          "      | b  | 500    |",
          "      | c  | 503    |",
          "",
        ].join("\n"),
      ),
    );
    const { findings, summary } = checkSpecTests([outlined], {
      requireTests: false,
    });
    expect(findings).toEqual([]);
    expect(summary).toMatchObject({ withTests: 1, tests: 3, mockTests: 2 });
  });

  it("turns each problem into an error with its file and line", () => {
    const { findings, summary } = checkSpecTests([tested, broken], {
      requireTests: false,
    });
    expect(findings).toEqual([
      {
        level: "error",
        file: broken.file,
        line: 7,
        message: 'scenario "A" has no "@id:<slug>" tag',
      },
    ]);
    // A broken section still counts as a section, and adds no tests.
    expect(summary).toMatchObject({ withTests: 2, tests: 2 });
  });

  it("fails a spec file without a Tests section when tests are required", () => {
    const { findings } = checkSpecTests([plain, tested], {
      requireTests: true,
    });
    expect(findings).toEqual([
      {
        level: "error",
        file: plain.file,
        message: 'spec has no "## Tests" section',
      },
    ]);
  });
});

describe("the specs in this repository", () => {
  it("have no broken Tests section", () => {
    const specs = listSpecFiles(specsDir).map((spec) => ({
      ...spec,
      markdown: readFileSync(spec.file, "utf8"),
    }));
    expect(specs.length).toBeGreaterThan(0);
    expect(checkSpecTests(specs, { requireTests: false }).findings).toEqual([]);
  });

  it("have a template whose Tests section passes the checker", () => {
    const template = readFileSync(join(specsDir, "TEMPLATE.md"), "utf8");
    const result = parseSpecTests(template, "area.group.method");
    expect(result.status).toBe("valid");
  });
});
