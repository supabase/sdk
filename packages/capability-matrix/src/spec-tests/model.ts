// The test model: what the `## Tests` section of a spec file says, with the
// Gherkin syntax gone. One `SpecTest` per scenario, and one per `Examples` row
// of a scenario template, with the row's values filled into the name and steps.

export interface SpecTestStep {
  /** The keyword as written, without the trailing space: `Given`, `And`, `*`. */
  keyword: string;
  text: string;
  /** Rows of cells, when the step carries a data table. */
  dataTable?: string[][];
  docString?: { content: string; mediaType?: string };
}

export interface SpecTest {
  /** Qualified id, `<capability id>.<slug>`. Never written in the spec. */
  id: string;
  /**
   * The slug of the scenario's `@id:` tag, or of the row's `id` cell in a
   * scenario template. Unique within its capability.
   */
  slug: string;
  name: string;
  /**
   * `mock` when tagged `@mock`: the local stack cannot produce the answer. In
   * a template the tag is on the template or on the row's `Examples` block.
   */
  backend: "stack" | "mock";
  /** 1-based line in the spec file: of the scenario, or of the row. */
  line: number;
  /**
   * For a row of a scenario template, the 1-based line of the template. Rows
   * with the same value are the rows of one template. Absent for a scenario.
   */
  templateLine?: number;
  steps: SpecTestStep[];
}

export interface SpecTests {
  capabilityId: string;
  /** Steps of the `Background`, which run before every test. */
  background: SpecTestStep[];
  tests: SpecTest[];
}
