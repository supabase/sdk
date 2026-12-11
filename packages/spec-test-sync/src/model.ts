// The entries of a capability spec, as a generator sees them. An entry holds
// the id, the link and the backend of a test and nothing else of its scenario:
// a test file repeats nothing from the spec, so no generator can copy a name
// or a step.

/** One test: a scenario, or one row of a scenario template. */
export interface SpecTest {
  /**
   * The qualified id, `auth.session.sign_out.local_no_session`. It goes in
   * the native id marker of the test, where the SDK's reader finds it.
   */
  readonly id: string;
  /** `local_no_session`. What the name of the test is made from. */
  readonly slug: string;
  /**
   * A permalink to the scenario on GitHub. It goes alone on a comment line
   * above the test.
   */
  readonly link: string;
  /**
   * `mock` when the scenario is tagged `@mock`: no local stack can produce
   * the server's answer, so the test answers the request itself. `stack`
   * otherwise. A generator may mark the stub with it, or shape it by it.
   */
  readonly backend: "stack" | "mock";
}

/** A `Scenario:` of the spec. It is one test. */
export interface SpecScenario {
  readonly kind: "scenario";
  readonly test: SpecTest;
}

/** A `Scenario Template:` of the spec. Each `Examples` row is one test. */
export interface SpecScenarioTemplate {
  readonly kind: "template";
  /** One test per row, in the order of the spec, over every `Examples`. */
  readonly examples: readonly SpecTest[];
}

export type SpecEntry = SpecScenario | SpecScenarioTemplate;

/** A capability whose spec has tests: one test file in an SDK. */
export interface SpecCapability {
  /** The capability id: `auth.session.sign_out`. */
  readonly id: string;
  /** `auth` */
  readonly area: string;
  /** `session` */
  readonly group: string;
  /** `sign_out` */
  readonly method: string;
  /** The scenarios and scenario templates, in the order of the spec. */
  readonly entries: readonly SpecEntry[];
}

/** The tests of a capability, in the order of the spec. */
export function testsOf(capability: SpecCapability): SpecTest[] {
  return capability.entries.flatMap((entry) =>
    entry.kind === "scenario" ? [entry.test] : entry.examples,
  );
}
