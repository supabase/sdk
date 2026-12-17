import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "bun:test";
import {
  EXAMPLE_GENERATOR_PROGRAM,
  EXAMPLE_LANGUAGE_MODULE,
  EXAMPLE_READER_PROGRAM,
} from "./language";
import { repository } from "./repository";

const here = dirname(fileURLToPath(import.meta.url));
const NAME = "@supabase/sdk-spec-test-sync";
/** Building and packing take a few seconds. */
const TIMEOUT_MS = 120_000;

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true });
  }
});

interface Packed {
  /** The files of the package, as npm lists them. */
  readonly files: string[];
  /** An SDK repository that has the package in its `node_modules`. */
  readonly sdk: string;
  /** Where the package is installed. */
  readonly installed: string;
}

let packed: Packed | undefined;

/**
 * Builds the package, packs it as `npm publish` would, and unpacks it into the
 * `node_modules` of an SDK repository in a temporary folder: outside the
 * checkout of supabase/sdk, as an SDK has it.
 */
function pack(): Packed {
  if (packed !== undefined) {
    return packed;
  }
  const root = join(here, "..");
  execFileSync("bun", ["run", "build"], { cwd: root, stdio: "ignore" });
  const sdk = mkdtempSync(join(tmpdir(), "spec-test-sync-"));
  folders.push(sdk);
  const [{ filename, files }] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", sdk], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  ) as [{ filename: string; files: { path: string }[] }];
  const installed = join(sdk, "node_modules", NAME);
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", [
    "-xzf",
    join(sdk, filename),
    "-C",
    installed,
    "--strip-components=1",
  ]);

  const project = {
    "sdk-compliance.yaml":
      "sdk: example\nfeatures:\n  auth.session.sign_out: implemented\n",
    "tools/spec-tests/spec-tests.config.mjs": `import { defineConfig } from ${JSON.stringify(NAME)};
import { ExampleGenerator, exampleReader } from "./language.mjs";

export default defineConfig({
  compliance: "../../sdk-compliance.yaml",
  generator: new ExampleGenerator(),
  reader: exampleReader,
  output: { auth: "../../tests/spec" },
});
`,
    "tools/spec-tests/language.mjs": `import { SpecTestGenerator } from ${JSON.stringify(NAME)};
${EXAMPLE_LANGUAGE_MODULE}`,
    // A second project, of an SDK that holds no JavaScript of its own: the
    // two programs stand in for programs in the SDK's language.
    "tools/programs/spec-tests.yaml": `compliance: ../../sdk-compliance.yaml
generator:
  command: [node, generator.mjs]
reader:
  command: [node, reader.mjs]
output:
  auth: ../../tests/programs
`,
    "tools/programs/generator.mjs": EXAMPLE_GENERATOR_PROGRAM,
    "tools/programs/reader.mjs": EXAMPLE_READER_PROGRAM,
  };
  for (const [path, text] of Object.entries(project)) {
    mkdirSync(dirname(join(sdk, path)), { recursive: true });
    writeFileSync(join(sdk, path), text);
  }
  packed = { files: files.map((file) => file.path), sdk, installed };
  return packed;
}

/** Runs the installed command with Node, as an SDK does. */
function specTests(
  { sdk, installed }: Packed,
  ...args: string[]
): { code: number | null; stdout: string; stderr: string } {
  const { status, stdout, stderr } = spawnSync(
    "node",
    [join(installed, "dist", "cli.js"), ...args],
    { cwd: join(sdk, "tools/spec-tests"), encoding: "utf8" },
  );
  return { code: status, stdout, stderr };
}

describe("the package, as npm publishes it", () => {
  test(
    "holds the built files, and neither the source nor the tests",
    () => {
      const { files } = pack();
      expect(files).toEqual(
        expect.arrayContaining([
          "LICENSE",
          "README.md",
          "dist/cli.js",
          "dist/index.d.ts",
          "dist/index.js",
          "package.json",
        ]),
      );
      expect(files.filter((file) => !/^(dist\/|[^/]+$)/.test(file))).toEqual(
        [],
      );
    },
    TIMEOUT_MS,
  );

  test(
    "needs no other package, so that npx has nothing to install",
    () => {
      const { installed } = pack();
      const manifest = JSON.parse(
        readFileSync(join(installed, "package.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(manifest).toMatchObject({
        name: NAME,
        bin: { "spec-tests": "./dist/cli.js" },
      });
      expect(manifest).not.toHaveProperty("private");
      expect(manifest).not.toHaveProperty("dependencies");
      expect(manifest).not.toHaveProperty("peerDependencies");
    },
    TIMEOUT_MS,
  );

  test(
    "syncs an SDK that imports it by name, with specs it is told to read",
    () => {
      const sdk = pack();
      const specs = repository();
      folders.push(specs.root);
      const commit = specs.git("rev-parse", "HEAD");

      const synced = specTests(sdk, "sync", "--specs", specs.root);
      const checked = specTests(sdk, "check", "--specs", specs.root);

      expect(synced).toEqual({
        code: 0,
        stdout: `Read the specs of supabase/sdk at ${commit}\nCreated ../../tests/spec/session/sign_out.test with 3 stubs\n`,
        stderr: "",
      });
      expect(checked.code).toBe(0);
      expect(checked.stdout).toEndWith("The spec tests pass the check\n");
    },
    TIMEOUT_MS,
  );

  test(
    "syncs an SDK whose config is YAML, and whose generator and reader are programs",
    () => {
      const sdk = pack();
      const specs = repository();
      folders.push(specs.root);
      const config = ["--config", "../programs/spec-tests.yaml"];

      const synced = specTests(sdk, "sync", "--specs", specs.root, ...config);
      const checked = specTests(sdk, "check", "--specs", specs.root, ...config);

      expect(synced).toEqual({
        code: 0,
        stdout: `Read the specs of supabase/sdk at ${specs.git("rev-parse", "HEAD")}\nCreated ../../tests/programs/session/sign_out.test with 3 stubs\n`,
        stderr: "",
      });
      expect(checked.code).toBe(0);
      expect(checked.stdout).toEndWith("The spec tests pass the check\n");
    },
    TIMEOUT_MS,
  );

  test(
    "names its own version when it cannot read the specs",
    () => {
      const sdk = pack();
      const specs = repository("invalid-sdk");
      folders.push(specs.root);
      const { version } = JSON.parse(
        readFileSync(join(sdk.installed, "package.json"), "utf8"),
      ) as { version: string };

      const { code, stderr } = specTests(sdk, "sync", "--specs", specs.root);

      expect(code).toBe(1);
      expect(stderr).toStartWith(
        "spec-tests: Cannot read the specs of supabase/sdk at ",
      );
      expect(stderr).toContain(` ${NAME} ${version} `);
    },
    TIMEOUT_MS,
  );
});
