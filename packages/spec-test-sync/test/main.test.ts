import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import { main, type SpecCheckout } from "../src/index";
import { EXAMPLE_LANGUAGE_MODULE } from "./language";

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

async function run(
  args: string[],
  cwd: string,
  checkout = fixtureCheckout(),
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
    checkout,
  );
  return { code, stdout, stderr };
}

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

describe("spec-tests, the command line", () => {
  test("prints the usage for --help", async () => {
    const { code, stdout } = await run(["--help"], here);
    expect(code).toBe(0);
    expect(stdout).toStartWith("Usage: spec-tests sync");
  });

  test.each([[[]], [["check"]], [["sync", "extra"]], [["sync", "--force"]]])(
    "rejects %p with the usage and exit code 2",
    async (args) => {
      const { code, stdout, stderr } = await run(args, here);
      expect(code).toBe(2);
      expect(stdout).toBe("");
      expect(stderr).toStartWith("Usage: spec-tests sync");
    },
  );
});
