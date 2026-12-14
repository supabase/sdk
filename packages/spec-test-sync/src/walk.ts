import type { SpecTestGenerator } from "./generator.ts";
import type { SpecCapability, SpecTest } from "./model.ts";

/** A generator returned something its contract does not allow. */
export class GeneratorContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeneratorContractError";
  }
}

/** The stub a generator returned for one test. */
export interface GeneratedStub {
  readonly test: SpecTest;
  readonly stub: string;
}

/**
 * Walks the entries of a capability and collects the stub of every test, in
 * the order of the spec.
 *
 * @throws GeneratorContractError when a visit returns no text, or a scenario
 *   template does not get one stub per row.
 */
export function generateStubs(
  generator: SpecTestGenerator,
  capability: SpecCapability,
): GeneratedStub[] {
  const stubs: GeneratedStub[] = [];
  const add = (test: SpecTest, stub: unknown): void => {
    if (typeof stub !== "string") {
      throw new GeneratorContractError(
        `The generator must return the stub of ${test.id} as a string`,
      );
    }
    stubs.push({ test, stub });
  };

  for (const entry of capability.entries) {
    if (entry.kind === "scenario") {
      add(entry.test, generator.visitScenario(entry, capability));
      continue;
    }
    const rows: unknown = generator.visitScenarioTemplate(entry, capability);
    if (!Array.isArray(rows) || rows.length !== entry.examples.length) {
      const first = entry.examples[0]?.id ?? capability.id;
      throw new GeneratorContractError(
        `The generator must return one stub per row of the scenario template that starts with ${first}: ${entry.examples.length}`,
      );
    }
    entry.examples.forEach((example, at) => add(example, rows[at]));
  }
  return stubs;
}

/**
 * The text of the capability's test file, for an SDK that has none yet.
 *
 * @throws GeneratorContractError as `generateStubs` does, or when the file is
 *   not text.
 */
export function generateFile(
  generator: SpecTestGenerator,
  capability: SpecCapability,
  insertMarker: string,
): string {
  const stubs = generateStubs(generator, capability).map(({ stub }) => stub);
  const file: unknown = generator.visitCapability(capability, {
    stubs,
    insertMarker,
  });
  if (typeof file !== "string") {
    throw new GeneratorContractError(
      `The generator must return the test file of ${capability.id} as a string`,
    );
  }
  return file;
}
