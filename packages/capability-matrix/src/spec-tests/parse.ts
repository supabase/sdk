// Turns the `## Tests` section of a spec file into the test model, or into the
// list of problems that keep it from being one. The rules are those of
// "Adding tests to a spec file" in the repository's CONTRIBUTING.md.
import {
  isOutline,
  parseGherkin,
  type GherkinExamples,
  type GherkinFeature,
  type GherkinScenario,
  type GherkinStep,
} from "./gherkin";
import { outlineSpec } from "./markdown";
import type { SpecTest, SpecTests, SpecTestStep } from "./model";

interface SpecTestProblem {
  /** 1-based line in the spec file. */
  line: number;
  message: string;
}

export type SpecTestsResult =
  /** The spec file has no `## Tests` section. */
  | { status: "absent" }
  | { status: "invalid"; problems: SpecTestProblem[] }
  | { status: "valid"; tests: SpecTests };

const ID_TAG = "@id:";
const MOCK_TAG = "@mock";
const SLUG = /^[a-z0-9_]+$/;
/** The `Examples` column that holds the slug of each row's test. */
const ID_COLUMN = "id";
// `<name>` in the name or a step of a template. The name has no space at either
// end: the parser trims header cells, so such a name could not be a column.
const PLACEHOLDER = /<([^<>\s](?:[^<>]*[^<>\s])?)>/g;

/** Fills the placeholders of a text with the values of one `Examples` row. */
type Fill = (text: string) => string;
/** A plain scenario has nothing to fill. */
const asWritten: Fill = (text) => text;

function toStep(step: GherkinStep, fill: Fill): SpecTestStep {
  const result: SpecTestStep = {
    keyword: step.keyword.trim(),
    text: fill(step.text),
  };
  if (step.dataTable) {
    result.dataTable = step.dataTable.rows.map((row) =>
      row.cells.map((cell) => fill(cell.value)),
    );
  }
  if (step.docString) {
    result.docString = { content: fill(step.docString.content) };
    if (step.docString.mediaType) {
      result.docString.mediaType = step.docString.mediaType;
    }
  }
  return result;
}

/** The names of the placeholders in a template's name and steps. */
function placeholdersOf(scenario: GherkinScenario): Set<string> {
  const names = new Set<string>();
  const scan = (text: string) => {
    for (const match of text.matchAll(PLACEHOLDER)) names.add(match[1]);
  };
  scan(scenario.name);
  for (const step of scenario.steps) {
    scan(step.text);
    for (const row of step.dataTable?.rows ?? []) {
      for (const cell of row.cells) scan(cell.value);
    }
    if (step.docString) scan(step.docString.content);
  }
  return names;
}

interface FeatureReader {
  capabilityId: string;
  /** Maps a 1-based line of the Gherkin source to its line in the spec file. */
  lineOf: (gherkinLine: number) => number;
  problems: SpecTestProblem[];
  /** Slug to the spec line of the test that first used it. */
  slugs: Map<string, number>;
}

/**
 * Checks a slug and records it for its feature. A slug is one namespace: the
 * `@id:` tags of scenarios and the `id` cells of templates share it.
 *
 * @param writtenOn The spec line the slug is written on.
 * @param testLine The spec line of the test it names.
 * @returns Whether the slug can be the id of that test.
 */
function claimSlug(
  reader: FeatureReader,
  slug: string,
  writtenOn: number,
  testLine: number,
): boolean {
  if (!SLUG.test(slug)) {
    reader.problems.push({
      line: writtenOn,
      message: `id "${slug}" must match [a-z0-9_]+`,
    });
    return false;
  }
  const firstUse = reader.slugs.get(slug);
  if (firstUse !== undefined) {
    reader.problems.push({
      line: testLine,
      message: `duplicate id "${slug}", first used on line ${firstUse}`,
    });
    return false;
  }
  reader.slugs.set(slug, testLine);
  return true;
}

/** Reads one `Examples` block of a template: one test per row. */
function readExamples(
  scenario: GherkinScenario,
  examples: GherkinExamples,
  placeholders: Set<string>,
  outlineIsMock: boolean,
  reader: FeatureReader,
): SpecTest[] {
  const line = reader.lineOf(examples.location.line);
  const problem = (message: string, at = line) =>
    reader.problems.push({ line: at, message });

  for (const tag of examples.tags) {
    const at = reader.lineOf(tag.location.line);
    if (tag.name.startsWith(ID_TAG)) {
      problem(
        `tag "${tag.name}" on "Examples" is not supported: the "id" column holds the ids`,
        at,
      );
    } else if (tag.name !== MOCK_TAG) {
      problem(
        `unknown tag "${tag.name}": only "@mock" is allowed on "Examples"`,
        at,
      );
    }
  }
  if (examples.description.trim()) {
    problem(
      'free text under "Examples:" is not supported: use a "#" comment for a note',
    );
  }

  const header = examples.tableHeader;
  if (!header) {
    problem('"Examples" has no table');
    return [];
  }
  const headerLine = reader.lineOf(header.location.line);
  const columns = header.cells.map((cell) => cell.value);
  if (examples.tableBody.length === 0) problem('"Examples" has no rows');
  if (columns[0] !== ID_COLUMN) {
    problem(
      `the first column of "Examples" must be "${ID_COLUMN}", found "${columns[0]}"`,
      headerLine,
    );
  }
  const repeated = columns.filter((name, at) => columns.indexOf(name) < at);
  for (const name of new Set(repeated)) {
    problem(`"Examples" has more than one "${name}" column`, headerLine);
  }
  for (const name of placeholders) {
    if (!columns.includes(name)) {
      problem(
        `placeholder "<${name}>" has no column in "Examples"`,
        headerLine,
      );
    }
  }
  for (const name of new Set(columns)) {
    if (name !== ID_COLUMN && !placeholders.has(name)) {
      problem(
        `column "${name}" of "Examples" is not used: the scenario template has no "<${name}>"`,
        headerLine,
      );
    }
  }
  // Without the id column, a row's first cell is a value and not a slug.
  if (columns[0] !== ID_COLUMN) return [];

  const mock =
    outlineIsMock || examples.tags.some((tag) => tag.name === MOCK_TAG);
  const tests: SpecTest[] = [];
  for (const row of examples.tableBody) {
    const rowLine = reader.lineOf(row.location.line);
    const slug = row.cells[0].value;
    if (!claimSlug(reader, slug, rowLine, rowLine)) continue;
    const values = new Map(
      columns.map((name, at) => [name, row.cells[at].value]),
    );
    const fill: Fill = (text) =>
      text.replace(
        PLACEHOLDER,
        (placeholder, name: string) => values.get(name) ?? placeholder,
      );
    tests.push({
      id: `${reader.capabilityId}.${slug}`,
      slug,
      name: fill(scenario.name),
      backend: mock ? "mock" : "stack",
      line: rowLine,
      templateLine: reader.lineOf(scenario.location.line),
      steps: scenario.steps.map((step) => toStep(step, fill)),
    });
  }
  return tests;
}

/**
 * Reads a scenario into its tests: one for a plain scenario, one per `Examples`
 * row for a template. None when the scenario has a problem.
 */
function readScenario(
  scenario: GherkinScenario,
  language: string,
  reader: FeatureReader,
): SpecTest[] {
  const line = reader.lineOf(scenario.location.line);
  const outline = isOutline(scenario, language);
  const kind = outline ? "scenario template" : "scenario";
  const label = scenario.name ? `${kind} "${scenario.name}"` : kind;
  const before = reader.problems.length;
  const problem = (message: string, at = line) =>
    reader.problems.push({ line: at, message });

  if (!scenario.name) problem(`${kind} has no name`);
  if (scenario.description.trim()) {
    problem(
      `${label} has free text under its first line, which is not supported: use steps, or a "#" comment for a note`,
    );
  }
  if (scenario.steps.length === 0) problem(`${label} has no steps`);

  const idTags = scenario.tags.filter((tag) => tag.name.startsWith(ID_TAG));
  const mock = scenario.tags.some((tag) => tag.name === MOCK_TAG);
  for (const tag of scenario.tags) {
    if (tag.name !== MOCK_TAG && !tag.name.startsWith(ID_TAG)) {
      problem(
        outline
          ? `unknown tag "${tag.name}": only "@mock" is allowed on a scenario template`
          : `unknown tag "${tag.name}": only "@id:<slug>" and "@mock" are allowed`,
        reader.lineOf(tag.location.line),
      );
    }
  }

  let tests: SpecTest[] = [];
  if (outline) {
    // One test per row, so one id per row: the template itself has none.
    for (const tag of idTags) {
      problem(
        `tag "${tag.name}" on a scenario template is not supported: the "id" column of its "Examples" holds the ids`,
        reader.lineOf(tag.location.line),
      );
    }
    if (scenario.examples.length === 0) problem(`${label} has no "Examples"`);
    const placeholders = placeholdersOf(scenario);
    tests = scenario.examples.flatMap((examples) =>
      readExamples(scenario, examples, placeholders, mock, reader),
    );
  } else if (idTags.length !== 1) {
    problem(
      idTags.length === 0
        ? `${label} has no "@id:<slug>" tag`
        : `${label} has ${idTags.length} "@id:" tags, expected one`,
    );
  } else {
    const slug = idTags[0].name.slice(ID_TAG.length);
    const tagLine = reader.lineOf(idTags[0].location.line);
    if (claimSlug(reader, slug, tagLine, line)) {
      tests = [
        {
          id: `${reader.capabilityId}.${slug}`,
          slug,
          name: scenario.name,
          backend: mock ? "mock" : "stack",
          line,
          steps: scenario.steps.map((step) => toStep(step, asWritten)),
        },
      ];
    }
  }
  return reader.problems.length > before ? [] : tests;
}

function readFeature(
  feature: GherkinFeature,
  reader: FeatureReader,
): SpecTests {
  const line = reader.lineOf(feature.location.line);
  const problem = (message: string, at = line) =>
    reader.problems.push({ line: at, message });

  if (feature.name !== reader.capabilityId) {
    problem(
      `Feature is "${feature.name}", expected this spec's capability id "${reader.capabilityId}"`,
    );
  }
  for (const tag of feature.tags) {
    problem(
      `tag "${tag.name}" on the Feature line is not supported: tag each scenario`,
      reader.lineOf(tag.location.line),
    );
  }
  if (feature.description.trim()) {
    problem(
      'free text under "Feature:" is not supported: the prose above the section defines the behavior',
    );
  }

  const tests: SpecTests = {
    capabilityId: reader.capabilityId,
    background: [],
    tests: [],
  };
  let scenarios = 0;
  for (const child of feature.children) {
    if (child.rule) {
      problem(
        '"Rule" is not supported: scenarios go directly under the Feature',
        reader.lineOf(child.rule.location.line),
      );
    }
    if (child.background) {
      if (child.background.description.trim()) {
        problem(
          'free text under "Background:" is not supported: use steps',
          reader.lineOf(child.background.location.line),
        );
      }
      tests.background = child.background.steps.map((step) =>
        toStep(step, asWritten),
      );
    }
    if (child.scenario) {
      scenarios++;
      tests.tests.push(
        ...readScenario(child.scenario, feature.language, reader),
      );
    }
  }
  if (scenarios === 0 && !feature.children.some((child) => child.rule)) {
    problem('"## Tests" has no scenarios');
  }
  return tests;
}

function invalid(problems: SpecTestProblem[]): SpecTestsResult {
  return {
    status: "invalid",
    problems: problems.sort((a, b) => a.line - b.line),
  };
}

/**
 * Reads the tests of one spec file.
 *
 * @param markdown The whole spec file.
 * @param capabilityId The id the file's path gives, `<area>.<group>.<method>`.
 */
export function parseSpecTests(
  markdown: string,
  capabilityId: string,
): SpecTestsResult {
  const outline = outlineSpec(markdown);
  const problems: SpecTestProblem[] = [];

  for (const block of outline.gherkinBlocks) {
    if (!block.inTests) {
      problems.push({
        line: block.fenceLine,
        message:
          '"gherkin" block outside the "## Tests" section: scenarios go under a "## Tests" heading at the end of the spec',
      });
    }
  }

  const [heading, ...extraHeadings] = outline.testsHeadings;
  if (!heading) {
    return problems.length > 0 ? invalid(problems) : { status: "absent" };
  }
  for (const extra of extraHeadings) {
    problems.push({
      line: extra.line,
      message: 'more than one "## Tests" section',
    });
  }
  if (outline.headingAfterTests) {
    problems.push({
      line: outline.headingAfterTests.line,
      message: `"## Tests" must be the last section, but "${outline.headingAfterTests.text}" follows it`,
    });
  }

  const blocks = outline.gherkinBlocks.filter((block) => block.inTests);
  const block = blocks[0];
  if (!block) {
    problems.push({
      line: heading.line,
      message: '"## Tests" has no fenced "gherkin" block',
    });
    return invalid(problems);
  }
  if (blocks.length > 1) {
    problems.push({
      line: blocks[1].fenceLine,
      message: `"## Tests" has ${blocks.length} "gherkin" blocks, expected one`,
    });
  }
  if (!block.closed) {
    problems.push({
      line: block.fenceLine,
      message: 'the "gherkin" block is never closed',
    });
  }

  const lineOf = (gherkinLine: number) => block.fenceLine + gherkinLine;
  const parsed = parseGherkin(block.source);
  if (!parsed.ok) {
    for (const error of parsed.errors) {
      problems.push({
        line: lineOf(error.line ?? 1),
        message: `Gherkin syntax: ${error.message}`,
      });
    }
    return invalid(problems);
  }
  if (!parsed.feature) {
    problems.push({
      line: block.fenceLine,
      message: 'the "gherkin" block has no "Feature:" line',
    });
    return invalid(problems);
  }

  const tests = readFeature(parsed.feature, {
    capabilityId,
    lineOf,
    problems,
    slugs: new Map(),
  });
  return problems.length > 0 ? invalid(problems) : { status: "valid", tests };
}
