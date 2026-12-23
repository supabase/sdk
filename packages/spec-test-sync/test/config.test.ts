import { describe, expect, test } from "bun:test";
import { defineConfig, parseConfig, SyncError } from "../src/index";
import { ExampleGenerator, exampleReader } from "./language";

const problemsOf = (value: unknown): readonly string[] => {
  try {
    parseConfig(value);
  } catch (error) {
    if (error instanceof SyncError) {
      return error.problems;
    }
    throw error;
  }
  return [];
};

const config = defineConfig({
  compliance: "../../sdk-compliance.yaml",
  generator: new ExampleGenerator(),
  reader: exampleReader,
  output: { auth: "../../Tests/Spec", storage: "../../Tests/Spec" },
});

describe("parseConfig", () => {
  test("accepts a config, with two areas in one folder", () => {
    expect(parseConfig(config)).toBe(config);
  });

  test("accepts a config that opts into no area yet", () => {
    expect(problemsOf({ ...config, output: {} })).toEqual([]);
  });

  // Each case is a list of arguments, so the list that is a case is wrapped.
  test.each([[undefined], [null], ["config"], [[config]]])(
    "rejects %p, which is not an object",
    (value) => {
      expect(problemsOf(value)).toEqual(["The config must be an object"]);
    },
  );

  test("lists every problem of a config", () => {
    expect(
      problemsOf({
        compliance: "",
        outputs: {},
        output: { Auth: "../../Tests/Spec", storage: 1 },
      }),
    ).toEqual([
      "outputs is not a known option",
      "compliance must be a path",
      "generator must be an instance of a class that extends SpecTestGenerator, or an object with the command of a program",
      "reader must be a function, or an object with the command of a program",
      "output.Auth is not the name of a capability area",
      "output.storage must be a path",
    ]);
  });

  test("accepts a reader that is a program", () => {
    const withProgram = {
      ...config,
      reader: { command: ["dart", "run", "bin/read_spec_tests.dart"] },
    };
    expect(parseConfig(withProgram)).toBe(withProgram);
  });

  test.each([
    [{}],
    [{ command: [] }],
    [{ command: "dart run bin/read_spec_tests.dart" }],
    [{ command: ["dart", ""] }],
    [{ command: ["dart", 1] }],
  ])("rejects the reader %p, which names no program", (reader) => {
    expect(problemsOf({ ...config, reader })).toEqual([
      "reader.command must list the program and its arguments, each as text",
    ]);
  });

  test("rejects a reader with an option that is not known", () => {
    expect(
      problemsOf({ ...config, reader: { command: ["dart"], shell: true } }),
    ).toEqual(["reader.shell is not a known option"]);
  });

  test("accepts a generator that is a program", () => {
    const withProgram = {
      ...config,
      generator: { command: ["dart", "run", "bin/generate_spec_tests.dart"] },
    };
    expect(parseConfig(withProgram)).toBe(withProgram);
  });

  test.each([
    [{ command: [] }],
    [{ command: "dart run bin/generate_spec_tests.dart" }],
    [{ command: ["dart", ""] }],
    [{ command: ["dart", 1] }],
  ])("rejects the generator %p, which names no program", (generator) => {
    expect(problemsOf({ ...config, generator })).toEqual([
      "generator.command must list the program and its arguments, each as text",
    ]);
  });

  test("rejects a generator with an option that is not known", () => {
    expect(
      problemsOf({
        ...config,
        generator: { command: ["dart"], separator: "\n" },
      }),
    ).toEqual(["generator.separator is not a known option"]);
  });

  test("rejects a generator that does not extend the base class", () => {
    const generator = {
      path: () => "a.test",
      visitCapability: () => "",
      visitTest: () => "",
    };
    expect(problemsOf({ ...config, generator })).toEqual([
      "generator has no visitScenario, visitScenarioTemplate, visitExample, testName. It must extend SpecTestGenerator of @supabase/sdk-spec-test-sync",
    ]);
  });

  test("accepts a formatter that is a program", () => {
    const withFormatter = {
      ...config,
      formatter: { command: ["dart", "run", "spec_test:format_spec_tests"] },
    };
    expect(parseConfig(withFormatter)).toBe(withFormatter);
  });

  test.each([
    [
      { command: [] },
      "formatter.command must list the program and its arguments, each as text",
    ],
    [{ command: ["dart"], paths: [] }, "formatter.paths is not a known option"],
    [
      ["dart", "format"],
      "formatter must be an object with the command of a program",
    ],
    [() => "", "formatter must be an object with the command of a program"],
  ])("rejects the formatter %p", (formatter, problem) => {
    expect(problemsOf({ ...config, formatter })).toEqual([problem]);
  });

  test("rejects an output that is not a map", () => {
    expect(problemsOf({ ...config, output: "../../Tests" })).toEqual([
      "output must map capability areas to folders",
    ]);
  });
});
