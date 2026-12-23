import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import {
  INSERT_MARKER,
  main,
  type OpenSpecs,
  openSpecs,
  type SpecCapability,
  type SpecCheckout,
} from "../src/index";
import {
  EXAMPLE_FORMATTER_PROGRAM,
  EXAMPLE_GENERATOR_PROGRAM,
  EXAMPLE_LANGUAGE_MODULE,
  EXAMPLE_READER_PROGRAM,
} from "./language";
import { repository } from "./repository";

const here = dirname(fileURLToPath(import.meta.url));
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const fixtureCheckout =
  (dirty = false) =>
  (): SpecCheckout => ({
    root: join(here, "fixtures", "sdk"),
    commit: COMMIT,
    dirty,
  });

// A config imports the base class from this package. A temporary folder has
// no node_modules, so this one imports the source by path.
const BASE_CLASS = pathToFileURL(join(here, "..", "src", "index.ts")).href;

const CONFIG = `import { ExampleGenerator, exampleReader } from "./language.mjs";

export default {
  compliance: "../../sdk-compliance.yaml",
  generator: new ExampleGenerator(),
  reader: exampleReader,
  output: { auth: "../../tests/spec" },
};
`;

const LANGUAGE = `import { SpecTestGenerator } from ${JSON.stringify(BASE_CLASS)};
${EXAMPLE_LANGUAGE_MODULE}`;

const COMPLIANCE = `sdk: example
features:
  auth.session.sign_out:
    status: implemented
    symbols:
      - AuthClient.signOut
  auth.session.refresh_session: implemented
  storage.buckets.create_bucket: implemented
`;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true });
  }
});

/** An SDK repository with a test generator project, in a temporary folder. */
function sdk(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "spec-test-sync-"));
  folders.push(root);
  const all = {
    "sdk-compliance.yaml": COMPLIANCE,
    "tools/spec-tests/spec-tests.config.mjs": CONFIG,
    "tools/spec-tests/language.mjs": LANGUAGE,
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Runs the command line as it is, with `open` to open the specs it names. */
async function runWith(
  args: string[],
  cwd: string,
  open?: OpenSpecs,
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await main(
    args,
    {
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
    },
    cwd,
    open,
  );
  return { code, stdout, stderr };
}

/** Runs the command line with the specs of the fixture, at a made-up commit. */
const run = (
  args: string[],
  cwd: string,
  checkout = fixtureCheckout(),
): Promise<{ code: number; stdout: string; stderr: string }> =>
  runWith([...args, "--specs", "fixture"], cwd, () => ({
    checkout: checkout(),
    close: () => {},
  }));

const TEST_FILE = "tests/spec/session/sign_out.test";

describe("spec-tests sync", () => {
  test("writes the test files of the areas in scope, then changes nothing", async () => {
    const root = sdk();
    const project = join(root, "tools/spec-tests");

    const first = await run(["sync"], project);

    expect(first).toEqual({
      code: 0,
      stdout: `Read the specs of supabase/sdk at ${COMMIT}\nCreated ../../${TEST_FILE} with 3 stubs\n`,
      stderr: "",
    });
    const written = readFileSync(join(root, TEST_FILE), "utf8");
    expect(written).toStartWith(
      `# Spec tests for auth.session.sign_out\n\n# https://github.com/supabase/sdk/blob/${COMMIT}/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L11\ntest auth.session.sign_out.local_no_session todo\n`,
    );

    const second = await run(["sync"], project);

    expect(second.stdout).toBe(
      `Read the specs of supabase/sdk at ${COMMIT}\n1 test file already up to date\n`,
    );
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toBe(written);
  });

  test("adds a stub to a file and names its id", async () => {
    const root = sdk({
      [TEST_FILE]: `test auth.session.sign_out.local_no_session\n  ok\n\ntest auth.session.sign_out.local_404\n  ok\n\n# spec-tests-insert: new stubs go above this line\n`,
    });

    const { code, stdout } = await run(
      ["sync", "--config", "tools/spec-tests/spec-tests.config.mjs"],
      root,
    );

    expect(code).toBe(0);
    expect(stdout).toBe(
      `Read the specs of supabase/sdk at ${COMMIT}\nAdded 1 stub to ${TEST_FILE}:\n  auth.session.sign_out.local_500\n`,
    );
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toEndWith(
      `  ok\n\n# https://github.com/supabase/sdk/blob/${COMMIT}/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L26\ntest auth.session.sign_out.local_500 todo\n  fail\n\n# spec-tests-insert: new stubs go above this line\n`,
    );
  });

  test("says so when no capability in scope has spec tests", async () => {
    const root = sdk({
      "sdk-compliance.yaml":
        "sdk: example\nfeatures:\n  auth.session.sign_out: not_implemented\n",
    });
    const { code, stdout } = await run(
      ["sync"],
      join(root, "tools/spec-tests"),
    );
    expect(code).toBe(0);
    expect(stdout).toEndWith("No capability in scope has spec tests\n");
  });

  test("warns when the spec files differ from the commit", async () => {
    const root = sdk();
    const { code, stderr } = await run(
      ["sync"],
      join(root, "tools/spec-tests"),
      fixtureCheckout(true),
    );
    expect(code).toBe(0);
    expect(stderr).toStartWith("spec-tests: warning: the spec files in ");
  });

  test("reports what the person running it can fix, and writes nothing", async () => {
    const root = sdk({
      [TEST_FILE]: "test auth.session.sign_out.local_no_session\n  ok\n",
    });
    const { code, stdout, stderr } = await run(
      ["sync"],
      join(root, "tools/spec-tests"),
    );
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toStartWith(
      "spec-tests: The spec tests cannot be synced\n  - ",
    );
    expect(stderr).toContain('has no "spec-tests-insert:" lines');
  });

  test.each([
    [
      "an invalid config",
      { "tools/spec-tests/spec-tests.config.mjs": "export default {};\n" },
      "spec-tests: The config is invalid\n",
    ],
    [
      "a generator that is not one",
      {
        "tools/spec-tests/language.mjs":
          "export const ExampleGenerator = Object;\nexport const exampleReader = () => [];\n",
      },
      "spec-tests: The config is invalid\n  - generator has no path, ",
    ],
    [
      "a compliance file that is not YAML",
      { "sdk-compliance.yaml": "features: [\n" },
      "spec-tests: Cannot read the compliance file ",
    ],
  ])("fails for %s", async (_, files, message) => {
    const root = sdk(files);
    const { code, stderr } = await run(
      ["sync"],
      join(root, "tools/spec-tests"),
    );
    expect(code).toBe(1);
    expect(stderr).toStartWith(message);
  });

  test("fails when the config file is missing", async () => {
    const root = sdk();
    const { code, stderr } = await run(["sync"], root);
    expect(code).toBe(1);
    expect(stderr).toStartWith("spec-tests: Cannot load the config ");
  });
});

describe("spec-tests check", () => {
  const project = (root: string): string => join(root, "tools/spec-tests");

  test("passes a synced SDK and counts its tests by state", async () => {
    const root = sdk();
    await run(["sync"], project(root));

    const { code, stdout, stderr } = await run(["check"], project(root));

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).toBe(
      `Read the specs of supabase/sdk at ${COMMIT}\n3 spec tests: 0 implemented, 3 not implemented, 0 pending, 0 not applicable, 0 missing\n\nThe spec tests pass the check\n`,
    );
  });

  test("writes nothing", async () => {
    const root = sdk();
    const { code, stdout } = await run(["check"], project(root));
    expect(code).toBe(0);
    expect(stdout).toContain(
      "0 not implemented, 0 pending, 0 not applicable, 3 missing",
    );
    expect(stdout).toContain(
      `Behind the spec. A sync brings these up to date:\n  ../../tests/spec/session/sign_out.test: auth.session.sign_out has no test file\n`,
    );
    expect(existsSync(join(root, TEST_FILE))).toBe(false);
  });

  test("fails on a broken file, with the line", async () => {
    const root = sdk({
      [TEST_FILE]: `test auth.session.sign_out.local_no_session todo\n  fail\n`,
    });
    const { code, stdout } = await run(["check"], project(root));
    expect(code).toBe(1);
    expect(stdout).toContain(
      `Broken:\n  ../../${TEST_FILE}:1: auth.session.sign_out.local_no_session has no link above it\n`,
    );
    expect(stdout).toEndWith("The check fails: 1 broken finding\n");
  });

  test("prints one row per test and the findings as JSON", async () => {
    const root = sdk();
    await run(["sync"], project(root));
    const { code, stdout } = await run(["check", "--json"], project(root));
    expect(code).toBe(0);
    const report = JSON.parse(stdout);
    expect(report).toMatchObject({ commit: COMMIT, failed: 0, findings: [] });
    expect(report.tests).toEqual([
      {
        id: "auth.session.sign_out.local_no_session",
        capabilityId: "auth.session.sign_out",
        state: "not_implemented",
        file: `../../${TEST_FILE}`,
        line: 4,
      },
      {
        id: "auth.session.sign_out.local_404",
        capabilityId: "auth.session.sign_out",
        state: "not_implemented",
        file: `../../${TEST_FILE}`,
        line: 8,
      },
      {
        id: "auth.session.sign_out.local_500",
        capabilityId: "auth.session.sign_out",
        state: "not_implemented",
        file: `../../${TEST_FILE}`,
        line: 12,
      },
    ]);
  });

  test("with a baseline, fails on what the baseline does not have", async () => {
    const root = sdk();
    await run(["sync"], project(root));
    const synced = readFileSync(join(root, TEST_FILE), "utf8");

    // The base branch lacks one test already.
    const withoutLast = synced.replace(
      /# \S+L26\ntest \S+ todo\n {2}fail\n\n/,
      "",
    );
    writeFileSync(join(root, TEST_FILE), withoutLast);
    const base = await run(["check", "--json"], project(root));
    expect(base.code).toBe(0);
    writeFileSync(join(root, "base.json"), base.stdout);
    const baseline = ["--baseline", "../../base.json"];

    // Nothing more is missing: the change under review did not cause it.
    const same = await run(["check", ...baseline], project(root));
    expect(same.code).toBe(0);
    expect(same.stdout).toContain(
      "auth.session.sign_out.local_500 has no test",
    );

    // The change deletes a second test.
    writeFileSync(
      join(root, TEST_FILE),
      withoutLast.replace(/# \S+L25\ntest \S+ todo\n {2}fail\n\n/, ""),
    );
    const worse = await run(["check", ...baseline], project(root));
    expect(worse.code).toBe(1);
    expect(worse.stdout).toEndWith(
      "The check fails: 1 finding, broken or not in the baseline\n",
    );
    // Without the baseline it is only reported.
    expect((await run(["check"], project(root))).code).toBe(0);
  });

  test("exits with 2 when it cannot run", async () => {
    const root = sdk();
    const missing = await run(
      ["check", "--baseline", "none.json"],
      project(root),
    );
    expect(missing.code).toBe(2);
    expect(missing.stderr).toStartWith("spec-tests: The baseline ");

    const broken = sdk({
      "tools/spec-tests/spec-tests.config.mjs": "export default {};\n",
    });
    expect((await run(["check"], project(broken))).code).toBe(2);
  });
});

describe("spec-tests, with a reader that is a program", () => {
  const project = (root: string): string => join(root, "tools/spec-tests");

  /** An SDK whose config runs the reader program, with `args` before the paths. */
  const sdkWithProgram = (
    args: string[] = [],
    files: Record<string, string> = {},
  ): string =>
    sdk({
      "tools/spec-tests/spec-tests.config.mjs": CONFIG.replace(
        "reader: exampleReader",
        `reader: { command: ${JSON.stringify([process.execPath, "reader.mjs", ...args])} }`,
      ),
      "tools/spec-tests/reader.mjs": EXAMPLE_READER_PROGRAM,
      ...files,
    });

  /** The paths the program got, one list for each time it ran. */
  const runsOf = (root: string): string[][] =>
    readFileSync(join(project(root), "reader.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);

  test("syncs and checks like one that is a function", async () => {
    const root = sdkWithProgram();

    const first = await run(["sync"], project(root));
    const second = await run(["sync"], project(root));
    const checked = await run(["check"], project(root));

    expect(first).toEqual({
      code: 0,
      stdout: `Read the specs of supabase/sdk at ${COMMIT}\nCreated ../../${TEST_FILE} with 3 stubs\n`,
      stderr: "",
    });
    expect(second.stdout).toEndWith("1 test file already up to date\n");
    expect(checked.code).toBe(0);
    expect(checked.stdout).toContain(
      "3 spec tests: 0 implemented, 3 not implemented, 0 pending, 0 not applicable, 0 missing",
    );
  });

  test("gets the files that exist by their paths, all in one run", async () => {
    const root = sdkWithProgram();
    const config = join(project(root), "spec-tests.config.mjs");
    writeFileSync(
      config,
      readFileSync(config, "utf8").replace(
        "output: {",
        'output: { storage: "../../tests/spec",',
      ),
    );
    await run(["sync"], project(root));
    rmSync(join(project(root), "reader.log"));

    const { code, stdout } = await run(["check"], project(root));

    expect(code).toBe(0);
    expect(stdout).toContain("0 implemented, 4 not implemented");
    const runs = runsOf(root);
    expect(runs).toHaveLength(1);
    expect([...(runs[0] ?? [])].sort()).toEqual([
      join(root, "tests/spec/buckets/create_bucket.test"),
      join(root, TEST_FILE),
    ]);
  });

  test("gets a result that is not written yet as a copy with the name of the file", async () => {
    const root = sdkWithProgram([], {
      [TEST_FILE]: `test auth.session.sign_out.local_no_session\n  ok\n\ntest auth.session.sign_out.local_404\n  ok\n\n# spec-tests-insert: new stubs go above this line\n`,
    });

    const { code, stdout } = await run(["sync"], project(root));

    expect(code).toBe(0);
    expect(stdout).toContain(`Added 1 stub to ../../${TEST_FILE}`);
    const [existing, result, ...more] = runsOf(root);
    expect(existing).toContain(join(root, TEST_FILE));
    expect(more).toEqual([]);
    const copy = result?.[0] ?? "";
    expect(result).toHaveLength(1);
    expect(copy).not.toBe(join(root, TEST_FILE));
    expect(copy).toEndWith("sign_out.test");
    // The copy is gone when the run is over.
    expect(existsSync(copy)).toBe(false);
  });

  test("fails with what the program wrote to its standard error", async () => {
    const root = sdkWithProgram(["--fail"], { [TEST_FILE]: "test a.b.c.d\n" });

    const { code, stdout, stderr } = await run(["sync"], project(root));

    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(stderr).toStartWith("spec-tests: The reader `");
    expect(stderr).toEndWith(
      " reader.mjs --fail` failed with exit code 3\n  - sign_out.test does not parse\n  -   line 3: no such marker\n",
    );
  });

  test("fails when the program cannot be run", async () => {
    const root = sdk({
      "tools/spec-tests/spec-tests.config.mjs": CONFIG.replace(
        "reader: exampleReader",
        `reader: { command: ["no-such-reader-program"] }`,
      ),
      [TEST_FILE]: "test a.b.c.d\n",
    });

    const { code, stderr } = await run(["check"], project(root));

    expect(code).toBe(2);
    expect(stderr).toStartWith(
      "spec-tests: Cannot run the reader `no-such-reader-program`: ",
    );
  });

  test.each([
    ["--text", "must print JSON, and did not\n"],
    [
      "--forget",
      "printed what its contract does not allow\n  - FILE is missing\n",
    ],
    [
      "--wrong",
      "printed what its contract does not allow\n  - Test 1 of FILE, a.b.c.d, needs a state: implemented, not_implemented, not_applicable, pending\n  - Test 2 of FILE, a.b.c.e, needs the line of its id, counted from 1\n  - other.test is not a file it was asked to read\n",
    ],
  ])("fails when the program prints what %s prints", async (mode, message) => {
    const root = sdkWithProgram([mode], { [TEST_FILE]: "test a.b.c.d\n" });

    const { code, stderr } = await run(["sync"], project(root));

    expect(code).toBe(1);
    expect(stderr).toEndWith(
      ` reader.mjs ${mode}\` ${message.replaceAll("FILE", join(root, TEST_FILE))}`,
    );
  });
});

describe("spec-tests, with a generator that is a program", () => {
  const project = (root: string): string => join(root, "tools/spec-tests");

  /** An SDK whose config runs the generator program, with `args`. */
  const sdkWithProgram = (
    args: string[] = [],
    files: Record<string, string> = {},
  ): string =>
    sdk({
      "tools/spec-tests/spec-tests.config.mjs": CONFIG.replace(
        "generator: new ExampleGenerator()",
        `generator: { command: ${JSON.stringify([process.execPath, "generator.mjs", ...args])} }`,
      ),
      "tools/spec-tests/generator.mjs": EXAMPLE_GENERATOR_PROGRAM,
      ...files,
    });

  /** What the program got on its standard input, each time it ran. */
  const requestsOf = (
    root: string,
  ): { insertMarker: string; capabilities: SpecCapability[] }[] =>
    readFileSync(join(project(root), "generator.log"), "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            insertMarker: string;
            capabilities: SpecCapability[];
          },
      );

  test("syncs and checks like one that is a class", async () => {
    const root = sdkWithProgram();
    const withClass = sdk();
    await run(["sync"], project(withClass));

    const first = await run(["sync"], project(root));
    const second = await run(["sync"], project(root));
    const checked = await run(["check"], project(root));

    expect(first).toEqual({
      code: 0,
      stdout: `Read the specs of supabase/sdk at ${COMMIT}\nCreated ../../${TEST_FILE} with 3 stubs\n`,
      stderr: "",
    });
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toBe(
      readFileSync(join(withClass, TEST_FILE), "utf8"),
    );
    expect(second.stdout).toEndWith("1 test file already up to date\n");
    expect(checked.code).toBe(0);
    expect(checked.stdout).toContain(
      "3 spec tests: 0 implemented, 3 not implemented, 0 pending, 0 not applicable, 0 missing",
    );
  });

  test("gets the marker and the capabilities that need spec tests, once in a run", async () => {
    // The storage capability has tests and is implemented, and its area is
    // not in the output. The other auth capability has no tests.
    const root = sdkWithProgram();

    await run(["sync"], project(root));

    const requests = requestsOf(root);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.insertMarker).toBe(INSERT_MARKER);
    const link = (line: number): string =>
      `https://github.com/supabase/sdk/blob/${COMMIT}/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L${line}`;
    expect(requests[0]?.capabilities).toEqual([
      {
        id: "auth.session.sign_out",
        area: "auth",
        group: "session",
        method: "sign_out",
        entries: [
          {
            kind: "scenario",
            test: {
              id: "auth.session.sign_out.local_no_session",
              slug: "local_no_session",
              link: link(11),
              backend: "stack",
            },
          },
          {
            kind: "template",
            examples: [
              {
                id: "auth.session.sign_out.local_404",
                slug: "local_404",
                link: link(25),
                backend: "mock",
              },
              {
                id: "auth.session.sign_out.local_500",
                slug: "local_500",
                link: link(26),
                backend: "mock",
              },
            ],
          },
        ],
      },
    ]);
  });

  test("adds the stub of a new test to a file that is there", async () => {
    const root = sdkWithProgram([], {
      [TEST_FILE]: `test auth.session.sign_out.local_no_session\n  ok\n\ntest auth.session.sign_out.local_404\n  ok\n\n# spec-tests-insert: new stubs go above this line\n`,
    });

    const { code, stdout } = await run(["sync"], project(root));

    expect(code).toBe(0);
    expect(stdout).toContain(`Added 1 stub to ../../${TEST_FILE}`);
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toEndWith(
      `  ok\n\n# https://github.com/supabase/sdk/blob/${COMMIT}/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L26\ntest auth.session.sign_out.local_500 todo\n  fail\n\n# spec-tests-insert: new stubs go above this line\n`,
    );
  });

  test("is not run when no capability needs spec tests", async () => {
    const root = sdkWithProgram([], {
      "sdk-compliance.yaml":
        "sdk: example\nfeatures:\n  auth.session.sign_out: not_implemented\n",
    });

    const { code, stdout } = await run(["sync"], project(root));

    expect(code).toBe(0);
    expect(stdout).toEndWith("No capability in scope has spec tests\n");
    expect(existsSync(join(project(root), "generator.log"))).toBe(false);
  });

  test("fails with what the program wrote to its standard error", async () => {
    const root = sdkWithProgram(["--fail"]);

    const { code, stdout, stderr } = await run(["sync"], project(root));

    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(stderr).toStartWith("spec-tests: The generator `");
    expect(stderr).toEndWith(
      " generator.mjs --fail` failed with exit code 3\n  - auth.session.sign_out cannot be generated\n  -   no template for auth\n",
    );
    expect(existsSync(join(root, TEST_FILE))).toBe(false);
  });

  test("fails when the program cannot be run", async () => {
    const root = sdk({
      "tools/spec-tests/spec-tests.config.mjs": CONFIG.replace(
        "generator: new ExampleGenerator()",
        `generator: { command: ["no-such-generator-program"] }`,
      ),
    });

    const { code, stderr } = await run(["check"], project(root));

    expect(code).toBe(2);
    expect(stderr).toStartWith(
      "spec-tests: Cannot run the generator `no-such-generator-program`: ",
    );
  });

  test.each([
    ["--text", "must print JSON, and did not\n"],
    [
      "--forget",
      "printed what its contract does not allow\n  - auth.session.sign_out is missing\n",
    ],
    [
      "--wrong",
      "printed what its contract does not allow\n  - separator must be text\n  - The stub of auth.session.sign_out.local_no_session is missing\n  - a.b.c.d has a stub and is not a test of auth.session.sign_out\n  - The test names of auth.session.sign_out must be text, by test id\n  - auth.session.sign_out is there twice\n  - storage.none.none is not a capability it was asked to generate\n  - Each file needs the id of its capability\n",
    ],
  ])("fails when the program prints what %s prints", async (mode, message) => {
    const root = sdkWithProgram([mode]);

    const { code, stderr } = await run(["sync"], project(root));

    expect(code).toBe(1);
    expect(stderr).toEndWith(` generator.mjs ${mode}\` ${message}`);
    expect(existsSync(join(root, TEST_FILE))).toBe(false);
  });
});

describe("spec-tests, with a formatter", () => {
  const project = (root: string): string => join(root, "tools/spec-tests");
  const BUCKET_FILE = "tests/spec/buckets/create_bucket.test";

  /** An SDK in two areas whose config runs the formatter, with `args`. */
  const sdkWithFormatter = (
    args: string[] = [],
    files: Record<string, string> = {},
  ): string =>
    sdk({
      "tools/spec-tests/spec-tests.config.mjs": CONFIG.replace(
        "reader: exampleReader,",
        `reader: exampleReader,\n  formatter: { command: ${JSON.stringify([process.execPath, "formatter.mjs", ...args])} },`,
      ).replace("output: {", 'output: { storage: "../../tests/spec",'),
      "tools/spec-tests/formatter.mjs": EXAMPLE_FORMATTER_PROGRAM,
      ...files,
    });

  /** The paths the formatter got, one list for each time it ran. */
  const runsOf = (root: string): string[][] =>
    readFileSync(join(project(root), "formatter.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => (JSON.parse(line) as string[]).sort());

  test("formats the files a sync writes, all in one run, and no other", async () => {
    const root = sdkWithFormatter();

    const first = await run(["sync"], project(root));
    rmSync(join(root, BUCKET_FILE));
    const second = await run(["sync"], project(root));
    const third = await run(["sync"], project(root));
    const checked = await run(["check"], project(root));

    expect([first.code, second.code, third.code, checked.code]).toEqual([
      0, 0, 0, 0,
    ]);
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toStartWith(
      "# Spec tests for\n# auth.session.sign_out\n\n",
    );
    expect(third.stdout).toEndWith("2 test files already up to date\n");
    expect(runsOf(root)).toEqual([
      [join(root, BUCKET_FILE), join(root, TEST_FILE)],
      [join(root, BUCKET_FILE)],
    ]);
  });

  test("fails with what the formatter wrote to its standard error", async () => {
    const root = sdkWithFormatter(["--fail"]);

    const { code, stdout, stderr } = await run(["sync"], project(root));

    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(existsSync(join(root, TEST_FILE))).toBe(false);
    expect(stderr).toStartWith("spec-tests: The formatter `");
    expect(stderr).toEndWith(
      " formatter.mjs --fail` failed with exit code 3\n  - sign_out.test cannot be formatted\n  -   line 3: unexpected token\n",
    );
  });

  test("puts back a file it changed when the formatter fails", async () => {
    const existing = `test auth.session.sign_out.local_no_session\n  ok\n\n# ${INSERT_MARKER}\n`;
    const root = sdkWithFormatter(["--fail"], { [TEST_FILE]: existing });

    const { code } = await run(["sync"], project(root));

    expect(code).toBe(1);
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toBe(existing);
  });

  test("formats the files again in the run after a failed one", async () => {
    const root = sdkWithFormatter(["--fail"]);
    // A module config is cached once imported, so the fixed one is a new file.
    const config = readFileSync(
      join(project(root), "spec-tests.config.mjs"),
      "utf8",
    );
    writeFileSync(
      join(project(root), "fixed.config.mjs"),
      config.replace(',"--fail"', ""),
    );

    const failed = await run(["sync"], project(root));
    const again = await run(
      ["sync", "--config", "fixed.config.mjs"],
      project(root),
    );

    expect([failed.code, again.code]).toEqual([1, 0]);
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toStartWith(
      "# Spec tests for\n# auth.session.sign_out\n\n",
    );
  });

  test("puts back the files it wrote when a later write fails", async () => {
    // A file where the folder of the second test file goes.
    const root = sdkWithFormatter([], { "tests/spec/buckets": "a file\n" });

    const failure = await run(["sync"], project(root)).then(
      () => undefined,
      (error: unknown) => error,
    );

    // Every file is back, so the error of the write is thrown as it is.
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(AggregateError);
    expect(existsSync(join(root, TEST_FILE))).toBe(false);
  });

  test("puts back every file it can, and names the ones it cannot", async () => {
    const root = sdkWithFormatter(["--dir"]);

    const { code, stderr } = await run(["sync"], project(root));

    expect(code).toBe(1);
    expect(stderr).toContain(
      `  - The formatter leaves ${join(root, TEST_FILE)} unreadable: `,
    );
    expect(stderr).toContain(
      `  - Cannot put back ${join(root, TEST_FILE)} as it was before the run: `,
    );
    expect(existsSync(join(root, BUCKET_FILE))).toBe(false);
  });

  test("fails when the formatter changes how the reader sees a test", async () => {
    const root = sdkWithFormatter(["--implement"]);

    const { code, stderr } = await run(["sync"], project(root));

    expect(code).toBe(1);
    expect(stderr).toStartWith(
      `spec-tests: The formatter changes what sync reads in the test files\n  - The formatter changes how the reader sees auth.session.sign_out.`,
    );
    expect(stderr).toContain(` in ${join(root, TEST_FILE)}\n`);
  });

  test("fails when the formatter removes a file", async () => {
    const root = sdkWithFormatter(["--remove"]);

    const { code, stderr } = await run(["sync"], project(root));

    expect(code).toBe(1);
    expect(stderr).toContain(
      `  - The formatter removes ${join(root, TEST_FILE)}\n`,
    );
  });
});

describe("spec-tests, with a config that is data", () => {
  const programs = {
    "tools/spec-tests/generator.mjs": EXAMPLE_GENERATOR_PROGRAM,
    "tools/spec-tests/reader.mjs": EXAMPLE_READER_PROGRAM,
  };
  const data = {
    compliance: "../../sdk-compliance.yaml",
    generator: { command: [process.execPath, "generator.mjs"] },
    reader: { command: [process.execPath, "reader.mjs"] },
    output: { auth: "../../tests/spec" },
  };
  const yaml = `# What this SDK tells the sync.
compliance: ../../sdk-compliance.yaml
generator:
  command: ${JSON.stringify(data.generator.command)}
reader:
  command: ${JSON.stringify(data.reader.command)}
output:
  auth: ../../tests/spec
`;

  test.each([
    ["spec-tests.yaml", yaml],
    ["spec-tests.yml", yaml],
    ["spec-tests.json", JSON.stringify(data)],
  ])("syncs and checks an SDK with the config %s", async (name, text) => {
    const root = sdk({ ...programs, [`tools/spec-tests/${name}`]: text });
    const config = ["--config", `tools/spec-tests/${name}`];

    const synced = await run(["sync", ...config], root);
    const checked = await run(["check", ...config], root);

    expect(synced).toEqual({
      code: 0,
      stdout: `Read the specs of supabase/sdk at ${COMMIT}\nCreated ${TEST_FILE} with 3 stubs\n`,
      stderr: "",
    });
    expect(checked.code).toBe(0);
    expect(checked.stdout).toEndWith("The spec tests pass the check\n");
  });

  test.each([
    ["spec-tests.yaml", "output: [\n"],
    ["spec-tests.json", "{ output: }\n"],
  ])("fails for the config %s when it does not parse", async (name, text) => {
    const root = sdk({ [`tools/spec-tests/${name}`]: text });

    const { code, stderr } = await run(
      ["sync", "--config", `tools/spec-tests/${name}`],
      root,
    );

    expect(code).toBe(1);
    expect(stderr).toStartWith(
      `spec-tests: Cannot load the config ${join(root, "tools/spec-tests", name)}: `,
    );
  });

  test("fails for a generator and a reader that are no programs", async () => {
    const root = sdk({
      "tools/spec-tests/spec-tests.yaml": yaml
        .replace(/generator:\n.*\n/, "generator: ./generator.mjs\n")
        .replace(/reader:\n.*\n/, "reader: ./reader.mjs\n"),
    });

    const { code, stderr } = await run(
      ["sync", "--config", "tools/spec-tests/spec-tests.yaml"],
      root,
    );

    expect(code).toBe(1);
    expect(stderr).toBe(
      "spec-tests: The config is invalid\n  - generator must be an instance of a class that extends SpecTestGenerator, or an object with the command of a program\n  - reader must be a function, or an object with the command of a program\n",
    );
  });
});

describe("spec-tests, the specs that --specs names", () => {
  const project = (root: string): string => join(root, "tools/spec-tests");

  /** A stand-in for supabase/sdk: a folder, and a remote to fetch from. */
  function specs(): { root: string; commit: string; url: string } {
    const { root, git } = repository();
    folders.push(root);
    return {
      root,
      commit: git("rev-parse", "HEAD"),
      url: pathToFileURL(root).href,
    };
  }

  test("reads the folder of a checkout, from the working directory", async () => {
    const root = sdk();
    const { root: checkout, commit } = specs();

    const { code, stdout } = await runWith(
      ["sync", "--specs", relative(project(root), checkout)],
      project(root),
    );

    expect(code).toBe(0);
    expect(stdout).toBe(
      `Read the specs of supabase/sdk at ${commit}\nCreated ../../${TEST_FILE} with 3 stubs\n`,
    );
    expect(readFileSync(join(root, TEST_FILE), "utf8")).toContain(
      `# https://github.com/supabase/sdk/blob/${commit}/packages/capability-matrix/specs/auth/session/sign_out.md?plain=1#L11\n`,
    );
  });

  test("fetches a commit, a tag or a branch, and leaves nothing behind", async () => {
    const root = sdk();
    const { commit, url } = specs();
    const fetched: string[] = [];
    const open: OpenSpecs = (reference, cwd) => {
      const opened = openSpecs(reference, cwd, url);
      fetched.push(opened.checkout.root);
      return opened;
    };

    const synced = await runWith(
      ["sync", "--specs", "main"],
      project(root),
      open,
    );
    const checked = await runWith(
      ["check", "--specs", commit],
      project(root),
      open,
    );

    expect(synced.stdout).toStartWith(
      `Read the specs of supabase/sdk at ${commit}\nCreated `,
    );
    expect(checked).toMatchObject({ code: 0, stderr: "" });
    expect(checked.stdout).toEndWith("The spec tests pass the check\n");
    expect(fetched).toHaveLength(2);
    expect(fetched.filter((folder) => existsSync(folder))).toEqual([]);
  });

  test("fails when the specs cannot be fetched, after the config is read", async () => {
    const root = sdk();
    const { url } = specs();
    const open: OpenSpecs = (reference, cwd) => openSpecs(reference, cwd, url);

    const synced = await runWith(
      ["sync", "--specs", "no-such-branch"],
      project(root),
      open,
    );
    expect(synced.code).toBe(1);
    expect(synced.stderr).toStartWith(
      "spec-tests: Cannot fetch no-such-branch of supabase/sdk from ",
    );
    // A check that cannot run is not a check that failed.
    const checked = await runWith(
      ["check", "--specs", "no-such-branch"],
      project(root),
      open,
    );
    expect(checked.code).toBe(2);

    // A config that is wrong fails first: nothing is fetched for it.
    const broken = sdk({
      "tools/spec-tests/spec-tests.config.mjs": "export default {};\n",
    });
    const early = await runWith(
      ["sync", "--specs", "no-such-branch"],
      project(broken),
      () => {
        throw new Error("opened the specs");
      },
    );
    expect(early.stderr).toStartWith("spec-tests: The config is invalid\n");
  });

  test.each([["sync"], ["check"]])(
    "%s needs --specs, and exits with 2 without it",
    async (command) => {
      const root = sdk();
      for (const args of [[command], [command, "--specs", ""]]) {
        const { code, stdout, stderr } = await runWith(args, project(root));
        expect({ code, stdout }).toEqual({ code: 2, stdout: "" });
        expect(stderr).toBe(
          `spec-tests: ${command} needs --specs <reference>: a commit, a tag or a branch of supabase/sdk, or the folder of a checkout of it.\n`,
        );
      }
    },
  );
});

describe("spec-tests, the command line", () => {
  test("prints the usage for --help", async () => {
    const { code, stdout } = await run(["--help"], here);
    expect(code).toBe(0);
    expect(stdout).toStartWith("Usage: spec-tests sync --specs <reference>");
  });

  test.each([
    [[]],
    [["generate"]],
    [["sync", "extra"]],
    [["sync", "--force"]],
    [["sync", "--json"]],
    [["sync", "--baseline", "base.json"]],
    [["check", "extra"]],
  ])("rejects %p with the usage and exit code 2", async (args) => {
    const { code, stdout, stderr } = await run(args, here);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toStartWith("Usage: spec-tests sync");
  });
});
