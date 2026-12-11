import {
  AstBuilder,
  compile,
  GherkinClassicTokenMatcher,
  Parser,
} from "@cucumber/gherkin";
import { describe, expect, it } from "bun:test";
import { parseSpecTests } from "../src/spec-tests/parse";

const ID = "auth.session.sign_out";

/** A spec file whose `## Tests` section holds the given Gherkin lines. */
function spec(gherkin: string[]): string {
  return [
    "# Sign Out", // line 1
    "",
    "## Behavior",
    "",
    "Prose.",
    "",
    "## Tests", // line 7
    "",
    "```gherkin", // line 9, so Gherkin line n is spec line 9 + n
    ...gherkin,
    "```",
    "",
  ].join("\n");
}

function problemsOf(markdown: string, id = ID) {
  const result = parseSpecTests(markdown, id);
  if (result.status !== "invalid") {
    throw new Error(`expected an invalid section, got ${result.status}`);
  }
  return result.problems;
}

function messagesOf(markdown: string, id = ID): string[] {
  return problemsOf(markdown, id).map((p) => p.message);
}

const VALID = [
  `Feature: ${ID}`,
  "",
  "  @id:local_no_session",
  "  Scenario: Local sign-out without a stored session",
  "    Given no session is stored",
  '    When the app signs out with scope "local"',
  "    Then the call succeeds",
  "",
  "  @id:global_5xx_keeps_session @mock",
  "  Scenario: Global sign-out keeps the session when logout fails",
  "    Given the server answers the logout request with 500",
  '    When the app signs out with scope "global"',
  "    Then the call fails with the server's error",
];

// Gherkin line n is spec line 9 + n: the template is on line 12, and the rows
// are on lines 19, 20 and 25.
const OUTLINE = [
  `Feature: ${ID}`,
  "",
  "  Scenario Template: Local sign-out when logout answers <answer>",
  "    Given the server answers the logout request with <answer>",
  '    When the app signs out with scope "local"',
  "    Then the call <result>",
  "",
  "    Examples: Answers the stack can produce",
  "      | id                   | answer             | result   |",
  "      | local_204            | 204                | succeeds |",
  "      | local_user_not_found | 403 user_not_found | succeeds |",
  "",
  "    @mock",
  "    Examples: Answers the stack cannot produce",
  "      | id        | answer | result                        |",
  "      | local_500 | 500    | fails with the server's error |",
];

/** A feature with one template: its lines, then the lines of its `Examples`. */
function outline(scenario: string[], examples: string[]): string {
  return spec([`Feature: ${ID}`, ...scenario, ...examples]);
}

// Gherkin lines 2 and 3, so `Examples:` starts on spec line 13.
const ONE_STEP = ["  Scenario Template: A", "    Given <answer>"];

describe("parseSpecTests: the model", () => {
  it("reports a spec file without a Tests section as absent", () => {
    const markdown = "# Sign Out\n\n## Behavior\n\nProse.\n";
    expect(parseSpecTests(markdown, ID)).toEqual({ status: "absent" });
  });

  it("builds one test per scenario, with the qualified id", () => {
    const result = parseSpecTests(spec(VALID), ID);
    expect(result).toEqual({
      status: "valid",
      tests: {
        capabilityId: ID,
        background: [],
        tests: [
          {
            id: `${ID}.local_no_session`,
            slug: "local_no_session",
            name: "Local sign-out without a stored session",
            backend: "stack",
            line: 13,
            steps: [
              { keyword: "Given", text: "no session is stored" },
              {
                keyword: "When",
                text: 'the app signs out with scope "local"',
              },
              { keyword: "Then", text: "the call succeeds" },
            ],
          },
          {
            id: `${ID}.global_5xx_keeps_session`,
            slug: "global_5xx_keeps_session",
            name: "Global sign-out keeps the session when logout fails",
            backend: "mock",
            line: 19,
            steps: [
              {
                keyword: "Given",
                text: "the server answers the logout request with 500",
              },
              {
                keyword: "When",
                text: 'the app signs out with scope "global"',
              },
              {
                keyword: "Then",
                text: "the call fails with the server's error",
              },
            ],
          },
        ],
      },
    });
  });

  it("keeps the background, data tables and doc strings", () => {
    const result = parseSpecTests(
      spec([
        `Feature: ${ID}`,
        "",
        "  Background:",
        "    Given email sign-up needs no confirmation",
        "",
        "  @id:with_table",
        "  Scenario: A step with a table and one with a doc string",
        "    Given the table `notes` has the rows",
        "      | id | title |",
        "      | 1  | First |",
        "    And the server answers with the body",
        '      """json',
        '      {"error_code": "bad_jwt"}',
        '      """',
        "    * the call fails",
      ]),
      ID,
    );
    if (result.status !== "valid") throw new Error(result.status);
    expect(result.tests.background).toEqual([
      { keyword: "Given", text: "email sign-up needs no confirmation" },
    ]);
    expect(result.tests.tests[0].steps).toEqual([
      {
        keyword: "Given",
        text: "the table `notes` has the rows",
        dataTable: [
          ["id", "title"],
          ["1", "First"],
        ],
      },
      {
        keyword: "And",
        text: "the server answers with the body",
        docString: {
          content: '{"error_code": "bad_jwt"}',
          mediaType: "json",
        },
      },
      { keyword: "*", text: "the call fails" },
    ]);
  });

  it("builds one test per Examples row of a template, on the row's line", () => {
    const outlineStep = (answer: string, result: string) => [
      {
        keyword: "Given",
        text: `the server answers the logout request with ${answer}`,
      },
      { keyword: "When", text: 'the app signs out with scope "local"' },
      { keyword: "Then", text: `the call ${result}` },
    ];
    expect(parseSpecTests(spec(OUTLINE), ID)).toEqual({
      status: "valid",
      tests: {
        capabilityId: ID,
        background: [],
        tests: [
          {
            id: `${ID}.local_204`,
            slug: "local_204",
            name: "Local sign-out when logout answers 204",
            backend: "stack",
            line: 19,
            templateLine: 12,
            steps: outlineStep("204", "succeeds"),
          },
          {
            id: `${ID}.local_user_not_found`,
            slug: "local_user_not_found",
            name: "Local sign-out when logout answers 403 user_not_found",
            backend: "stack",
            line: 20,
            templateLine: 12,
            steps: outlineStep("403 user_not_found", "succeeds"),
          },
          {
            id: `${ID}.local_500`,
            slug: "local_500",
            name: "Local sign-out when logout answers 500",
            // Only this row's Examples block is tagged @mock.
            backend: "mock",
            line: 25,
            templateLine: 12,
            steps: outlineStep("500", "fails with the server's error"),
          },
        ],
      },
    });
  });

  it("marks every row of a template tagged @mock as mocked", () => {
    const markdown = spec(OUTLINE).replace(
      "  Scenario Template:",
      "  @mock\n  Scenario Template:",
    );
    const result = parseSpecTests(markdown, ID);
    if (result.status !== "valid") throw new Error(result.status);
    expect(result.tests.tests.map((test) => test.backend)).toEqual([
      "mock",
      "mock",
      "mock",
    ]);
  });

  it.each(["Scenario Template", "Scenario Outline", "Scenario"])(
    'reads a "%s" with examples as a scenario template',
    (keyword) => {
      const markdown = spec(OUTLINE).replace("Scenario Template", keyword);
      const result = parseSpecTests(markdown, ID);
      if (result.status !== "valid") throw new Error(result.status);
      expect(result.tests.tests.map((test) => test.slug)).toEqual([
        "local_204",
        "local_user_not_found",
        "local_500",
      ]);
    },
  );

  it("fills a template the way the Gherkin compiler does", () => {
    const gherkin = [
      `Feature: ${ID}`,
      "  Scenario Template: <scope> sign-out answered <status> <code>",
      "    Given the server answers the logout request with",
      "      | status   | error_code |",
      "      | <status> | <code>     |",
      "    And the body",
      '      """json',
      '      {"error_code": "<code>", "note": "<not a column>"}',
      '      """',
      '    When the app signs out with scope "<scope>"',
      "    Then the call fails and <id> is a column too",
      "    Examples:",
      "      | id         | scope  | status | code             |",
      "      | local_401  | local  | 401    | no_authorization |",
      "      | global_403 | global | 403    | bad_jwt          |",
    ];
    let nextId = 0;
    const newId = () => String(nextId++);
    const document = new Parser(
      new AstBuilder(newId),
      new GherkinClassicTokenMatcher(),
    ).parse(gherkin.join("\n"));
    const compiled = compile(document, "spec.feature", newId).map((pickle) => ({
      name: pickle.name,
      steps: pickle.steps.map((step) => ({
        text: step.text,
        dataTable: step.argument?.dataTable?.rows.map((row) =>
          row.cells.map((cell) => cell.value),
        ),
        docString: step.argument?.docString?.content,
      })),
    }));
    expect(compiled).toHaveLength(2);

    // The compiler leaves "<not a column>" as it is. The checker rejects it, so
    // the comparison runs on the same source without that placeholder.
    const strip = (text: string) => text.replace("<not a column>", "none");
    const result = parseSpecTests(spec(gherkin.map(strip)), ID);
    if (result.status !== "valid") throw new Error(result.status);
    expect(
      result.tests.tests.map((test) => ({
        name: test.name,
        steps: test.steps.map((step) => ({
          text: step.text,
          dataTable: step.dataTable,
          docString: step.docString?.content,
        })),
      })),
    ).toEqual(
      compiled.map((pickle) => ({
        name: pickle.name,
        steps: pickle.steps.map((step) => ({
          ...step,
          docString: step.docString && strip(step.docString),
        })),
      })),
    );
  });

  it("accepts Gherkin comments and drops them", () => {
    const result = parseSpecTests(
      spec([
        `Feature: ${ID}`,
        "  # Covers the first row of the answers table.",
        "  @id:a",
        "  Scenario: A",
        "    Given a",
      ]),
      ID,
    );
    expect(result.status).toBe("valid");
  });
});

describe("parseSpecTests: the section", () => {
  it("rejects a gherkin block in a spec with no Tests section", () => {
    // A mistyped heading must not pass as "no tests".
    const markdown = spec(VALID).replace("## Tests", "## Test");
    expect(problemsOf(markdown)).toEqual([
      {
        line: 9,
        message: expect.stringContaining('outside the "## Tests" section'),
      },
    ]);
  });

  it("rejects a gherkin block above the Tests section", () => {
    const markdown = [
      "# Sign Out",
      "",
      "```gherkin",
      `Feature: ${ID}`,
      "```",
      "",
      spec(VALID),
    ].join("\n");
    expect(problemsOf(markdown)).toEqual([
      {
        line: 3,
        message: expect.stringContaining('outside the "## Tests" section'),
      },
    ]);
  });

  it("rejects a section that follows Tests", () => {
    const markdown = `${spec(VALID)}\n## Related\n\n- A link\n`;
    expect(problemsOf(markdown)).toEqual([
      {
        line: 25,
        message:
          '"## Tests" must be the last section, but "## Related" follows it',
      },
    ]);
  });

  it("allows a subsection inside Tests", () => {
    const markdown = `${spec(VALID)}\n### Notes for authors\n\nProse.\n`;
    expect(parseSpecTests(markdown, ID).status).toBe("valid");
  });

  it("rejects a second Tests section", () => {
    const markdown = `${spec(VALID)}\n## Tests\n`;
    expect(messagesOf(markdown)).toEqual(['more than one "## Tests" section']);
  });

  it("rejects a Tests section with no gherkin block", () => {
    const markdown = "# Sign Out\n\n## Tests\n\n```json\n{}\n```\n";
    expect(problemsOf(markdown)).toEqual([
      { line: 3, message: '"## Tests" has no fenced "gherkin" block' },
    ]);
  });

  it("rejects a second gherkin block", () => {
    const markdown = `${spec(VALID)}\n\`\`\`gherkin\nFeature: ${ID}\n\`\`\`\n`;
    expect(problemsOf(markdown)).toEqual([
      { line: 25, message: '"## Tests" has 2 "gherkin" blocks, expected one' },
    ]);
  });

  it("rejects a gherkin block that is never closed", () => {
    const markdown = spec(VALID).replace(/```\n$/, "");
    expect(messagesOf(markdown)).toEqual([
      'the "gherkin" block is never closed',
    ]);
  });

  it("ignores a Tests heading and a gherkin block inside another code block", () => {
    const markdown = [
      "# Sign Out",
      "",
      "````markdown",
      "```gherkin",
      "Feature: something.else.entirely",
      "```",
      "",
      // Still inside the outer block: a shorter fence does not close it.
      "## Tests",
      "````",
      "",
    ].join("\n");
    expect(parseSpecTests(markdown, ID)).toEqual({ status: "absent" });
  });

  it("ignores a Tests heading and a gherkin block inside an HTML comment", () => {
    const markdown = [
      "# Sign Out",
      "",
      "<!-- Not yet:",
      "## Tests",
      "",
      "```gherkin",
      "Feature: something.else.entirely",
      "```",
      "-->",
      "",
      "<!-- A one-line comment -->",
      "",
    ].join("\n");
    expect(parseSpecTests(markdown, ID)).toEqual({ status: "absent" });
  });

  it("reads a block fenced with tildes, with a Windows line ending", () => {
    const markdown = spec(VALID)
      .replaceAll("```", "~~~")
      .replaceAll("\n", "\r\n");
    expect(parseSpecTests(markdown, ID).status).toBe("valid");
  });
});

describe("parseSpecTests: the Gherkin", () => {
  it("reports a syntax error on its line in the spec file", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "",
      "  @id:a",
      "  Scenario: A",
      "    Given a",
      "    this line is not a step",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 15,
        message: expect.stringMatching(
          /^Gherkin syntax: expected: .* got 'this line is not a step'$/,
        ),
      },
    ]);
  });

  it("reports a table with rows of different widths", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @id:a",
      "  Scenario: A",
      "    Given a",
      "      | a | b |",
      "      | 1 |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 15,
        message: "Gherkin syntax: inconsistent cell count within the table",
      },
    ]);
  });

  it("rejects scenarios with no Feature line", () => {
    const markdown = spec(["@id:a", "Scenario: A", "  Given a"]);
    expect(problemsOf(markdown)[0]).toEqual({
      line: 11,
      message: expect.stringContaining("Gherkin syntax: expected:"),
    });
  });

  it("rejects an empty block", () => {
    expect(problemsOf(spec([]))).toEqual([
      { line: 9, message: 'the "gherkin" block has no "Feature:" line' },
    ]);
  });

  it("rejects a Feature line that is not the file's capability id", () => {
    expect(problemsOf(spec(VALID), "auth.session.refresh_session")).toEqual([
      {
        line: 10,
        message: `Feature is "${ID}", expected this spec's capability id "auth.session.refresh_session"`,
      },
    ]);
  });

  it("rejects a feature with no scenarios", () => {
    expect(messagesOf(spec([`Feature: ${ID}`]))).toEqual([
      '"## Tests" has no scenarios',
    ]);
  });

  it("rejects a scenario with no id tag", () => {
    const markdown = spec([`Feature: ${ID}`, "  Scenario: A", "    Given a"]);
    expect(problemsOf(markdown)).toEqual([
      { line: 11, message: 'scenario "A" has no "@id:<slug>" tag' },
    ]);
  });

  it("rejects a scenario with two id tags", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @id:a @id:b",
      "  Scenario: A",
      "    Given a",
    ]);
    expect(messagesOf(markdown)).toEqual([
      'scenario "A" has 2 "@id:" tags, expected one',
    ]);
  });

  it.each(["Local", "local-no-session", "auth.session.sign_out.local", ""])(
    'rejects the slug "%s"',
    (slug) => {
      const markdown = spec([
        `Feature: ${ID}`,
        `  @id:${slug}`,
        "  Scenario: A",
        "    Given a",
      ]);
      expect(problemsOf(markdown)).toEqual([
        { line: 11, message: `id "${slug}" must match [a-z0-9_]+` },
      ]);
    },
  );

  it("rejects a slug used twice, naming the first use", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @id:a",
      "  Scenario: A",
      "    Given a",
      "  @id:a",
      "  Scenario: B",
      "    Given b",
    ]);
    expect(problemsOf(markdown)).toEqual([
      { line: 15, message: 'duplicate id "a", first used on line 12' },
    ]);
  });

  it("rejects an unknown tag, on the tag's line", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @wip",
      "  @id:a",
      "  Scenario: A",
      "    Given a",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 11,
        message:
          'unknown tag "@wip": only "@id:<slug>" and "@mock" are allowed',
      },
    ]);
  });

  it("rejects a tag on the Feature line", () => {
    const markdown = spec([
      "@mock",
      `Feature: ${ID}`,
      "  @id:a",
      "  Scenario: A",
      "    Given a",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 10,
        message:
          'tag "@mock" on the Feature line is not supported: tag each scenario',
      },
    ]);
  });

  it("rejects a Rule", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  Rule: Local scope",
      "    @id:a",
      "    Scenario: A",
      "      Given a",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 11,
        message:
          '"Rule" is not supported: scenarios go directly under the Feature',
      },
    ]);
  });

  it("rejects a scenario with no name or no steps", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @id:a",
      "  Scenario:",
      "    Given a",
      "  @id:b",
      "  Scenario: B",
    ]);
    expect(problemsOf(markdown)).toEqual([
      { line: 12, message: "scenario has no name" },
      { line: 15, message: 'scenario "B" has no steps' },
    ]);
  });

  it("rejects free text under a Feature, Background or Scenario line", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  Sign-out for the three scopes.",
      "",
      "  Background:",
      "    Applies to all.",
      "    Given a",
      "",
      "  @id:a",
      "  Scenario: A",
      "    Covers the first row.",
      "    Given a",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 10,
        message: expect.stringContaining('free text under "Feature:"'),
      },
      {
        line: 13,
        message: expect.stringContaining('free text under "Background:"'),
      },
      {
        line: 18,
        message: expect.stringContaining("has free text under its first line"),
      },
    ]);
  });

  it("reports every problem of a section, in line order", () => {
    const markdown = `${spec([
      "Feature: auth.session.other",
      "  Scenario: A",
      "    Given a",
      "  @id:B",
      "  Scenario: B",
      "    Given b",
    ])}\n## Related\n`;
    expect(problemsOf(markdown).map((p) => p.line)).toEqual([10, 11, 13, 18]);
  });
});

describe("parseSpecTests: scenario templates", () => {
  it("rejects an @id tag on the template, on the tag's line", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @id:a",
      ...ONE_STEP,
      "    Examples:",
      "      | id | answer |",
      "      | b  | 204    |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 11,
        message:
          'tag "@id:a" on a scenario template is not supported: the "id" column of its "Examples" holds the ids',
      },
    ]);
  });

  it("rejects a template with no Examples", () => {
    expect(problemsOf(outline(ONE_STEP, []))).toEqual([
      { line: 11, message: 'scenario template "A" has no "Examples"' },
    ]);
  });

  it("rejects Examples with no table, and Examples with no rows", () => {
    const markdown = outline(ONE_STEP, [
      "    Examples:",
      "    Examples:",
      "      | id | answer |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      { line: 13, message: '"Examples" has no table' },
      { line: 14, message: '"Examples" has no rows' },
    ]);
  });

  it.each([
    ["no id column", "| answer |", "| 204    |", "answer"],
    [
      "an id column that is not first",
      "| answer | id |",
      "| 204 | a |",
      "answer",
    ],
    ["an id column in capitals", "| ID | answer |", "| a | 204 |", "ID"],
  ])("rejects Examples with %s", (_, header, row, found) => {
    const markdown = outline(ONE_STEP, [
      "    Examples:",
      `      ${header}`,
      `      ${row}`,
    ]);
    expect(problemsOf(markdown)[0]).toEqual({
      line: 14,
      message: `the first column of "Examples" must be "id", found "${found}"`,
    });
  });

  it("checks each row's id as it checks an @id tag, on the row's line", () => {
    const markdown = outline(ONE_STEP, [
      "    Examples:",
      "      | id        | answer |",
      "      | Local_204 | 204    |",
      "      |           | 404    |",
      "      | local_500 | 500    |",
      "      | local_500 | 503    |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      { line: 15, message: 'id "Local_204" must match [a-z0-9_]+' },
      { line: 16, message: 'id "" must match [a-z0-9_]+' },
      { line: 18, message: 'duplicate id "local_500", first used on line 17' },
    ]);
  });

  it("rejects a row id that a scenario or another template already uses", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @id:a",
      "  Scenario: Plain",
      "    Given a",
      ...ONE_STEP,
      "    Examples:",
      "      | id | answer |",
      "      | a  | 204    |",
      "      | b  | 500    |",
      "  Scenario Template: B",
      "    Given <answer>",
      "    Examples:",
      "      | id | answer |",
      "      | b  | 500    |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      { line: 18, message: 'duplicate id "a", first used on line 12' },
      { line: 24, message: 'duplicate id "b", first used on line 19' },
    ]);
  });

  it("rejects a placeholder that has no column in one of the blocks", () => {
    const markdown = outline(
      ["  Scenario Template: A", "    Given <answer>", "    Then <result>"],
      [
        "    Examples: Complete",
        "      | id | answer | result |",
        "      | a  | 204    | ok     |",
        "    Examples: Incomplete",
        "      | id | answer |",
        "      | b  | 500    |",
      ],
    );
    expect(problemsOf(markdown)).toEqual([
      {
        line: 18,
        message: 'placeholder "<result>" has no column in "Examples"',
      },
    ]);
  });

  it("finds placeholders in the name, a data table and a doc string", () => {
    const markdown = outline(
      [
        "  Scenario Template: A <in_name>",
        "    Given a table",
        "      | <in_table> |",
        "    And a doc string",
        '      """',
        "      <in_doc_string>",
        '      """',
      ],
      ["    Examples:", "      | id |", "      | a  |"],
    );
    expect(messagesOf(markdown)).toEqual([
      'placeholder "<in_name>" has no column in "Examples"',
      'placeholder "<in_table>" has no column in "Examples"',
      'placeholder "<in_doc_string>" has no column in "Examples"',
    ]);
  });

  it("does not read a comparison as a placeholder", () => {
    const markdown = outline(
      ["  Scenario Template: A", "    Given <answer> is < 500 and > 200"],
      ["    Examples:", "      | id | answer |", "      | a  | 204    |"],
    );
    const result = parseSpecTests(markdown, ID);
    if (result.status !== "valid") throw new Error(result.status);
    expect(result.tests.tests[0].steps[0].text).toBe("204 is < 500 and > 200");
  });

  it("rejects a column that no placeholder uses, and a repeated column", () => {
    const markdown = outline(ONE_STEP, [
      "    Examples:",
      "      | id | answer | answer | result |",
      "      | a  | 204    | 204    | ok     |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      { line: 14, message: '"Examples" has more than one "answer" column' },
      {
        line: 14,
        message:
          'column "result" of "Examples" is not used: the scenario template has no "<result>"',
      },
    ]);
  });

  it("rejects a tag other than @mock on Examples, on the tag's line", () => {
    const markdown = outline(ONE_STEP, [
      "    @id:a",
      "    @wip",
      "    Examples:",
      "      | id | answer |",
      "      | a  | 204    |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 13,
        message:
          'tag "@id:a" on "Examples" is not supported: the "id" column holds the ids',
      },
      {
        line: 14,
        message: 'unknown tag "@wip": only "@mock" is allowed on "Examples"',
      },
    ]);
  });

  it("rejects free text under Examples", () => {
    const markdown = outline(ONE_STEP, [
      "    Examples:",
      "      The answers of the table above.",
      "      | id | answer |",
      "      | a  | 204    |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 13,
        message: expect.stringContaining('free text under "Examples:"'),
      },
    ]);
  });

  it("applies the scenario rules to a template", () => {
    const markdown = spec([
      `Feature: ${ID}`,
      "  @wip",
      "  Scenario Template:",
      "    Examples:",
      "      | id |",
      "      | a  |",
    ]);
    expect(problemsOf(markdown)).toEqual([
      {
        line: 11,
        message:
          'unknown tag "@wip": only "@mock" is allowed on a scenario template',
      },
      { line: 12, message: "scenario template has no name" },
      { line: 12, message: "scenario template has no steps" },
    ]);
  });
});
