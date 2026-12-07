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
      "generator must be an instance of a class that extends SpecTestGenerator",
      "reader must be a function",
      "output.Auth is not the name of a capability area",
      "output.storage must be a path",
    ]);
  });

  test("rejects a generator that does not extend the base class", () => {
    const generator = {
      path: () => "a.test",
      visitCapability: () => "",
      visitTest: () => "",
    };
    expect(problemsOf({ ...config, generator })).toEqual([
      "generator has no visitScenario, visitScenarioTemplate, visitExample, testName. It must extend SpecTestGenerator of @supabase/spec-test-sync",
    ]);
  });

  test("rejects an output that is not a map", () => {
    expect(problemsOf({ ...config, output: "../../Tests" })).toEqual([
      "output must map capability areas to folders",
    ]);
  });
});
