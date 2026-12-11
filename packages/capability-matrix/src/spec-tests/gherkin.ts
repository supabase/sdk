// The one place that talks to `@cucumber/gherkin`: parse a Gherkin source into
// its syntax tree, or into syntax errors with a line each.
import {
  AstBuilder,
  dialects,
  Errors,
  GherkinClassicTokenMatcher,
  Parser,
} from "@cucumber/gherkin";

// The tree's types live in `@cucumber/messages`, a dependency of the parser and
// not of this package, so they are read off the parser instead of imported.
type GherkinDocument = ReturnType<Parser<unknown>["parse"]>;
export type GherkinFeature = NonNullable<GherkinDocument["feature"]>;
export type GherkinScenario = NonNullable<
  GherkinFeature["children"][number]["scenario"]
>;
export type GherkinStep = GherkinScenario["steps"][number];
export type GherkinExamples = GherkinScenario["examples"][number];

interface GherkinSyntaxError {
  /** 1-based line in the Gherkin source. Absent when the parser gives none. */
  line?: number;
  message: string;
}

export type GherkinResult =
  | { ok: true; feature: GherkinFeature | undefined }
  | { ok: false; errors: GherkinSyntaxError[] };

function toSyntaxError(error: Error): GherkinSyntaxError {
  const line =
    error instanceof Errors.GherkinException ? error.location?.line : undefined;
  // The parser prefixes each message with its own "(line:column): ".
  return { line, message: error.message.replace(/^\(\d+:\d+\): /, "") };
}

export function parseGherkin(source: string): GherkinResult {
  // The tree wants an id per node. A counter keeps the parse deterministic.
  let nextId = 0;
  const parser = new Parser(
    new AstBuilder(() => String(nextId++)),
    new GherkinClassicTokenMatcher(),
  );
  try {
    return { ok: true, feature: parser.parse(source).feature };
  } catch (error) {
    if (!(error instanceof Errors.GherkinException)) throw error;
    // The parser collects every syntax error into one composite exception.
    const errors = error.errors?.length > 0 ? error.errors : [error];
    return { ok: false, errors: errors.map(toSyntaxError) };
  }
}

/**
 * True for `Scenario Template`, its synonym `Scenario Outline`, and any scenario
 * with examples. The docs and the messages call it a scenario template. The
 * parser calls it an outline, and so do the names in this code.
 */
export function isOutline(
  scenario: GherkinScenario,
  language: string,
): boolean {
  return (
    scenario.examples.length > 0 ||
    (dialects[language]?.scenarioOutline.includes(scenario.keyword) ?? false)
  );
}
