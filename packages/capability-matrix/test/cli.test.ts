import { describe, it, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { readFileSync } from "node:fs";
import { describeSpecTests, run } from "../src/cli";

const here = dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(
  readFileSync(
    join(here, "..", "schema", "capability-matrix.schema.json"),
    "utf8",
  ),
);

function tempCapabilities(yamlByName: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "capmatrix-"));
  const capDir = join(dir, "capabilities");
  mkdirSync(capDir);
  for (const [name, body] of Object.entries(yamlByName))
    writeFileSync(join(capDir, name), body);
  return capDir;
}

// Minimal valid feature YAML (no sdks field — features are schema-only since compliance redesign)
const validFeature = `  - id: auth.sign_in.a\n    name: A\n    description: d`;
const validAuthYaml = `area: auth\ntitle: Auth\ndescription: d\nfeatures:\n${validFeature}\n`;

describe("run", () => {
  it("returns 0 errors for a valid matrix in validate mode", async () => {
    const capDir = tempCapabilities({ "auth.yaml": validAuthYaml });
    const result = await run({
      mode: "validate",
      capabilitiesDir: capDir,
      schema,
    });
    rmSync(join(capDir, ".."), { recursive: true, force: true });
    expect(result.errorCount).toBe(0);
  });

  it("returns errors for a schema-invalid matrix", async () => {
    // Missing required 'id' field on feature — violates schema
    const capDir = tempCapabilities({
      "auth.yaml": `area: auth\ntitle: Auth\ndescription: d\nfeatures:\n  - name: A\n    description: d\n`,
    });
    const result = await run({
      mode: "validate",
      capabilitiesDir: capDir,
      schema,
    });
    rmSync(join(capDir, ".."), { recursive: true, force: true });
    expect(result.errorCount).toBeGreaterThan(0);
  });

  it("produces a parity report in report mode", async () => {
    const capDir = tempCapabilities({ "auth.yaml": validAuthYaml });
    const result = await run({
      mode: "report",
      capabilitiesDir: capDir,
      schema,
    });
    rmSync(join(capDir, ".."), { recursive: true, force: true });
    // With no compliance data, all languages default to not_implemented so parity is 0
    expect(result.report?.overall).toBe(0);
  });
});

describe("run: spec tests", () => {
  // Writes specs/auth/sign_in/a.md next to the capabilities directory.
  function tempSpec(capDir: string, markdown: string): string {
    const specsDir = join(capDir, "..", "specs");
    mkdirSync(join(specsDir, "auth", "sign_in"), { recursive: true });
    writeFileSync(join(specsDir, "auth", "sign_in", "a.md"), markdown);
    return specsDir;
  }

  const section = (scenario: string) =>
    `# A\n\n## Tests\n\n\`\`\`gherkin\nFeature: auth.sign_in.a\n${scenario}\`\`\`\n`;

  async function validate(
    markdown: string,
    requireTests?: boolean,
    retired?: string,
  ) {
    const capDir = tempCapabilities({ "auth.yaml": validAuthYaml });
    const specsDir = tempSpec(capDir, markdown);
    if (retired !== undefined) {
      writeFileSync(join(specsDir, "retired-tests.yaml"), retired);
    }
    const result = await run({
      mode: "validate",
      capabilitiesDir: capDir,
      specsDir,
      schema,
      requireTests,
    });
    rmSync(join(capDir, ".."), { recursive: true, force: true });
    return { result, specFile: join(specsDir, "auth", "sign_in", "a.md") };
  }

  it("fails a spec that uses a retired test id, and a broken retired list", async () => {
    const scenario = "  @id:signs_in\n  Scenario: A\n    Given a\n";
    const entry =
      "retired:\n  - id: auth.sign_in.a.signs_in\n    date: 2026-12-08\n";

    const used = await validate(section(scenario), false, entry);
    expect(used.result.findings).toEqual([
      {
        level: "error",
        file: used.specFile,
        line: 8,
        message:
          'test id "auth.sign_in.a.signs_in" is retired (retired-tests.yaml). A retired id is never used again: give the test a new id',
      },
    ]);

    const other = entry.replace("signs_in", "signs_out");
    expect(
      (await validate(section(scenario), false, other)).result.errorCount,
    ).toBe(0);

    const broken = await validate(section(scenario), false, "retired: 1\n");
    expect(broken.result.findings.map((f) => f.message)).toEqual([
      'the file must hold one key, "retired", with a list',
    ]);
  });

  it("passes a spec file without a Tests section", async () => {
    const { result } = await validate("# A\n\nProse.\n");
    expect(result.errorCount).toBe(0);
    expect(result.specTests).toEqual({
      specFiles: 1,
      withTests: 0,
      tests: 0,
      mockTests: 0,
    });
  });

  it("fails that spec file when tests are required", async () => {
    const { result, specFile } = await validate("# A\n\nProse.\n", true);
    expect(result.findings).toEqual([
      {
        level: "error",
        file: specFile,
        message: 'spec has no "## Tests" section',
      },
    ]);
    expect(result.errorCount).toBe(1);
  });

  it("passes a valid Tests section and counts its tests", async () => {
    const { result } = await validate(
      section("  @id:a @mock\n  Scenario: A\n    Given a\n"),
      true,
    );
    expect(result.errorCount).toBe(0);
    expect(result.specTests).toEqual({
      specFiles: 1,
      withTests: 1,
      tests: 1,
      mockTests: 1,
    });
  });

  it("rejects a broken Tests section, with the line of the problem", async () => {
    const { result, specFile } = await validate(
      section("  Scenario: A\n    Given a\n"),
    );
    expect(result.findings).toEqual([
      {
        level: "error",
        file: specFile,
        line: 7,
        message: 'scenario "A" has no "@id:<slug>" tag',
      },
    ]);
    expect(result.errorCount).toBe(1);
  });
});

describe("describeSpecTests", () => {
  it("says how many spec files have tests", () => {
    expect(
      describeSpecTests({
        specFiles: 62,
        withTests: 0,
        tests: 0,
        mockTests: 0,
      }),
    ).toBe('Spec tests: 0 of 62 spec files have a "## Tests" section.');
    expect(
      describeSpecTests({
        specFiles: 62,
        withTests: 1,
        tests: 14,
        mockTests: 5,
      }),
    ).toBe(
      'Spec tests: 1 of 62 spec files have a "## Tests" section, with 14 test(s), 5 tagged @mock.',
    );
  });
});

describe("the command line", () => {
  it("exits with 2 on an option it does not know", () => {
    // A mistyped --require-tests must not validate as if it were absent.
    const result = Bun.spawnSync(
      [
        process.execPath,
        join(here, "..", "src", "cli.ts"),
        "validate",
        "--require-test",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("Unknown option --require-test");
  });
});
