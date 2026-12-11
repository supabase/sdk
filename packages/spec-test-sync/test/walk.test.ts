import { describe, expect, test } from "bun:test";
import {
  type FileBody,
  generateFile,
  generateStubs,
  GeneratorContractError,
  type SpecCapability,
  type SpecScenarioTemplate,
  type SpecTest,
  SpecTestGenerator,
  testsOf,
} from "../src/index";

const spec = (slug: string): SpecTest => ({
  id: `auth.session.sign_out.${slug}`,
  slug,
  link: `https://example.com/sign_out.md#${slug}`,
  backend: "stack",
});

// A scenario, a scenario template of two rows, a scenario.
const capability: SpecCapability = {
  id: "auth.session.sign_out",
  area: "auth",
  group: "session",
  method: "sign_out",
  entries: [
    { kind: "scenario", test: spec("local_no_session") },
    { kind: "template", examples: [spec("local_404"), spec("local_500")] },
    { kind: "scenario", test: spec("others_no_session") },
  ],
};

// A made-up language: `#` comments, a test is a `test <id>` line and a body.
class Generator extends SpecTestGenerator {
  path(of: SpecCapability): string {
    return `${of.group}/${of.method}.test`;
  }

  visitCapability(of: SpecCapability, body: FileBody): string {
    return `# Spec tests for ${of.id}\n\n${body.stubs.join("\n")}\n# ${body.insertMarker}\n`;
  }

  visitTest(stub: SpecTest): string {
    return `# ${stub.link}\ntest ${stub.id} todo\n`;
  }
}

const stubOf = (slug: string): string =>
  `# https://example.com/sign_out.md#${slug}\ntest auth.session.sign_out.${slug} todo\n`;

describe("testsOf", () => {
  test("lists the tests of every entry, in the order of the spec", () => {
    expect(testsOf(capability).map((one) => one.slug)).toEqual([
      "local_no_session",
      "local_404",
      "local_500",
      "others_no_session",
    ]);
  });
});

describe("generateStubs", () => {
  test("gives one stub per scenario and per row of a scenario template", () => {
    expect(generateStubs(new Generator(), capability)).toEqual(
      testsOf(capability).map((one) => ({
        test: one,
        stub: stubOf(one.slug),
      })),
    );
  });

  test("visits a scenario, a scenario template and a row through their own methods", () => {
    const visits: string[] = [];
    class Recording extends Generator {
      override visitScenario(
        ...args: Parameters<Generator["visitScenario"]>
      ): string {
        visits.push(`scenario ${args[0].test.slug}`);
        return super.visitScenario(...args);
      }

      override visitScenarioTemplate(
        ...args: Parameters<Generator["visitScenarioTemplate"]>
      ): string[] {
        visits.push(`template of ${args[0].examples.length}`);
        return super.visitScenarioTemplate(...args);
      }

      override visitExample(
        example: SpecTest,
        template: SpecScenarioTemplate,
        of: SpecCapability,
      ): string {
        visits.push(`row ${example.slug} of ${template.examples.length}`);
        return super.visitExample(example, template, of);
      }
    }

    generateStubs(new Recording(), capability);

    expect(visits).toEqual([
      "scenario local_no_session",
      "template of 2",
      "row local_404 of 2",
      "row local_500 of 2",
      "scenario others_no_session",
    ]);
  });

  test("lets a generator write the rows of a scenario template its own way", () => {
    class Rows extends Generator {
      override visitExample(example: SpecTest): string {
        return `row ${example.id}\n`;
      }
    }
    expect(
      generateStubs(new Rows(), capability).map(({ stub }) => stub),
    ).toEqual([
      stubOf("local_no_session"),
      "row auth.session.sign_out.local_404\n",
      "row auth.session.sign_out.local_500\n",
      stubOf("others_no_session"),
    ]);
  });

  test("fails when a scenario template does not get one stub per row", () => {
    class Table extends Generator {
      override visitScenarioTemplate(template: SpecScenarioTemplate): string[] {
        return [template.examples.map((example) => example.id).join(", ")];
      }
    }
    expect(() => generateStubs(new Table(), capability)).toThrow(
      new GeneratorContractError(
        "The generator must return one stub per row of the scenario template that starts with auth.session.sign_out.local_404: 2",
      ),
    );
  });

  test("fails when a visit returns no text", () => {
    class Empty extends Generator {
      override visitTest(): string {
        return undefined as unknown as string;
      }
    }
    expect(() => generateStubs(new Empty(), capability)).toThrow(
      "The generator must return the stub of auth.session.sign_out.local_no_session as a string",
    );
  });
});

describe("generateFile", () => {
  test("hands the stubs and the insertion marker to the capability visit", () => {
    expect(generateFile(new Generator(), capability, "insert above")).toBe(
      `# Spec tests for auth.session.sign_out\n\n${testsOf(capability)
        .map((one) => stubOf(one.slug))
        .join("\n")}\n# insert above\n`,
    );
  });

  test("fails when the file is not text", () => {
    class Empty extends Generator {
      override visitCapability(): string {
        return undefined as unknown as string;
      }
    }
    expect(() => generateFile(new Empty(), capability, "insert above")).toThrow(
      "The generator must return the test file of auth.session.sign_out as a string",
    );
  });
});

describe("SpecTestGenerator, the defaults", () => {
  test("leave one empty line below an added stub, and name no test", () => {
    const generator = new Generator();
    expect(generator.separator).toBe("\n");
    expect(
      generator.testName(spec("local_no_session"), capability),
    ).toBeUndefined();
  });
});
